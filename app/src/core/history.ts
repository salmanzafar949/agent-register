import { PathEscapeError, type RegisterFiles, readTextIfExists } from './files'
import { list, oneLine, str } from './parse'
import { HISTORY_FOLDER } from './register'

export const EVENT_TYPES = ['created', 'changed', 'claimed', 'released', 'memory', 'mistake', 'child', 'sprint'] as const
export type EventType = (typeof EVENT_TYPES)[number]

/** One line of `history/<task id>.ndjson`. */
export interface HistoryEvent {
  /** A counter in decimal digits, unique within the file and greater than the line before. */
  id: string
  /** UTC, ISO 8601. */
  at: string
  /** Written like `claimed_by`, or `unknown`. */
  actor: string
  type: EventType
  task: string
  data: Record<string, unknown>
}

/** `actor` defaults to `unknown`, `at` to now and `data` to an empty object. */
export interface NewEvent { type: EventType; actor?: string; at?: Date; data?: Record<string, unknown> }

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** False for an ID that could not name a history file (a space, a slash). Such a task has no history. */
export const hasHistory = (taskId: string): boolean => FILE_NAME.test(taskId)

/** A task's history file, relative to the register root. Throws when the ID could not be a file name. */
export function historyPath(taskId: string): string {
  if (!FILE_NAME.test(taskId)) throw new Error(`"${taskId}" is not a task ID a history file can be named after`)
  return `${HISTORY_FOLDER}/${taskId}.ndjson`
}

function isEvent(v: unknown): v is HistoryEvent {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const e = v as Record<string, unknown>
  return typeof e.id === 'string' && typeof e.type === 'string' && typeof e.at === 'string'
}

function parse(raw: string): HistoryEvent[] {
  const out: HistoryEvent[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const v: unknown = JSON.parse(line)
      if (isEvent(v)) out.push(v)
    } catch {
      // A line cut short by an interrupted write. The lines around it are still good.
    }
  }
  return out
}

const readRaw = async (files: RegisterFiles, rel: string): Promise<string> => (await readTextIfExists(files, rel)) ?? ''

/** A task's events, oldest first. Empty when it has no history. Lines that are not events are skipped. */
export async function readHistory(files: RegisterFiles, taskId: string): Promise<HistoryEvent[]> {
  return parse(await readRaw(files, historyPath(taskId)))
}

/**
 * Add one event to the end of a task's history, creating the file and the folder
 * when they are missing. The line is written in a single call, so a reader never
 * sees half of it mixed into another line.
 */
export async function appendEvent(files: RegisterFiles, taskId: string, event: NewEvent): Promise<HistoryEvent> {
  const rel = historyPath(taskId)
  const raw = await readRaw(files, rel)
  let last = 0
  for (const e of parse(raw)) {
    const n = Number.parseInt(e.id, 10)
    if (n > last) last = n
  }
  const full: HistoryEvent = {
    id: String(last + 1),
    at: (event.at ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    actor: oneLine(event.actor ?? '') || 'unknown',
    type: event.type,
    task: taskId,
    data: event.data ?? {},
  }
  // If the last write was cut short, start on a new line so this event stays readable.
  const lead = raw && !raw.endsWith('\n') ? '\n' : ''
  await files.append(rel, `${lead}${JSON.stringify(full)}\n`)
  return full
}

/** How far into one task's history a reader has got: the highest event ID seen, and the file's size then. */
export interface Seen { last: number; size: number }

/**
 * The events in `history/` that come after the ones already seen, in task ID order
 * and then in the order they were written, with the new positions. A file whose
 * size has not changed is not read again.
 */
export async function readNewEvents(files: RegisterFiles, seen: Record<string, Seen>): Promise<{ events: HistoryEvent[]; seen: Record<string, Seen> }> {
  const out: HistoryEvent[] = []
  const now: Record<string, Seen> = { ...seen }
  let names: string[] = []
  try {
    names = (await files.list(HISTORY_FOLDER)).filter((e) => !e.isDir).map((e) => e.name)
  } catch (e) {
    if (e instanceof PathEscapeError) throw e
    return { events: out, seen: now }
  }
  const ids = names.filter((n) => n.endsWith('.ndjson')).map((n) => n.slice(0, -'.ndjson'.length)).filter((id) => FILE_NAME.test(id))
  for (const id of ids.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
    let size: number
    let events: HistoryEvent[]
    try {
      const rel = historyPath(id)
      const st = await files.stat(rel)
      if (!st) continue
      size = st.size
      if (seen[id]?.size === size) continue
      events = parse(await readRaw(files, rel))
    } catch {
      continue // removed, or a link out of the register, since the folder was listed
    }
    let last = seen[id]?.last ?? 0
    for (const e of events) {
      const n = Number.parseInt(e.id, 10)
      if (!(n > (seen[id]?.last ?? 0))) continue
      out.push(e)
      if (n > last) last = n
    }
    now[id] = { last, size }
  }
  return { events: out, seen: now }
}

const shown = (v: unknown): string => list(v).join(', ')

/**
 * One event in plain words, for a timeline. A claim or a release names who did it;
 * the other kinds say what changed and leave the actor to be shown beside them.
 */
export function describeEvent(e: HistoryEvent): string {
  const d: Record<string, unknown> = e.data !== null && typeof e.data === 'object' ? e.data : {}
  const actor = str(e.actor) || 'unknown'
  switch (e.type as string) {
    case 'created':
      return str(d.parent) ? `card created as a subtask of ${str(d.parent)}` : 'card created'
    case 'claimed': {
      const by = str(d.by) || actor
      return str(d.from) ? `${by} took this card over from ${str(d.from)}` : `${by} took this card`
    }
    case 'released': {
      const by = str(d.by)
      return by && by !== actor ? `${actor} released the lock held by ${by}` : `${actor} let go of this card`
    }
    case 'changed': {
      if (d.body) return 'description edited'
      const field = str(d.field)
      if (!field) return 'card changed'
      const from = shown(d.from)
      const to = shown(d.to)
      if (!from) return `${field} set to ${to}`
      if (!to) return `${field} cleared (was ${from})`
      return `${field} changed from ${from} to ${to}`
    }
    case 'sprint': {
      const from = str(d.from)
      const to = str(d.to)
      if (!from) return to ? `added to sprint ${to}` : 'sprint changed'
      return `moved from sprint ${from} to ${to ? `sprint ${to}` : 'the backlog'}`
    }
    case 'memory':
      return 'memory updated'
    case 'mistake':
      return `mistake ${str(d.mistake)} ${d.edited ? 'edited' : 'recorded'}`
    case 'child':
      return `subtask ${str(d.child)} added`
    default:
      return str(e.type) || 'card changed'
  }
}
