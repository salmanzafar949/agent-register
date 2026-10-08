import fs from 'node:fs'
import path from 'node:path'
import { Document, isMap, isNode, isSeq, parseDocument, visit } from 'yaml'
import { INITIALS, nextChildId, nextId, nextSprintId, slugify } from './ids'
import { FRONT_MATTER, type IndexLine, formatIndexLine, hashOf, list, oneLine, parseDoc, str } from './parse'
import { resolveInside } from './paths'
import {
  type Entry, type Folder, PRIORITIES, type Register, SPRINT_STATUSES, TASK_STATUSES, UNFINISHED_STATUSES, blockedByParent,
  fileChildrenOf, loadRegister, memoryOf, parentOf, statusOf, titleOf,
} from './register'
import { claimState } from './health'
import { diffSnapshots, recordChanges, takeSnapshot } from './snapshot'

export { TASK_STATUSES, hashOf, oneLine }

export class StaleError extends Error {}
export class NotFoundError extends Error {}
/** A parent cannot be done while a subtask with a file is open, in progress, in review or blocked. */
export class UnfinishedChildrenError extends Error {}
/** A subtask cannot be claimed while its parent is blocked. */
export class BlockedByParentError extends Error {}
/** At most one sprint is active. */
export class ActiveSprintError extends Error {}

export const INDEX_HEADER =
  "# One line per entry, never details. Edit only your own task's lines.\n# id | title | status | last updated | path\n"
export const MISTAKE_STATUSES = ['active', 'superseded', 'promoted']
export const MISTAKE_BODY =
  '## What happened\n\n## How it was caught\n\n## Root cause\n\n## Fix\n\n## Rule for next time\n'
export const MEMORY_BODY = '## Done\n\n## Decisions\n\n## Files touched\n\n## Next step\n'

const YAML_OUT = { nullStr: '', lineWidth: 0, flowCollectionPadding: false }

const unix = (s: string): string => s.replace(/\r\n?/g, '\n')

export function writeAtomic(abs: string, content: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const tmp = `${abs}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, content)
  fs.renameSync(tmp, abs)
}

export function renderDoc(data: Record<string, unknown>, body: string): string {
  const doc = new Document(data)
  visit(doc, {
    Seq(_key, node) {
      node.flow = true
    },
  })
  return `---\n${doc.toString(YAML_OUT)}---\n${body}`
}

/** Set front-matter fields, leaving every other field, its order and its comment as they are. null empties a field. */
export function setFrontMatter(raw: string, changes: Record<string, unknown>): string {
  const m = FRONT_MATTER.exec(raw)
  if (!m) throw new Error('file has no front matter')
  const doc = parseDocument(m[1])
  if (doc.errors.length) throw new Error('front matter cannot be parsed')
  if (!isMap(doc.contents)) throw new Error('front matter is not a list of fields')
  for (const [key, value] of Object.entries(changes)) {
    const node = doc.createNode(value ?? null)
    if (isSeq(node)) node.flow = true
    // The templates put a hint after some fields (`status: open  # open | done`).
    const old = doc.get(key, true)
    if (isNode(old) && old.comment) node.comment = old.comment
    doc.set(key, node)
  }
  return `---\n${doc.toString(YAML_OUT)}---\n${m[2]}`
}

/** Replace the body, stored with \n line endings. */
export function setBody(raw: string, body: string): string {
  const m = FRONT_MATTER.exec(raw)
  if (!m) throw new Error('file has no front matter')
  return `---\n${unix(m[1])}\n---\n${unix(body)}`
}

/**
 * Write one entry's line in a folder's index: replace it when the ID is already
 * there, otherwise append it. Other lines and their order are not touched.
 * Artifact lines share their task's ID, so they are matched on the path as well.
 */
