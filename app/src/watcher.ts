import fs from 'node:fs'
import path from 'node:path'
import type { EventBus } from './core/bus'
import type { HistoryEvent } from './core/history'
import { registerRoot } from './core/paths'
import { FOLDERS, HISTORY_FOLDER, RegisterNotFoundError } from './core/register'
import { type WatchState, recordOutsideChanges } from './core/snapshot'
import { writeAtomic } from './core/write'
import { type Project, configFile, loadConfig } from './projects'

/**
 * Agents edit `.register/` without the app. The watcher looks at each project's
 * register when its files change, adds to history what changed outside the app, and
 * publishes every new history event, the app's own included, exactly once.
 *
 * The rules for what counts as a change are in core (recordOutsideChanges); this
 * module only decides when to look, and keeps each project's state between runs.
 */
export interface Watcher {
  /** Look at every project once and begin watching. A project seen for the first time is taken as it is, with no events. */
  start(): void
  /** Look at one project now. Returns the events published. Never throws. */
  check(projectId: string): HistoryEvent[]
  /** Read the project list again: watch what was added, let go of what was taken off. Never throws. */
  refresh(): void
  /** Stop every timer and folder watcher. Nothing is recorded or published afterwards. */
  stop(): void
}

export interface WatcherOptions {
  bus: EventBus
  /** The projects to watch, asked again at each refresh. Default: the saved project list. */
  projects?: () => Project[]
  /** Watch the folders with fs.watch. Default true. */
  fsWatch?: boolean
  /** How long after the first sign of a change to look, so that a burst of writes is one look. Default 150. */
  debounceMs?: number
  /** How often to compare the folders' file times as a fallback for fs.watch; 0 turns the poll off. Default 2000. */
  pollMs?: number
}

/** Where a project's snapshot is kept between runs: beside `projects.json`, never inside `.register/`. */
export function stateFile(projectId: string): string {
  return path.join(path.dirname(configFile()), 'snapshots', `${encodeURIComponent(projectId)}.json`)
}

interface Saved extends WatchState { root: string }

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

// The state saved for this project, when it was saved for the same folder and reads as a state.
function loadState(projectId: string, root: string): WatchState | undefined {
  try {
    const saved: unknown = JSON.parse(fs.readFileSync(stateFile(projectId), 'utf8'))
    if (!isRecord(saved) || saved.root !== root || !isRecord(saved.snapshot) || !isRecord(saved.seen)) return undefined
    const prints = Object.values(saved.snapshot)
    if (!prints.every((p) => isRecord(p) && isRecord(p.fields) && Array.isArray(p.mistakes) && Array.isArray(p.children))) return undefined
    return { snapshot: saved.snapshot, seen: saved.seen } as unknown as WatchState
  } catch {
    return undefined
  }
}

// The names, sizes and times of the files a change would touch. Cheap to take, so the
// poll reads the register itself only when this differs from the last one.
function signatureOf(root: string): string {
  const parts: string[] = []
  for (const folder of [...FOLDERS.filter((f) => f !== 'artifacts'), HISTORY_FOLDER]) {
    const dir = path.join(root, folder)
    let names: string[]
    try {
      names = fs.readdirSync(dir).sort()
    } catch {
      continue
    }
    for (const name of names) {
      try {
        const stat = fs.statSync(path.join(dir, name))
        parts.push(`${folder}/${name}:${stat.size}:${stat.mtimeMs}`)
      } catch {
        // Gone between the listing and the stat: the next look sees it.
      }
    }
  }
  return parts.join('\n')
}

interface Watched {
  project: Project
  root: string
  state?: WatchState
  /** The state as last written to disk, so an unchanged one is not written again. */
  saved?: string
  signature?: string
  folder?: fs.FSWatcher
  timer?: NodeJS.Timeout
}

