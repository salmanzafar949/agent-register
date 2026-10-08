import type { Context, Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { streamSSE } from 'hono/streaming'
import type { EventBus } from '../core/bus'
import { type HistoryEvent, describeEvent } from '../core/history'
import { viewerOf, workspaceOf } from './context'
import type { EventLog } from './workspace'

const HEARTBEAT_MS = 20_000

const PAGE = 200

/** The number in a `Last-Event-ID` header or a `since` parameter, or undefined when there is none or it is not one. */
export function resumePoint(header: string | undefined, query: string | undefined): number | undefined {
  for (const v of [query, header]) {
    if (v !== undefined && /^\d{1,15}$/.test(v.trim())) return Number(v.trim())
  }
  return undefined
}

/**
 * A server-sent events stream of a project's event log. Each message carries the event's ID as the SSE `id` and the
 * event as one line of JSON. It starts after `since` (a reconnecting client sends `Last-Event-ID`; `?since=` does the
 * same), or at the end of the log when there is no cursor. The bus only says "something was committed": what is sent
 * is read from the log, in ID order, so a client gets every event once and in order, and a missed wake-up costs at
 * most one heartbeat. The heartbeat is a comment line and also looks at the log again. Everything is cleaned up when
 * the client goes.
 */
export function logStream(c: Context, log: EventLog, project: string, since: number | undefined, heartbeatMs = HEARTBEAT_MS): Response | Promise<Response> {
  return streamSSE(c, async (stream) => {
    let finish: () => void = () => {}
    const finished = new Promise<void>((resolve) => { finish = resolve })
    let last = 0
    let pumping = false
    let again = false
    const pump = async (): Promise<void> => {
      if (pumping) { again = true; return }
      pumping = true
      try {
        do {
          again = false
          for (;;) {
            const batch = await log.after(project, last, PAGE)
            for (const e of batch) {
              await stream.writeSSE({ id: String(e.id), data: JSON.stringify({ ...e, text: describeEvent(e) }) })
              last = Number(e.id)
            }
            if (batch.length < PAGE) break
          }
        } while (again)
      } catch {
        finish() // a write fails when the client has gone without the stream being told
      } finally {
        pumping = false
      }
    }
    // Listening comes first, so that an event committed while the start is read is not missed.
    const unsubscribe = log.bus.subscribe(project, () => { void pump() })
    const beat = setInterval(() => { stream.write(': beat\n\n').then(pump, finish) }, heartbeatMs)
    beat.unref()
    stream.onAbort(finish)
    try {
      last = since ?? (await log.tail(project))
      await stream.write(': connected\n\n')
      await pump()
      await finished
    } finally {
      clearInterval(beat)
      unsubscribe()
    }
  })
}

/**
 * `GET /p/:p/events`: the project's history events as they happen, as server-sent
 * events. Each message's data is one event as JSON, on one line. A comment line
 * opens the stream and another is sent now and then, so that a connection that has
 * gone quiet is not taken for a dead one.
 */
export function eventRoutes(app: Hono, bus: EventBus, heartbeatMs = HEARTBEAT_MS): void {
  app.get('/p/:p/events', async (c) => {
    const id = c.req.param('p')
    if (!(await workspaceOf(c).projects(viewerOf(c))).some((p) => p.id === id)) throw new HTTPException(404, { message: 'Project not found' })
    // The server's board reads the project's event log, so it can resume where it left off.
    const log = workspaceOf(c).events
    if (log) return logStream(c, log, id, resumePoint(c.req.header('last-event-id'), c.req.query('since')), heartbeatMs)
    return streamSSE(c, async (stream) => {
      let finish: () => void = () => {}
      const finished = new Promise<void>((resolve) => { finish = resolve })
      // A write fails when the client has gone without the stream being told.
      const send = (write: Promise<unknown>) => { write.catch(finish) }
      const unsubscribe = bus.subscribe(id, (event: HistoryEvent) => {
        // An event's ID counts within its task, so the two together name it.
        send(stream.writeSSE({ id: `${event.task}:${event.id}`.replace(/[\r\n]/g, ' '), data: JSON.stringify(event) }))
      })
      const beat = setInterval(() => send(stream.write(': beat\n\n')), heartbeatMs)
      beat.unref()
      stream.onAbort(finish)
      try {
        await stream.write(': connected\n\n')
        await finished
      } finally {
        clearInterval(beat)
        unsubscribe()
      }
    })
  })
}