export function upsertIndexLine(root: string, folder: Folder, line: IndexLine): void {
  const abs = resolveInside(root, `${folder}/index`)
  const raw = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : INDEX_HEADER
  const lines = raw.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  const clean: IndexLine = {
    id: oneLine(line.id), title: oneLine(line.title), status: oneLine(line.status),
    updated: oneLine(line.updated), path: oneLine(line.path),
  }
  const at = lines.findIndex((l) => {
    if (!l.startsWith('- ')) return false
    const p = l.slice(2).split('|').map((s) => s.trim())
    if (p[0] !== clean.id) return false
    return folder !== 'artifacts' || p.slice(4).join('|') === clean.path
  })
  if (at >= 0) lines[at] = formatIndexLine(clean)
  else lines.push(formatIndexLine(clean))
  writeAtomic(abs, `${lines.join('\n')}\n`)
}

function mustFind(entries: Entry[], id: string, what: string): Entry {
  const e = entries.find((x) => x.id === id)
  if (!e) throw new NotFoundError(`${what} ${id} not found`)
  return e
}

function checkFresh(e: Entry, expectedHash?: string): void {
  if (expectedHash && hashOf(e.raw) !== expectedHash) {
    throw new StaleError(`${e.path} changed on disk after you opened it`)
  }
}

function checkIdParts(initials: string, today: string): string {
  const who = initials.trim().toLowerCase()
  if (!INITIALS.test(who)) throw new Error('initials must be 1 to 8 letters or digits')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('date must be YYYY-MM-DD')
  return who
}

// Index lines are always built from the file as written, so the two cannot disagree.

function writeTask(root: string, e: Entry, raw: string): void {
  writeAtomic(resolveInside(root, e.path), raw)
  const d = parseDoc(raw).data
  const claimedBy = oneLine(str(d.claimed_by))
  upsertIndexLine(root, 'tasks', {
    id: e.id,
    title: str(d.title),
    status: claimedBy ? `${str(d.status)} (${claimedBy})` : str(d.status),
    updated: str(d.updated),
    path: e.path,
  })
}

// A mistakes index line carries the rule in one sentence and `<status> [<tags>]`.
function writeMistake(root: string, id: string, rel: string, raw: string, today: string): void {
  writeAtomic(resolveInside(root, rel), raw)
  const { data, body } = parseDoc(raw)
  upsertIndexLine(root, 'mistakes', {
    id,
    title: titleOf({ kind: 'mistake', id, path: rel, data, body }),
    status: `${str(data.status)} [${list(data.tags).join(', ')}]`,
    updated: str(data.date) || today,
    path: rel,
  })
}

/**
 * Run a write, then add to history what it changed: the tasks are fingerprinted
 * before and after, and each difference becomes an event by `actor`. A write that
 * throws records nothing.
 */
function recorded<T>(root: string, actor: string | undefined, write: (reg: Register) => T): T {
  const reg = loadRegister(root)
  const before = takeSnapshot(reg)
  const out = write(reg)
  recordChanges(root, diffSnapshots(before, takeSnapshot(loadRegister(root))), { actor: oneLine(actor ?? '') || 'unknown' })
  return out
}

function checkPriority(priority: string): void {
  if (priority && !(PRIORITIES as readonly string[]).includes(priority)) throw new Error(`unknown priority: ${priority}`)
}

function checkSprint(reg: Register, sprintId: string): void {
  if (sprintId) mustFind(reg.sprints, sprintId, 'Sprint')
}

// An optional field is written when it has a value, and emptied only when the file
// already has it: a task with no priority or sprint does not gain an empty field.
function optional(e: Entry, changes: Record<string, unknown>, key: string, value: string | undefined): void {
  if (value === undefined) return
  const clean = oneLine(value)
  if (clean || key in e.data) changes[key] = clean || null
}

/** `actor` is who is making the change, for the task's history; it is recorded as `unknown` when left out. */
export interface NewTask {
  title: string; tags: string[]; goal: string; initials: string; today: string
  priority?: string; sprint?: string; actor?: string
}

