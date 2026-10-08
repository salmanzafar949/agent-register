import type { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { streamSSE } from 'hono/streaming'
import type { EventBus } from '../core/bus'
import type { HistoryEvent } from '../core/history'
import { viewerOf, workspaceOf } from './context'

const HEARTBEAT_MS = 20_000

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