export function createWatcher(opts: WatcherOptions): Watcher {
  const debounceMs = opts.debounceMs ?? 150
  const pollMs = opts.pollMs ?? 2000
  const useFsWatch = opts.fsWatch ?? true
  const listProjects = opts.projects ?? (() => loadConfig().projects)
  const watched = new Map<string, Watched>()
  let poll: NodeJS.Timeout | undefined
  let stopped = false
  let started = false

  const unwatchFolder = (w: Watched) => {
    w.folder?.close()
    w.folder = undefined
  }

  const letGo = (w: Watched) => {
    unwatchFolder(w)
    if (w.timer) clearTimeout(w.timer)
    w.timer = undefined
  }

  // One look at a project. Whatever goes wrong, the state is kept for the next look.
  function look(w: Watched): HistoryEvent[] {
    if (stopped) return []
    let result: ReturnType<typeof recordOutsideChanges>
    // Taken before the look: a write that lands during it leaves the signature stale, and the poll looks again.
    const signature = signatureOf(w.root)
    try {
      result = recordOutsideChanges(w.root, w.state ?? loadState(w.project.id, w.root))
      // Recording adds to history, so the signature is taken again when anything was written.
      w.signature = result.events.length ? signatureOf(w.root) : signature
    } catch (e) {
      // Not looked at again until something changes, so one fault is one line in the log.
      w.signature = signature
      // The folder has gone: nothing to do until it is back. Anything else is worth a line in the log.
      if (!(e instanceof RegisterNotFoundError)) console.error(`watcher: ${w.project.id}: ${(e as Error).message}`)
      return []
    }
    w.state = result.state
    const json = JSON.stringify({ root: w.root, ...result.state } satisfies Saved)
    if (json !== w.saved) {
      try {
        writeAtomic(stateFile(w.project.id), json)
        w.saved = json
      } catch (e) {
        console.error(`watcher: could not save the snapshot of ${w.project.id}: ${(e as Error).message}`)
      }
    }
    for (const event of result.events) opts.bus.publish(w.project.id, event)
    return result.events
  }

  // Look soon. A look already on its way covers this change too, so the timer is not pushed back
  // and a steady stream of writes cannot hold it off for ever.
  function lookSoon(w: Watched): void {
    if (stopped || w.timer) return
    w.timer = setTimeout(() => {
      w.timer = undefined
      if (watched.get(w.project.id) === w) look(w)
    }, debounceMs)
    w.timer.unref()
  }

  function watchFolder(w: Watched): void {
    if (!useFsWatch || w.folder || stopped || !started) return
    try {
      const folder = fs.watch(w.root, { recursive: true, persistent: false }, (_type, name) => {
        // History is what the watcher itself writes; a change there is not a change to a card.
        const rel = typeof name === 'string' ? name.split(path.sep).join('/') : ''
        if (rel === HISTORY_FOLDER || rel.startsWith(`${HISTORY_FOLDER}/`)) return
        lookSoon(w)
      })
      folder.on('error', () => {
        if (w.folder === folder) unwatchFolder(w)
      })
      w.folder = folder
    } catch {
      // The folder is missing, or this system cannot watch it. The poll covers both.
    }
  }

  function refresh(): void {
    if (stopped) return
    let projects: Project[]
    try {
      projects = listProjects()
    } catch {
      return // The list cannot be read just now; keep watching what is already watched.
    }
    const roots = new Map(projects.map((p) => [p.id, registerRoot(p.path)]))
    for (const [id, w] of watched) {
      if (roots.get(id) === w.root) continue
      letGo(w)
      watched.delete(id)
    }
    for (const project of projects) {
      if (watched.has(project.id)) continue
      const w: Watched = { project, root: roots.get(project.id)! }
      watched.set(project.id, w)
      if (started) {
        look(w)
        watchFolder(w)
      }
    }
  }

  function tick(): void {
    refresh()
    for (const w of watched.values()) {
      if (!fs.existsSync(w.root)) {
        unwatchFolder(w)
        continue
      }
      watchFolder(w)
      if (signatureOf(w.root) !== w.signature) look(w)
    }
  }

  return {
    start() {
      if (stopped || started) return
      started = true
      refresh()
      for (const w of watched.values()) {
        if (!w.state) look(w)
        watchFolder(w)
      }
      if (pollMs > 0) {
        poll = setInterval(tick, pollMs)
        poll.unref()
      }
    },
    check(projectId) {
      if (stopped || !started) return []
      if (!watched.has(projectId)) refresh()
      const w = watched.get(projectId)
      return w ? look(w) : []
    },
    refresh,
    stop() {
      stopped = true
      if (poll) clearInterval(poll)
      poll = undefined
      for (const w of watched.values()) letGo(w)
      watched.clear()
    },
  }
}