export function createTask(root: string, t: NewTask): string {
  const initials = checkIdParts(t.initials, t.today)
  return recorded(root, t.actor, (reg) => {
    checkPriority(t.priority ?? '')
    checkSprint(reg, t.sprint ?? '')
    const existing = [...reg.tasks.map((e) => e.id), ...reg.indexes.tasks.map((l) => l.id)]
    const id = nextId('T', t.today, initials, existing)
    const title = oneLine(t.title) || 'Untitled'
    const rel = `tasks/${id}-${slugify(title)}.md`
    const data = {
      id, title, status: 'open', claimed_by: null, claimed_at: null, tags: t.tags, updated: t.today,
      ...(t.priority ? { priority: t.priority } : {}), ...(t.sprint ? { sprint: t.sprint } : {}),
      memory: `memory/${id}.md`, artifacts: [], mistakes: [],
    }
    writeAtomic(resolveInside(root, rel), renderDoc(data, `## Goal\n${unix(t.goal).trim()}\n\n## Children\n`))
    upsertIndexLine(root, 'tasks', { id, title, status: 'open', updated: t.today, path: rel })
    return id
  })
}

/** `priority` and `sprint` are optional: leave one out to keep what the file has, pass '' to empty it. */
export interface TaskEdit {
  title: string; status: string; tags: string[]; body: string; expectedHash?: string; today: string
  priority?: string; sprint?: string; actor?: string
}

function checkDone(reg: Register, e: Entry): void {
  const open = fileChildrenOf(reg, e).filter((c) => UNFINISHED_STATUSES.includes(statusOf(c)))
  if (open.length) {
    throw new UnfinishedChildrenError(
      `${e.id} cannot be done while a subtask is unfinished: ${open.map((c) => `${c.id} is ${statusOf(c)}`).join(', ')}`,
    )
  }
}

/** Throws UnfinishedChildrenError when the status is `done` and a subtask with a file is not finished. */
export function updateTask(root: string, id: string, edit: TaskEdit): void {
  recorded(root, edit.actor, (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    checkFresh(e, edit.expectedHash)
    // A status the file already has is let through, so that an edit of something else keeps it.
    if (!TASK_STATUSES.includes(edit.status) && (!edit.status || edit.status !== str(e.data.status))) throw new Error(`unknown status: ${edit.status}`)
    checkPriority(edit.priority ?? '')
    checkSprint(reg, edit.sprint ?? '')
    if (edit.status === 'done') checkDone(reg, e)
    const changes: Record<string, unknown> = {
      title: oneLine(edit.title) || 'Untitled', status: edit.status, tags: edit.tags, updated: edit.today,
    }
    optional(e, changes, 'priority', edit.priority)
    optional(e, changes, 'sprint', edit.sprint)
    writeTask(root, e, setBody(setFrontMatter(e.raw, changes), edit.body))
  })
}

/**
 * Change a task's status and nothing else but its updated date. The file is read
 * again here, so what an agent changed a moment ago (title, tags, body) is kept as
 * it is. Same rules as updateTask: an unknown status, or `done` with an unfinished
 * subtask, is refused. Nothing is written when the status is already the one asked for.
 */
export function moveTask(root: string, id: string, status: string, today: string, actor?: string): void {
  recorded(root, actor, (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    if (!TASK_STATUSES.includes(status)) throw new Error(`unknown status: ${status}`)
    if (str(e.data.status) === status) return
    if (status === 'done') checkDone(reg, e)
    writeTask(root, e, setFrontMatter(e.raw, { status, updated: today }))
  })
}

// Set one optional field. Nothing is written when the file already says the same.
function setOptional(root: string, id: string, key: string, value: string, today: string, actor: string | undefined, check: (reg: Register) => void): void {
  recorded(root, actor, (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    check(reg)
    if (str(e.data[key]) === oneLine(value)) return
    writeTask(root, e, setFrontMatter(e.raw, { [key]: oneLine(value) || null, updated: today }))
  })
}

/** Put a task in a sprint, or in the backlog with ''. Throws NotFoundError for a sprint that does not exist. */
export function setTaskSprint(root: string, id: string, sprintId: string, today: string, actor?: string): void {
  setOptional(root, id, 'sprint', sprintId, today, actor, (reg) => checkSprint(reg, oneLine(sprintId)))
}

/** Set a task's priority: high, normal or low, or '' for none (which reads as normal). */
export function setTaskPriority(root: string, id: string, priority: string, today: string, actor?: string): void {
  setOptional(root, id, 'priority', priority, today, actor, () => checkPriority(oneLine(priority)))
}

