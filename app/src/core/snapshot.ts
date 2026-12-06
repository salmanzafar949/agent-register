import type { RegisterFiles } from './files'
import { type EventType, type HistoryEvent, type Seen, appendEvent, hasHistory, readNewEvents } from './history'
import { hashOf, list, str } from './parse'
import { type Entry, type Register, childHeadings, childrenOf, loadRegister } from './register'

type FieldValue = string | string[]

/** What one task looked like at one moment. Two prints that are equal mean nothing worth an event changed. */
export interface TaskPrint {
  /** Every front-matter field. A list is a list of strings; an empty field or list is ''. */
  fields: Record<string, FieldValue>
  /** A hash of the body, leaving out the child headings: a new child is its own event. */
  body: string
  /** A hash of the task's own memory file, or '' when it has none. */
  memory: string
  /** The mistakes linked to the task, from either side, in ID order. */
  mistakes: { id: string; status: string; hash: string }[]
  /** The IDs of its children, inline or with a file. */
  children: string[]
}

/** A print of every readable task, by task ID. */
export type Snapshot = Record<string, TaskPrint>

/** One difference between two snapshots, ready to be written to the task's history. */
export interface Change { task: string; type: EventType; actor: string; data: Record<string, unknown> }

// Fields that say nothing on their own (`updated`), or that have an event type of their own.
const QUIET = new Set(['id', 'updated', 'claimed_by', 'claimed_at', 'sprint', 'mistakes', 'learnings'])

function valueOf(v: unknown): FieldValue {
  if (Array.isArray(v)) {
    const items = list(v)
    return items.length ? items : ''
  }
  if (v !== null && typeof v === 'object') return JSON.stringify(v)
  return str(v)
}

const same = (a: FieldValue | undefined, b: FieldValue | undefined): boolean => JSON.stringify(a ?? '') === JSON.stringify(b ?? '')

