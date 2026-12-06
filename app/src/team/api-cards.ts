// The API's card operations, inbox and event routes, under /api/v1/p/:p. They are mounted by api.ts after it has
// checked the token, so every handler has a caller. Errors are JSON: { error: { code, message }, ...details }.
import { type Context, type Hono } from 'hono'
import { CardRefusal } from '../core/cards'
import { logStream, resumePoint } from '../server/event-routes'
import { acknowledge, described, eventsAfter, inboxOf, subscribersOf, tailOf } from './event-log'
import { ApiError, type Caller, optionalJson, parseRev } from './api-common'
import { type TakeResult, nextCard, refreshCard, releaseCard, takeCard, unwatchCard, watchCard } from './card-ops'
import type { ServerWorkspace } from './server-workspace'
import type { ProjectFiles } from './project-files'

const MAX_BODY = 64 * 1024
const DEFAULT_PAGE = 100
const MAX_PAGE = 500

interface Shared {
  callerOf(c: Context): Caller
  projectOf(c: Context): Promise<{ id: string; files: ProjectFiles }>
  projectRev(id: string): Promise<number>
}

/** A refusal from a card operation becomes the API's error for it. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof CardRefusal) throw new ApiError(e.status, e.code, e.message, e.extra)
    throw e
  }
}

const present = (r: TakeResult) => ({ card: r.card, rules: r.rules, rev: r.rev })

function limitOf(c: Context): number {
  const asked = parseRev(c.req.query('limit'), 'limit')
  return Math.min(asked || DEFAULT_PAGE, MAX_PAGE)
}

/** A list of strings from a body field, or undefined when the field is absent. */
function stringList(body: Record<string, unknown>, key: string): string[] | undefined {
  const v = body[key]
  if (v === undefined) return undefined
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new ApiError(400, 'bad_request', `"${key}" must be a list of strings.`)
  return (v as string[]).map((x) => x.trim()).filter(Boolean)
}

export function cardRoutes(api: Hono, ws: ServerWorkspace, shared: Shared): void {
  const { callerOf, projectOf, projectRev } = shared

  api.post('/p/:p/cards/:id/take', async (c) => {
    const { id } = await projectOf(c)
    return c.json(present(await run(() => takeCard(ws, id, callerOf(c).writer, c.req.param('id') ?? ''))))
  })

  api.post('/p/:p/cards/:id/release', async (c) => {
    const { id } = await projectOf(c)
    const body = await optionalJson(c, MAX_BODY)
    if (body.status !== undefined && typeof body.status !== 'string') throw new ApiError(400, 'bad_request', '"status" must be a string.')
    if (body.keep_watching !== undefined && typeof body.keep_watching !== 'boolean') throw new ApiError(400, 'bad_request', '"keep_watching" must be true or false.')
    const out = await run(() => releaseCard(ws, id, callerOf(c).writer, c.req.param('id') ?? '', {
      ...(body.status !== undefined ? { status: body.status as string } : {}), keepWatching: body.keep_watching === true,
    }))
    return c.json(present(out))
  })

  api.post('/p/:p/cards/:id/refresh', async (c) => {
    const { id } = await projectOf(c)
    return c.json(present(await run(() => refreshCard(ws, id, callerOf(c).writer, c.req.param('id') ?? ''))))
  })

  // The best free card for the caller, taken in the same step. 204 when nothing is free.
  api.post('/p/:p/next', async (c) => {
    const { id } = await projectOf(c)
    const body = await optionalJson(c, MAX_BODY)
    if (body.sprint !== undefined && typeof body.sprint !== 'string') throw new ApiError(400, 'bad_request', '"sprint" must be a sprint ID or "backlog".')
    if (body.parent !== undefined && typeof body.parent !== 'string') throw new ApiError(400, 'bad_request', '"parent" must be a card ID.')
    if (body.include_subtasks !== undefined && typeof body.include_subtasks !== 'boolean') throw new ApiError(400, 'bad_request', '"include_subtasks" must be true or false.')
    const tags = stringList(body, 'tags')
    const out = await run(() => nextCard(ws, id, callerOf(c).writer, {
      ...(tags ? { tags } : {}), ...(body.sprint ? { sprint: body.sprint as string } : {}),
      ...(body.include_subtasks !== undefined ? { includeSubtasks: body.include_subtasks as boolean } : {}), ...(body.parent ? { parent: body.parent as string } : {}),
    }))
    return out ? c.json(present(out)) : c.body(null, 204)
  })

  api.post('/p/:p/cards/:id/subscribe', async (c) => {
    const { id } = await projectOf(c)
    await run(() => watchCard(ws, id, callerOf(c).writer, c.req.param('id') ?? ''))
    return c.json({ subscribed: true, card: c.req.param('id') })
  })

  api.post('/p/:p/cards/:id/unsubscribe', async (c) => {
    const { id } = await projectOf(c)
    const was = await unwatchCard(ws, id, callerOf(c).writer, c.req.param('id') ?? '')
    return c.json({ subscribed: false, was_subscribed: was, card: c.req.param('id') })
  })

  api.get('/p/:p/cards/:id/subscribers', async (c) => {
    const { id } = await projectOf(c)
    const subs = await subscribersOf(ws.db, id, c.req.param('id') ?? '')
    return c.json({ card: c.req.param('id'), subscribers: subs.map((s) => ({ person: s.name, code: s.code, agent: s.agent, by: `${s.agent}/${s.code}`, cursor: s.cursor, since: s.since })) })
  })

  // What changed on the cards the caller watches, after each subscription's cursor, leaving out the caller's own actions.
  api.get('/p/:p/inbox', async (c) => {
    const { id } = await projectOf(c)
    const caller = callerOf(c)
    const limit = limitOf(c)
    const { events, more } = await inboxOf(ws.db, id, caller.person.id, caller.agent, caller.by, limit)
    return c.json({
      events: events.map(described),
      more,
      // Send this back to /inbox/ack once the events have been read.
      ack_through: events.length > 0 ? Number(events[events.length - 1]!.id) : 0,
    })
  })

  api.post('/p/:p/inbox/ack', async (c) => {
    const { id } = await projectOf(c)
    const body = await optionalJson(c, MAX_BODY)
    if (typeof body.through !== 'number' || !Number.isInteger(body.through) || body.through < 0) throw new ApiError(400, 'bad_request', '"through" must be the highest event ID you have read.')
    const caller = callerOf(c)
    const moved = await acknowledge(ws.db, id, caller.person.id, caller.agent, body.through)
    return c.json({ acknowledged: body.through, subscriptions_moved: moved })
  })

  // The project's event log: everything after an ID, in order, in pages.
  api.get('/p/:p/events', async (c) => {
    const { id } = await projectOf(c)
    const since = parseRev(c.req.query('since'), 'since') ?? 0
    const limit = limitOf(c)
    const rows = await eventsAfter(ws.db, id, since, limit + 1)
    const page = rows.slice(0, limit)
    return c.json({
      events: page.map(described),
      more: rows.length > limit,
      next_since: page.length > 0 ? Number(page[page.length - 1]!.id) : since,
      last_event_id: await tailOf(ws.db, id),
      project_rev: await projectRev(id),
    })
  })

  // The same log as server-sent events. `Last-Event-ID` (or ?since=) resumes; with neither, it starts at the end.
  api.get('/p/:p/events/stream', async (c) => {
    const { id } = await projectOf(c)
    return logStream(c, ws.events, id, resumePoint(c.req.header('last-event-id'), c.req.query('since')), ws.heartbeatMs)
  })
}