/**
 * Add a subtask: its own file and index line, and a `### <id>.<n> — <title>` heading
 * at the end of the parent's Children section. The subtask starts open and
 * unclaimed, with the parent's tags, and its notes go in the parent's memory file
 * until it has one of its own. Returns the child ID.
 */
export function addChild(root: string, id: string, title: string, today: string, actor?: string): string {
  return recorded(root, actor, (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    if (parentOf(e)) throw new Error(`${id} is a subtask and cannot have subtasks. Add the work to ${parentOf(e)}.`)
    const childId = nextChildId(id, e.body, [...reg.tasks.map((t) => t.id), ...reg.indexes.tasks.map((l) => l.id)])
    const childTitle = oneLine(title) || 'Untitled'
    const rel = `tasks/${childId}-${slugify(childTitle)}.md`
    const data = {
      id: childId, title: childTitle, parent: id, status: 'open', claimed_by: null, claimed_at: null,
      tags: list(e.data.tags), updated: today, memory: str(e.data.memory) || `memory/${id}.md`, artifacts: [], mistakes: [],
    }
    writeAtomic(resolveInside(root, rel), renderDoc(data, '## Goal\n'))
    upsertIndexLine(root, 'tasks', { id: childId, title: childTitle, status: 'open', updated: today, path: rel })

    const text = unix(e.body).trimEnd()
    const lines = text ? text.split('\n') : []
    let start = lines.findIndex((l) => /^##\s+Children\s*$/.test(l))
    if (start < 0) {
      if (lines.length) lines.push('')
      start = lines.push('## Children') - 1
    }
    let end = start + 1
    while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++
    while (end > start + 1 && lines[end - 1].trim() === '') end--
    lines.splice(end, 0, `### ${childId} — ${childTitle}`)
    writeTask(root, e, setBody(setFrontMatter(e.raw, { updated: today }), `${lines.join('\n')}\n`))
    return childId
  })
}

/**
 * `who` is written to claimed_by as given: `<agent>/<initials>` or a bare name. An
 * open task becomes in progress. `actor` is who made the claim, when that is not
 * `who`. Throws BlockedByParentError for a subtask whose parent is blocked.
 */
export function claimTask(root: string, id: string, who: string, now: Date, today: string, actor?: string): void {
  const claimedBy = oneLine(who)
  recorded(root, actor ?? claimedBy, (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    if (!claimedBy) throw new Error('claimed_by is required to claim a task')
    if (blockedByParent(reg, e)) throw new BlockedByParentError(`${id} cannot be claimed: its parent ${parentOf(e)} is blocked`)
    const status = str(e.data.status) === 'open' ? 'in progress' : str(e.data.status)
    const claimedAt = now.toISOString().replace(/\.\d{3}Z$/, 'Z')
    const previous = str(e.data.claimed_by)
    if (previous && previous !== claimedBy && claimState(e, memoryOf(reg, e), now) === 'expired') {
      noteTakeover(root, reg, e, claimedBy, previous, str(e.data.claimed_at).slice(0, 10) || str(e.data.updated), today)
    }
    writeTask(root, e, setFrontMatter(e.raw, { status, claimed_by: claimedBy, claimed_at: claimedAt, updated: today }))
  })
}

// Put `line` at the end of the `## Done` section; add the section when there is none.
function addToDone(body: string, line: string): string {
  const lines = unix(body).trimEnd().split('\n')
  const start = lines.findIndex((l) => /^##\s+Done\s*$/.test(l))
  if (start < 0) return `${lines.join('\n').trimEnd()}\n\n## Done\n${line}\n`
  let end = start + 1
  while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++
  while (end > start + 1 && lines[end - 1].trim() === '') end--
  lines.splice(end, 0, line)
  return `${lines.join('\n')}\n`
}

/**
 * SPEC.md section 6: an agent that takes over an expired claim says so in the task's
 * memory file. The line goes under Done in the task's own memory file, or in its
 * parent's for a subtask with none; a file is made when there is neither.
 */
function noteTakeover(root: string, reg: Register, task: Entry, who: string, previous: string, claimDate: string, today: string): void {
  const line = `- ${today} ${who} started. Took over from ${previous}, whose claim of ${claimDate || 'an unknown date'} had expired.`
  const existing = memoryOf(reg, task)
  if (existing && !existing.error) {
    writeAtomic(resolveInside(root, existing.path), setBody(setFrontMatter(existing.raw, { updated: today }), addToDone(existing.body, line)))
    upsertIndexLine(root, 'memory', {
      id: existing.id, title: titleOf(reg.tasks.find((t) => t.id === existing.id) ?? task), status: str(existing.data.agent), updated: today, path: existing.path,
    })
    return
  }
  if (existing) return // a malformed memory file is not rewritten
  const rel = `memory/${task.id}.md`
  const body = addToDone(MEMORY_BODY, line)
  writeAtomic(resolveInside(root, rel), renderDoc({ task: task.id, agent: who, updated: today, commit: null }, body))
  upsertIndexLine(root, 'memory', { id: task.id, title: titleOf(task), status: who, updated: today, path: rel })
}

export function releaseTask(root: string, id: string, today: string, actor?: string): void {
  recorded(root, actor, (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    writeTask(root, e, setFrontMatter(e.raw, { claimed_by: null, claimed_at: null, updated: today }))
  })
}

export interface NewMistake {
  taskId: string; summary: string; tags: string[]; body: string; initials: string; today: string; actor?: string
}

/**
 * `summary` names the file (its slug). The index line carries the first sentence
 * under "Rule for next time" in `body`. The mistake's path is added to its task's
 * `mistakes` list. Returns the new ID.
 */
export function createMistake(root: string, m: NewMistake): string {
  const initials = checkIdParts(m.initials, m.today)
  return recorded(root, m.actor, (reg) => {
    const task = mustFind(reg.tasks, m.taskId, 'Task')
    const existing = [...reg.mistakes.map((e) => e.id), ...reg.indexes.mistakes.map((l) => l.id)]
    const id = nextId('M', m.today, initials, existing)
    const rel = `mistakes/${id}-${slugify(oneLine(m.summary))}.md`
    const data = { id, task: m.taskId, tags: m.tags, date: m.today, status: 'active', superseded_by: null, promoted_to: null }
    writeMistake(root, id, rel, renderDoc(data, unix(m.body).trim() ? unix(m.body) : MISTAKE_BODY), m.today)
    if (!task.error) {
      writeTask(root, task, setFrontMatter(task.raw, { mistakes: [...list(task.data.mistakes), rel], updated: m.today }))
    }
    return id
  })
}

export interface MistakeEdit {
  status: string; tags: string[]; supersededBy: string; promotedTo: string; body: string; expectedHash?: string; today: string
  actor?: string
}

export function updateMistake(root: string, id: string, edit: MistakeEdit): void {
  recorded(root, edit.actor, (reg) => {
    const e = mustFind(reg.mistakes, id, 'Mistake')
    checkFresh(e, edit.expectedHash)
    if (!MISTAKE_STATUSES.includes(edit.status) && (!edit.status || edit.status !== str(e.data.status))) throw new Error(`unknown status: ${edit.status}`)
    const raw = setFrontMatter(e.raw, {
      status: edit.status, tags: edit.tags,
      superseded_by: oneLine(edit.supersededBy) || null, promoted_to: oneLine(edit.promotedTo) || null,
    })
    writeMistake(root, id, e.path, setBody(raw, edit.body), edit.today)
  })
}

/** `phase` is optional: leave it out to keep the file's phase, pass '' to empty it. */
export interface MemoryEdit {
  agent: string; commit: string; phase?: string; body: string; expectedHash?: string; today: string; actor?: string
}

/**
 * Write a task's own memory file, `memory/<task id>.md`. A subtask whose notes were
 * in its parent's memory file gets its own, and its `memory` field is pointed at it.
 */
export function saveMemory(root: string, taskId: string, edit: MemoryEdit): void {
  recorded(root, edit.actor, (reg) => {
    const task = mustFind(reg.tasks, taskId, 'Task')
    const existing = reg.memory.find((m) => m.id === taskId)
    const rel = existing?.path ?? `memory/${taskId}.md`
    const fields: Record<string, string | null> = {
      agent: oneLine(edit.agent) || null, updated: edit.today, commit: oneLine(edit.commit) || null,
    }
    if (edit.phase !== undefined) fields.phase = oneLine(edit.phase) || null
    let raw: string
    if (existing) {
      checkFresh(existing, edit.expectedHash)
      raw = setBody(setFrontMatter(existing.raw, fields), edit.body)
    } else {
      if (fields.phase === null) delete fields.phase
      raw = renderDoc({ task: taskId, ...fields }, unix(edit.body).trim() ? unix(edit.body) : MEMORY_BODY)
    }
    writeAtomic(resolveInside(root, rel), raw)
    upsertIndexLine(root, 'memory', {
      id: taskId, title: titleOf(task), status: fields.agent ?? '', updated: edit.today, path: rel,
    })
    if (parentOf(task) && !task.error && str(task.data.memory) !== rel) {
      writeTask(root, task, setFrontMatter(task.raw, { memory: rel }))
    }
  })
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
// Date.parse accepts 2026-02-30 and reads it as the 2nd of March, so the date is read back and compared.
const isDate = (s: string): boolean => {
  if (!DATE.test(s)) return false
  const t = Date.parse(`${s}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s
}

function checkSprintFields(name: string, start: string, end: string): void {
  if (!oneLine(name)) throw new Error('A sprint needs a name')
  if (!isDate(start) || !isDate(end)) throw new Error('A sprint\'s start and end must be dates written YYYY-MM-DD')
  if (end < start) throw new Error('A sprint cannot end before it starts')
}

// The date in a sprint's index line is the day the file was last written; the file has no date of its own for it.
function writeSprint(root: string, id: string, rel: string, raw: string, today: string): void {
  writeAtomic(resolveInside(root, rel), raw)
  const d = parseDoc(raw).data
  upsertIndexLine(root, 'sprints', { id, title: str(d.name), status: str(d.status), updated: today, path: rel })
}

export interface NewSprint { name: string; start: string; end: string; goal: string; today: string }

/** A new sprint starts `planned`. Its ID carries the day it starts. Creates sprints/ when the register has none. Returns the ID. */
export function createSprint(root: string, s: NewSprint): string {
  checkSprintFields(s.name, s.start, s.end)
  const reg = loadRegister(root)
  const id = nextSprintId(s.start, [...reg.sprints.map((e) => e.id), ...reg.indexes.sprints.map((l) => l.id)])
  const name = oneLine(s.name)
  const rel = `sprints/${id}-${slugify(name)}.md`
  const data = { id, name, start: s.start, end: s.end, status: 'planned' }
  writeSprint(root, id, rel, renderDoc(data, `## Goal\n${unix(s.goal).trim()}\n`), s.today)
  return id
}

export interface SprintEdit {
  name: string; start: string; end: string; status: string; body: string; expectedHash?: string; today: string
}

/** Throws ActiveSprintError when the status is `active` and another sprint already is. */
export function updateSprint(root: string, id: string, edit: SprintEdit): void {
  const reg = loadRegister(root)
  const e = mustFind(reg.sprints, id, 'Sprint')
  checkFresh(e, edit.expectedHash)
  if (!SPRINT_STATUSES.includes(edit.status)) throw new Error(`unknown status: ${edit.status}`)
  checkSprintFields(edit.name, edit.start, edit.end)
  const active = reg.sprints.find((s) => s.id !== id && statusOf(s) === 'active')
  if (edit.status === 'active' && active) {
    throw new ActiveSprintError(`${active.id} is already active. Close it before starting ${id}.`)
  }
  const raw = setFrontMatter(e.raw, { name: oneLine(edit.name), start: edit.start, end: edit.end, status: edit.status })
  writeSprint(root, id, e.path, setBody(raw, edit.body), edit.today)
}