function printOf(reg: Register, t: Entry): TaskPrint {
  const fields: Record<string, FieldValue> = {}
  for (const [key, value] of Object.entries(t.data)) fields[key] = valueOf(value)
  const listed = list(t.data.mistakes)
  const headings = new Set(childHeadings(t.id, t.body).map((h) => h.id))
  const isChildHeading = (line: string) => /^###\s/.test(line) && headings.has(line.replace(/^###\s+/, '').split(/\s/)[0])
  return {
    fields,
    body: hashOf(t.body.split(/\r?\n/).filter((line) => !isChildHeading(line)).join('\n').trimEnd()),
    memory: hashOf(reg.memory.find((m) => m.id === t.id)?.raw ?? '', ''),
    mistakes: reg.mistakes
      .filter((m) => str(m.data.task) === t.id || listed.includes(m.path) || listed.includes(m.id))
      .map((m) => ({ id: m.id, status: str(m.data.status), hash: hashOf(m.raw) }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    children: childrenOf(reg, t).map((c) => c.id),
  }
}

/**
 * A print of every task in the register. A task whose file cannot be parsed, or whose ID cannot name a
 * history file, has no print. Pass the previous snapshot as `carry` to keep the last good print of such
 * a task (an agent may be half-way through writing it), so that it is not reported
 * as new when it can be read again.
 */
export function takeSnapshot(reg: Register, carry: Snapshot = {}): Snapshot {
  const snap: Snapshot = {}
  for (const t of reg.tasks) {
    // A task whose ID cannot name a history file is left out: it would make every record fail.
    if (!t.error && hasHistory(t.id)) snap[t.id] = printOf(reg, t)
  }
  for (const [id, print] of Object.entries(carry)) {
    if (!snap[id]) snap[id] = print
  }
  return snap
}

const EMPTY: TaskPrint = { fields: {}, body: '', memory: '', mistakes: [], children: [] }

/**
 * The changes that explain how `before` became `after`, in task ID order. The actor
 * is a guess from the files: whoever holds the task's claim (or held it, for a
 * release), or `unknown`. A task that is in `before` and not in `after` is not
 * reported: register files are never deleted.
 */
export function diffSnapshots(before: Snapshot, after: Snapshot): Change[] {
  const out: Change[] = []
  for (const id of Object.keys(after).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
    const now = after[id]
    const isNew = !before[id]
    // A new task is compared with an empty one that has the same fields and body,
    // so only its claim, sprint, memory, mistakes and children are reported with it.
    const was = before[id] ?? { ...EMPTY, fields: { ...now.fields, claimed_by: '', sprint: '' }, body: now.body }
    const text = (print: TaskPrint, key: string) => str(print.fields[key])
    const holder = text(now, 'claimed_by')
    const actor = holder || 'unknown'
    const add = (type: EventType, data: Record<string, unknown>, by = actor) => out.push({ task: id, type, actor: by, data })

    if (isNew) add('created', { title: text(now, 'title'), ...(text(now, 'parent') ? { parent: text(now, 'parent') } : {}) })

    const held = text(was, 'claimed_by')
    if (holder && holder !== held) add('claimed', held ? { by: holder, from: held } : { by: holder })
    else if (held && !holder) add('released', { by: held }, held)

    for (const key of new Set([...Object.keys(now.fields), ...Object.keys(was.fields)])) {
      if (QUIET.has(key) || same(was.fields[key], now.fields[key])) continue
      add('changed', { field: key, from: was.fields[key] ?? '', to: now.fields[key] ?? '' })
    }
    if (was.body !== now.body) add('changed', { body: true })

    if (text(was, 'sprint') !== text(now, 'sprint')) add('sprint', { from: text(was, 'sprint'), to: text(now, 'sprint') })
    if (now.memory && now.memory !== was.memory) add('memory', { path: `memory/${id}.md` })
    for (const m of now.mistakes) {
      const old = was.mistakes.find((x) => x.id === m.id)
      if (!old) add('mistake', { mistake: m.id, status: m.status })
      else if (old.hash !== m.hash) add('mistake', { mistake: m.id, status: m.status, edited: true })
    }
    for (const child of now.children) {
      if (!was.children.includes(child)) add('child', { child })
    }
  }
  return out
}

/** Append each change to its task's history. `actor`, when given, replaces the guessed one. Returns the events as written. */
export async function recordChanges(files: RegisterFiles, changes: Change[], opts: { actor?: string; at?: Date } = {}): Promise<HistoryEvent[]> {
  const out: HistoryEvent[] = []
  for (const c of changes) out.push(await appendEvent(files, c.task, { type: c.type, actor: opts.actor || c.actor, at: opts.at, data: c.data }))
  return out
}

/** What a watcher remembers of a register between two looks at it. It is plain data and can be saved as JSON. */
export interface WatchState { snapshot: Snapshot; seen: Record<string, Seen> }

/**
 * Look at a register again and bring its history up to date with what changed
 * outside the app since `state` was taken.
 *
 * Changes made through the write functions are already in history; an agent's
 * direct edit of a file is not. So the new history lines are read first, and a
 * difference in the files is recorded only when none of those lines already says
 * it. Returns the new state and every event since the last look, the ones found
 * and then the ones written here, so that each is handed on exactly once.
 *
 * With no state, the register is taken as it is and nothing is recorded. Throws
 * RegisterNotFoundError when the folder is not there.
 */
export function recordOutsideChanges(files: RegisterFiles, state: WatchState | undefined): Promise<{ state: WatchState; events: HistoryEvent[] }> {
  return files.exclusive(() => recordOutside(files, state))
}

async function recordOutside(files: RegisterFiles, state: WatchState | undefined): Promise<{ state: WatchState; events: HistoryEvent[] }> {
  const reg = await loadRegister(files)
  if (!state) return { state: { snapshot: takeSnapshot(reg), seen: (await readNewEvents(files, {})).seen }, events: [] }
  const found = await readNewEvents(files, state.seen)
  const snapshot = takeSnapshot(reg, state.snapshot)
  const said = found.events.map((e) => `${e.task}\n${e.type}\n${JSON.stringify(e.data)}`)
  const unsaid = diffSnapshots(state.snapshot, snapshot).filter((c) => {
    const at = said.indexOf(`${c.task}\n${c.type}\n${JSON.stringify(c.data)}`)
    if (at >= 0) said.splice(at, 1)
    return at < 0
  })
  const written = await recordChanges(files, unsaid)
  // Read the positions again so that the lines just written are not handed on a second time.
  const seen = written.length ? (await readNewEvents(files, found.seen)).seen : found.seen
  return { state: { snapshot, seen }, events: [...found.events, ...written] }
}
