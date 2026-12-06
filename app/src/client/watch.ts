// `register sync --watch`: keep the mirror current while a person works.
//
// Three things can say "look again", and each one only starts an ordinary sync (which is cheap when nothing changed):
//   - a change in `.register/` (the folder is watched; edits are collected for a moment first);
//   - the server's event stream (a change made by someone else arrives within a moment);
//   - a timer, as the fallback for a stream that is down or a change that makes no event.
// While it runs it also refreshes the locks of the cards this agent holds, and when the connection drops it reconnects
// after waiting longer each time (up to 30 seconds, with some jitter). A stop signal ends everything.
import fs from 'node:fs'
import { Api, AuthError, OfflineError } from './api'
import { isLocalOnly } from './mirror'
import { heldCards, refreshCards, whoAmI } from './cards'
import { type Session } from './session'
import { type SyncReport, sync } from './sync'
import { reportLines } from './report'

export interface WatchOptions {
  /** Wait this long after the last local change before syncing. Default 300 ms. */
  debounceMs?: number
  /** Look at the server this often while the event stream is up. Default 15 s. */
  pollMs?: number
  /** ... and while it is down. Default 3 s. */
  pollDownMs?: number
  /** Refresh held locks this often. Default 20 minutes (a lock lasts 4 hours after the last activity). */
  refreshMs?: number
  quiet?: boolean
  /** Called when the stream connects or drops, for tests. */
  onState?: (s: 'connected' | 'disconnected') => void
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const t = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(t); resolve() }, { once: true })
})

/** Reads the event stream until it ends. Calls `onEvent` for every event message. */
async function readStream(api: Api, project: string, signal: AbortSignal, onOpen: () => void, onEvent: () => void): Promise<void> {
  const res = await api.open(`/p/${encodeURIComponent(project)}/events/stream`, signal)
  onOpen()
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    buf += decoder.decode(value, { stream: true })
    let at: number
    while ((at = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, at)
      buf = buf.slice(at + 2)
      if (block.split('\n').some((l) => l.startsWith('data:'))) onEvent()
    }
  }
}

export async function watchFolder(s: Session, o: WatchOptions, signal: AbortSignal): Promise<void> {
  const say = (line: string) => { if (!o.quiet) s.host.io.out(line) }
  const debounceMs = o.debounceMs ?? 300
  let running = false
  let again = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let online = true
  let streamUp = false
  let fatal: Error | undefined
  const stopper = new AbortController()
  const done = () => { signal.removeEventListener('abort', onAbort); stopper.abort() }
  const onAbort = () => stopper.abort()
  signal.addEventListener('abort', onAbort, { once: true })
  const inner = stopper.signal

  const show = (r: SyncReport) => {
    if (r.status === 'offline') {
      if (online) say('Offline. Working from the local files; changes are sent when the server is back.')
      online = false
      return
    }
    if (!online) say('Back online.')
    online = true
    if (r.status === 'error' && !r.busy) { say(`Sync did not finish: ${r.message}`); return }
    if (r.pulled.length || r.pushed.length || r.removed.length || r.refusals.length || r.unpushed.length || r.actions.length) for (const l of reportLines(r)) say(l)
  }

  const run = async (): Promise<void> => {
    if (running) { again = true; return }
    running = true
    try {
      do {
        again = false
        try {
          const r = await sync(s)
          if (r.status === 'error' && /does not accept this token/.test(r.message ?? '')) { fatal = new AuthError(r.message!); stopper.abort() }
          show(r)
        } catch (e) {
          say(`Sync failed: ${(e as Error).message}`)
        }
      } while (again && !inner.aborted)
    } finally {
      running = false
    }
  }
  const schedule = (delay: number) => {
    if (inner.aborted) return
    clearTimeout(timer)
    timer = setTimeout(() => { void run() }, delay)
  }

  // Local changes.
  const watcher = fs.watch(s.folder.reg, { recursive: true }, (_event, name) => {
    if (name && isLocalOnly(String(name).split(/[\\/]/).join('/'))) return
    schedule(debounceMs)
  })
  watcher.on('error', () => undefined)

  // The event stream, reconnecting.
  const streaming = (async () => {
    let wait = 500
    while (!inner.aborted) {
      try {
        await readStream(s.api, s.link.project, inner, () => { streamUp = true; wait = 500; o.onState?.('connected'); schedule(0) }, () => schedule(0))
      } catch (e) {
        if (e instanceof AuthError) { fatal = e; stopper.abort(); break }
      }
      if (streamUp) { streamUp = false; o.onState?.('disconnected') }
      if (inner.aborted) break
      await sleep(wait + Math.random() * wait * 0.3, inner)
      wait = Math.min(wait * 2, 30_000)
    }
  })()

  // The fallback timer.
  const polling = (async () => {
    while (!inner.aborted) {
      await sleep(streamUp ? (o.pollMs ?? 15_000) : (o.pollDownMs ?? 3_000), inner)
      if (!inner.aborted) schedule(0)
    }
  })()

  // Keeping locks alive.
  const refreshing = (async () => {
    while (!inner.aborted) {
      await sleep(o.refreshMs ?? 20 * 60_000, inner)
      if (inner.aborted) break
      try {
        const held = await heldCards(s, (await whoAmI(s)).by)
        if (held.length) {
          await refreshCards(s)
          say(`Refreshed ${held.length === 1 ? 'the lock' : 'the locks'} on ${held.join(', ')}.`)
        }
      } catch (e) {
        if (!(e instanceof OfflineError)) say(`Could not refresh locks: ${(e as Error).message}`)
      }
    }
  })()

  await run()
  say(`Watching .register/ (project ${s.link.project} on ${s.link.server}). Press Ctrl-C to stop.`)
  await new Promise<void>((resolve) => inner.addEventListener('abort', () => resolve(), { once: true }))
  clearTimeout(timer)
  watcher.close()
  await Promise.allSettled([streaming, polling, refreshing])
  // One last look, so that what was edited just before stopping is not left behind.
  if (!fatal) await sync(s, { lockWaitMs: 5000 }).catch(() => undefined)
  done()
  if (fatal) throw fatal
}
