import fs from 'node:fs'
import path from 'node:path'
import type { EventBus } from './core/bus'
import { diskFiles, writeAtomic } from './core/disk-files'
import type { RegisterFiles } from './core/files'
import type { HistoryEvent } from './core/history'
import { registerRoot } from './core/paths'
import { FOLDERS, HISTORY_FOLDER, RegisterNotFoundError } from './core/register'
import { type WatchState, recordOutsideChanges } from './core/snapshot'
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
  /**
   * Look at every project once and begin watching. A project seen for the first time is taken as it is, with no events.
   * Resolves when each project has had its first look; changes made before that are part of what is taken as it is.
   */
  start(): Promise<void>
  /** Look at one project now, after any look already under way. Resolves with the events published. Never rejects. */
  check(projectId: string): Promise<HistoryEvent[]>
  /** Read the project list again: watch what was added, let go of what was taken off. Resolves when the new ones have had a first look. Never rejects. */
  refresh(): Promise<void>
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
async function signatureOf(files: RegisterFiles): Promise<string> {
  const parts: string[] = []
  for (const folder of [...FOLDERS.filter((f) => f !== 'artifacts'), HISTORY_FOLDER]) {
    let entries: Awaited<ReturnType<RegisterFiles['list']>>
    try {
      entries = await files.list(folder)
    } catch {
      continue
    }
    // An entry that is gone between the listing and the stat is already left out: the next look sees it.
    for (const e of entries) parts.push(`${folder}/${e.name}:${e.size}:${e.mtimeMs}`)
  }
  return parts.join('\n')
}

interface Watched {
  project: Project
  root: string
  files: RegisterFiles
  /** The look in progress or queued last; the next one starts after it. */
  last: Promise<unknown>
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

  // One look at a project, after any look already under way on it. Never rejects.
  function look(w: Watched): Promise<HistoryEvent[]> {
    const run = w.last.then(() => lookNow(w))
    w.last = run
    return run
  }

  // Whatever goes wrong, the state is kept for the next look.
  async function lookNow(w: Watched): Promise<HistoryEvent[]> {
    if (stopped) return []
    let result: Awaited<ReturnType<typeof recordOutsideChanges>>
    // Taken before the look: a write that lands during it leaves the signature stale, and the poll looks again.
    const signature = await signatureOf(w.files)
    try {
      result = await recordOutsideChanges(w.files, w.state ?? loadState(w.project.id, w.root))
      // Recording adds to history, so the signature is taken again when anything was written.
      w.signature = result.events.length ? await signatureOf(w.files) : signature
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
      if (watched.get(w.project.id) === w) void look(w)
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

  async function refresh(): Promise<void> {
    if (stopped) return
    let projects: Project[]
    try {
      projects = listProjects()
    } catch {
      return // The list cannot be read just now; keep watching what is already watched.
    }
    const added: Promise<unknown>[] = []
    const roots = new Map(projects.map((p) => [p.id, registerRoot(p.path)]))
    for (const [id, w] of watched) {
      if (roots.get(id) === w.root) continue
      letGo(w)
      watched.delete(id)
    }
    for (const project of projects) {
      if (watched.has(project.id)) continue
      const root = roots.get(project.id)!
      const w: Watched = { project, root, files: diskFiles(root), last: Promise.resolve() }
      watched.set(project.id, w)
      if (started) {
        added.push(look(w))
        watchFolder(w)
      }
    }
    await Promise.all(added)
  }

  let ticking = false
  async function tick(): Promise<void> {
    // A slow look is not started a second time by the next tick.
    if (ticking) return
    ticking = true
    try {
      await refresh()
      for (const w of [...watched.values()]) {
        if (!fs.existsSync(w.root)) {
          unwatchFolder(w)
          continue
        }
        watchFolder(w)
        if ((await signatureOf(w.files)) !== w.signature) await look(w)
      }
    } finally {
      ticking = false
    }
  }

  return {
    async start() {
      if (stopped || started) return
      started = true
      await refresh()
      const first: Promise<unknown>[] = []
      for (const w of watched.values()) {
        if (!w.state) first.push(look(w))
        watchFolder(w)
      }
      await Promise.all(first)
      if (stopped) return
      if (pollMs > 0) {
        poll = setInterval(() => void tick(), pollMs)
        poll.unref()
      }
    },
    async check(projectId) {
      if (stopped || !started) return []
      if (!watched.has(projectId)) await refresh()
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
