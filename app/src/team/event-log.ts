// The server's event log and subscriptions, as plain SQL. Every function takes the Db to use: inside a unit of work
// that is the unit's transaction (so a rolled-back unit leaves nothing), outside one it is the database.
import type { EventBus } from '../core/bus'
import { type HistoryEvent, describeEvent } from '../core/history'
import type { Db } from '../sql/db'
import type { EventLog } from '../server/workspace'

/** An event as the log holds it: a history event whose `id` is the project-wide number, plus the revision it made. */
export interface LoggedEvent extends HistoryEvent {
  rev: number
}

interface EventRow extends Record<string, unknown> {
  id: number
  at: number
  actor: string
  type: string
  task: string
  data: string
  rev: number
}

export const isoOf = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')

const toEvent = (r: EventRow): LoggedEvent => {
  let data: Record<string, unknown> = {}
  try {
    const v: unknown = JSON.parse(r.data)
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) data = v as Record<string, unknown>
  } catch {
    // data is written by the server as JSON; an unreadable row is shown with no data rather than hiding the event
  }
  return { id: String(r.id), at: isoOf(Number(r.at)), actor: r.actor, type: r.type as HistoryEvent['type'], task: r.task, data, rev: Number(r.rev) }
}

const COLUMNS = 'id, at, actor, type, task, data, rev'

/** The last event ID given out in the project: 0 when there is none. */
export async function tailOf(db: Db, project: string): Promise<number> {
  return Number((await db.get<{ event_seq: number }>('SELECT event_seq FROM projects WHERE id = ?', [project]))?.event_seq ?? 0)
}

export interface NewLogged { at: number; actor: string; type: string; task: string; data: Record<string, unknown> }

/**
 * Give the next IDs to `events` and store them. Call it while the project's write lock is held (inside a unit of
 * work), so that IDs are consecutive and a rollback gives none out. Returns the events as stored.
 */
export async function appendEvents(db: Db, project: string, events: NewLogged[], rev: number): Promise<LoggedEvent[]> {
  if (events.length === 0) return []
  const first = (await tailOf(db, project)) + 1
  await db.run('UPDATE projects SET event_seq = ? WHERE id = ?', [first + events.length - 1, project])
  const out: LoggedEvent[] = []
  for (const [i, e] of events.entries()) {
    const id = first + i
    await db.run(
      'INSERT INTO events (project, id, at, actor, type, task, data, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [project, id, e.at, e.actor, e.type, e.task, JSON.stringify(e.data), rev],
    )
    out.push({ id: String(id), at: isoOf(e.at), actor: e.actor, type: e.type as HistoryEvent['type'], task: e.task, data: e.data, rev })
  }
  return out
}

/** Events after `since`, oldest first. */
export async function eventsAfter(db: Db, project: string, since: number, limit: number): Promise<LoggedEvent[]> {
  const rows = await db.all<EventRow>(`SELECT ${COLUMNS} FROM events WHERE project = ? AND id > ? ORDER BY id LIMIT ?`, [project, since, limit])
  return rows.map(toEvent)
}

/** An event with the one-line description a person or agent reads. */
export const described = (e: LoggedEvent) => ({ id: Number(e.id), at: e.at, actor: e.actor, type: e.type, task: e.task, data: e.data, rev: e.rev, text: describeEvent(e) })

/** What the board's stream and the API's stream read from. */
export function eventLogOf(db: Db, bus: EventBus): EventLog {
  return { bus, tail: (project) => tailOf(db, project), after: (project, since, limit) => eventsAfter(db, project, since, limit) }
}

// Subscriptions ---------------------------------------------------------------------------------------------

export interface Subscriber { person: string; code: string; name: string; agent: string; cursor: number; since: number }

/** Start watching a card. An existing subscription keeps its cursor. */
export async function subscribe(db: Db, project: string, person: string, agent: string, task: string, now: number): Promise<void> {
  await db.run(
    `INSERT INTO subscriptions (project, person, agent, task, cursor, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (project, person, agent, task) DO NOTHING`,
    [project, person, agent, task, await tailOf(db, project), now],
  )
}

export async function unsubscribe(db: Db, project: string, person: string, agent: string, task: string): Promise<boolean> {
  return (await db.run('DELETE FROM subscriptions WHERE project = ? AND person = ? AND agent = ? AND task = ?', [project, person, agent, task])).changes > 0
}

export async function isWatching(db: Db, project: string, person: string, agent: string, task: string): Promise<boolean> {
  return (await db.get('SELECT 1 AS one FROM subscriptions WHERE project = ? AND person = ? AND agent = ? AND task = ?', [project, person, agent, task])) !== undefined
}

export async function subscribersOf(db: Db, project: string, task: string): Promise<Subscriber[]> {
  const rows = await db.all<{ person: string; code: string; name: string; agent: string; cursor: number; created_at: number }>(
    `SELECT s.person, p.code, p.name, s.agent, s.cursor, s.created_at FROM subscriptions s JOIN people p ON p.id = s.person
     WHERE s.project = ? AND s.task = ? ORDER BY s.created_at, p.code, s.agent`,
    [project, task],
  )
  return rows.map((r) => ({ person: r.person, code: r.code, name: r.name, agent: r.agent, cursor: Number(r.cursor), since: Number(r.created_at) }))
}

/**
 * What changed on the cards this person's agent watches, after each subscription's cursor, leaving out `ownActor`'s
 * own actions. A subscription to a card covers its subtasks (`<id>.<n>`), including ones made later. Oldest first.
 */
export async function inboxOf(db: Db, project: string, person: string, agent: string, ownActor: string, limit: number): Promise<{ events: LoggedEvent[]; more: boolean }> {
  const subs = await db.all<{ task: string; cursor: number }>('SELECT task, cursor FROM subscriptions WHERE project = ? AND person = ? AND agent = ?', [project, person, agent])
  const found = new Map<number, LoggedEvent>()
  for (const s of subs) {
    const rows = await db.all<EventRow>(
      `SELECT ${COLUMNS} FROM events WHERE project = ? AND id > ? AND actor <> ? AND (task = ? OR (task >= ? AND task < ?)) ORDER BY id LIMIT ?`,
      [project, Number(s.cursor), ownActor, s.task, `${s.task}.`, `${s.task}/`, limit + 1],
    )
    for (const r of rows) found.set(Number(r.id), toEvent(r))
  }
  const all = [...found.values()].sort((a, b) => Number(a.id) - Number(b.id))
  return { events: all.slice(0, limit), more: all.length > limit }
}

/** Move every cursor of this person's agent up to `through` (never down, never past the last event). Returns how many moved. */
export async function acknowledge(db: Db, project: string, person: string, agent: string, through: number): Promise<number> {
  const to = Math.min(through, await tailOf(db, project))
  return (await db.run(
    'UPDATE subscriptions SET cursor = ? WHERE project = ? AND person = ? AND agent = ? AND cursor < ?',
    [to, project, person, agent, to],
  )).changes
}
