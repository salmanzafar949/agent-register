import { Document, isMap, isNode, isSeq, parseDocument, visit } from 'yaml'
import { ConflictError, type RegisterFiles, readTextIfExists } from './files'
import { INITIALS, nextChildId, nextId, nextSprintId, slugify } from './ids'
import { FRONT_MATTER, type IndexLine, formatIndexLine, hashOf, list, oneLine, parseDoc, str } from './parse'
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
  "# One line per entry, never details. Edit only your own task's lines.\n# - id | title | status | last updated | path\n"
/**
 * The contents page `.register/index`, up to and including its "## Topics" heading. The same text as
 * `templates/contents.md` at the repository root; a test keeps the two in step.
 */
export const CONTENTS_HEADER = `# Register contents

- [Tasks](tasks/index): what is being done, and by whom
- [Learnings](learnings/index): what is known about this project
- [Mistakes](mistakes/index): what went wrong, and the rule that prevents it
- [Memory](memory/index): what happened on each task
- [Artifacts](artifacts/index): what each task produced
- [Sprints](sprints/index): which tasks are planned for when

## Topics
`
const TOPICS_HEADING = '## Topics'

/** Where the topic list of a contents page starts and ends: the "- " lines straight after the heading. */
function topicList(lines: string[]): { at: number; end: number } | undefined {
  const at = lines.findIndex((l) => l.trim() === TOPICS_HEADING)
  if (at < 0) return undefined
  let end = at + 1
  while (end < lines.length && lines[end]!.startsWith('- ')) end++
  return { at, end }
}

/**
 * The contents page for these topics. Only the topic list is replaced: every line of `existing`
 * above the "## Topics" heading, and everything after the list, is kept, so what a person wrote
 * stays. With no page, or an empty one, the fixed part is `CONTENTS_HEADER`.
 */
export function contentsText(existing: string | undefined, topics: string[]): string {
  const body = topics.map((t) => `- ${oneLine(t)}\n`).join('')
  if (!existing?.trim()) return CONTENTS_HEADER + body
  const text = existing.replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const found = topicList(lines)
  if (!found) return `${text.replace(/\n*$/, '')}\n\n${TOPICS_HEADING}\n${body}`
  const after = lines.slice(found.end).join('\n').replace(/^\n*/, '').replace(/\n*$/, '')
  return `${lines.slice(0, found.at).join('\n')}\n${TOPICS_HEADING}\n${body}${after ? `\n${after}\n` : ''}`
}

/** The topics a contents page lists: the "- " lines straight after its "## Topics" heading. */
export function topicsIn(contents: string): string[] {
  const lines = contents.replace(/\r\n/g, '\n').split('\n')
  const found = topicList(lines)
  if (!found) return []
  return lines.slice(found.at + 1, found.end).map((l) => l.slice(2).trim()).filter(Boolean)
}

export const MISTAKE_STATUSES = ['active', 'superseded', 'promoted']
export const MISTAKE_BODY =
  '## What happened\n\n## How it was caught\n\n## Root cause\n\n## Fix\n\n## Rule for next time\n'
export const MEMORY_BODY = '## Done\n\n## Decisions\n\n## Learned\n\n## Files touched\n\n## Next step\n'

const YAML_OUT = { nullStr: '', lineWidth: 0, flowCollectionPadding: false }

const unix = (s: string): string => s.replace(/\r\n?/g, '\n')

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
export async function upsertIndexLine(files: RegisterFiles, folder: Folder, line: IndexLine): Promise<void> {
  const rel = `${folder}/index`
  const raw = (await readTextIfExists(files, rel)) ?? INDEX_HEADER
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
  await files.write(rel, `${lines.join('\n')}\n`)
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

// Replace a file; with `ifHash`, only if it is still what the caller read, so an edit made in between is not lost.
async function writeChecked(files: RegisterFiles, rel: string, raw: string, ifHash?: string): Promise<void> {
  try {
    await files.write(rel, raw, ifHash ? { ifHash } : undefined)
  } catch (e) {
    if (e instanceof ConflictError) throw new StaleError(`${rel} changed on disk after you opened it`)
    throw e
  }
}

function checkIdParts(initials: string, today: string): string {
  const who = initials.trim().toLowerCase()
  if (!INITIALS.test(who)) throw new Error('initials must be 1 to 8 letters or digits')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('date must be YYYY-MM-DD')
  return who
}

// Index lines are always built from the file as written, so the two cannot disagree.

async function writeTask(files: RegisterFiles, e: Entry, raw: string, ifHash?: string): Promise<void> {
  await writeChecked(files, e.path, raw, ifHash)
  const d = parseDoc(raw).data
  const claimedBy = oneLine(str(d.claimed_by))
  await upsertIndexLine(files, 'tasks', {
    id: e.id,
    title: str(d.title),
    status: claimedBy ? `${str(d.status)} (${claimedBy})` : str(d.status),
    updated: str(d.updated),
    path: e.path,
  })
}

// A mistakes index line carries the rule in one sentence and `<status> [<tags>]`.
async function writeMistake(files: RegisterFiles, id: string, rel: string, raw: string, today: string, ifHash?: string): Promise<void> {
  await writeChecked(files, rel, raw, ifHash)
  const { data, body } = parseDoc(raw)
  await upsertIndexLine(files, 'mistakes', {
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
function recorded<T>(files: RegisterFiles, actor: string | undefined, write: (reg: Register) => Promise<T>): Promise<T> {
  // One write at a time per register in this process: each reads the register, then writes it, with awaits between.
  return files.exclusive(async () => {
    const reg = await loadRegister(files)
    const before = takeSnapshot(reg)
    const out = await write(reg)
    await recordChanges(files, diffSnapshots(before, takeSnapshot(await loadRegister(files))), { actor: oneLine(actor ?? '') || 'unknown' })
    return out
  })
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

export async function createTask(files: RegisterFiles, t: NewTask): Promise<string> {
  const initials = checkIdParts(t.initials, t.today)
  return recorded(files, t.actor, async (reg) => {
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
    await files.write(rel, renderDoc(data, `## Goal\n${unix(t.goal).trim()}\n\n## Children\n`))
    await upsertIndexLine(files, 'tasks', { id, title, status: 'open', updated: t.today, path: rel })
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
export async function updateTask(files: RegisterFiles, id: string, edit: TaskEdit): Promise<void> {
  await recorded(files, edit.actor, async (reg) => {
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
    await writeTask(files, e, setBody(setFrontMatter(e.raw, changes), edit.body), edit.expectedHash)
  })
}

/**
 * Change a task's status and nothing else but its updated date. The file is read
 * again here, so what an agent changed a moment ago (title, tags, body) is kept as
 * it is. Same rules as updateTask: an unknown status, or `done` with an unfinished
 * subtask, is refused. Nothing is written when the status is already the one asked for.
 */
export async function moveTask(files: RegisterFiles, id: string, status: string, today: string, actor?: string): Promise<void> {
  await recorded(files, actor, async (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    if (!TASK_STATUSES.includes(status)) throw new Error(`unknown status: ${status}`)
    if (str(e.data.status) === status) return
    if (status === 'done') checkDone(reg, e)
    await writeTask(files, e, setFrontMatter(e.raw, { status, updated: today }))
  })
}

// Set one optional field. Nothing is written when the file already says the same.
async function setOptional(files: RegisterFiles, id: string, key: string, value: string, today: string, actor: string | undefined, check: (reg: Register) => void): Promise<void> {
  await recorded(files, actor, async (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    check(reg)
    if (str(e.data[key]) === oneLine(value)) return
    await writeTask(files, e, setFrontMatter(e.raw, { [key]: oneLine(value) || null, updated: today }))
  })
}

/** Put a task in a sprint, or in the backlog with ''. Throws NotFoundError for a sprint that does not exist. */
export async function setTaskSprint(files: RegisterFiles, id: string, sprintId: string, today: string, actor?: string): Promise<void> {
  await setOptional(files, id, 'sprint', sprintId, today, actor, (reg) => checkSprint(reg, oneLine(sprintId)))
}

/** Set a task's priority: high, normal or low, or '' for none (which reads as normal). */
export async function setTaskPriority(files: RegisterFiles, id: string, priority: string, today: string, actor?: string): Promise<void> {
  await setOptional(files, id, 'priority', priority, today, actor, () => checkPriority(oneLine(priority)))
}

/**
 * Add a subtask: its own file and index line, and a `### <id>.<n> — <title>` heading
 * at the end of the parent's Children section. The subtask starts open and
 * unclaimed, with the parent's tags, and its notes go in the parent's memory file
 * until it has one of its own. Returns the child ID.
 */
export async function addChild(files: RegisterFiles, id: string, title: string, today: string, actor?: string): Promise<string> {
  return recorded(files, actor, async (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    if (parentOf(e)) throw new Error(`${id} is a subtask and cannot have subtasks. Add the work to ${parentOf(e)}.`)
    const childId = nextChildId(id, e.body, [...reg.tasks.map((t) => t.id), ...reg.indexes.tasks.map((l) => l.id)])
    const childTitle = oneLine(title) || 'Untitled'
    const rel = `tasks/${childId}-${slugify(childTitle)}.md`
    const data = {
      id: childId, title: childTitle, parent: id, status: 'open', claimed_by: null, claimed_at: null,
      tags: list(e.data.tags), updated: today, memory: str(e.data.memory) || `memory/${id}.md`, artifacts: [], mistakes: [],
    }
    await files.write(rel, renderDoc(data, '## Goal\n'))
    await upsertIndexLine(files, 'tasks', { id: childId, title: childTitle, status: 'open', updated: today, path: rel })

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
    await writeTask(files, e, setBody(setFrontMatter(e.raw, { updated: today }), `${lines.join('\n')}\n`))
    return childId
  })
}

/**
 * `who` is written to claimed_by as given: `<agent>/<initials>` or a bare name. An
 * open task becomes in progress. `actor` is who made the claim, when that is not
 * `who`. Throws BlockedByParentError for a subtask whose parent is blocked.
 */
export async function claimTask(files: RegisterFiles, id: string, who: string, now: Date, today: string, actor?: string): Promise<void> {
  const claimedBy = oneLine(who)
  await recorded(files, actor ?? claimedBy, async (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    if (!claimedBy) throw new Error('claimed_by is required to claim a task')
    if (blockedByParent(reg, e)) throw new BlockedByParentError(`${id} cannot be claimed: its parent ${parentOf(e)} is blocked`)
    const status = str(e.data.status) === 'open' ? 'in progress' : str(e.data.status)
    const claimedAt = now.toISOString().replace(/\.\d{3}Z$/, 'Z')
    const previous = str(e.data.claimed_by)
    if (previous && previous !== claimedBy && claimState(e, memoryOf(reg, e), now) === 'expired') {
      await noteTakeover(files, reg, e, claimedBy, previous, str(e.data.claimed_at).slice(0, 10) || str(e.data.updated), today)
    }
    await writeTask(files, e, setFrontMatter(e.raw, { status, claimed_by: claimedBy, claimed_at: claimedAt, updated: today }))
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
async function noteTakeover(files: RegisterFiles, reg: Register, task: Entry, who: string, previous: string, claimDate: string, today: string): Promise<void> {
  const line = `- ${today} ${who} started. Took over from ${previous}, whose claim of ${claimDate || 'an unknown date'} had expired.`
  const existing = memoryOf(reg, task)
  if (existing && !existing.error) {
    await files.write(existing.path, setBody(setFrontMatter(existing.raw, { updated: today }), addToDone(existing.body, line)))
    await upsertIndexLine(files, 'memory', {
      id: existing.id, title: titleOf(reg.tasks.find((t) => t.id === existing.id) ?? task), status: str(existing.data.agent), updated: today, path: existing.path,
    })
    return
  }
  if (existing) return // a malformed memory file is not rewritten
  const rel = `memory/${task.id}.md`
  const body = addToDone(MEMORY_BODY, line)
  await files.write(rel, renderDoc({ task: task.id, agent: who, updated: today, commit: null }, body))
  await upsertIndexLine(files, 'memory', { id: task.id, title: titleOf(task), status: who, updated: today, path: rel })
}

export async function releaseTask(files: RegisterFiles, id: string, today: string, actor?: string): Promise<void> {
  await recorded(files, actor, async (reg) => {
    const e = mustFind(reg.tasks, id, 'Task')
    await writeTask(files, e, setFrontMatter(e.raw, { claimed_by: null, claimed_at: null, updated: today }))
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
export async function createMistake(files: RegisterFiles, m: NewMistake): Promise<string> {
  const initials = checkIdParts(m.initials, m.today)
  return recorded(files, m.actor, async (reg) => {
    const task = mustFind(reg.tasks, m.taskId, 'Task')
    const existing = [...reg.mistakes.map((e) => e.id), ...reg.indexes.mistakes.map((l) => l.id)]
    const id = nextId('M', m.today, initials, existing)
    const rel = `mistakes/${id}-${slugify(oneLine(m.summary))}.md`
    const data = { id, task: m.taskId, tags: m.tags, date: m.today, status: 'active', superseded_by: null, promoted_to: null }
    await writeMistake(files, id, rel, renderDoc(data, unix(m.body).trim() ? unix(m.body) : MISTAKE_BODY), m.today)
    if (!task.error) {
      await writeTask(files, task, setFrontMatter(task.raw, { mistakes: [...list(task.data.mistakes), rel], updated: m.today }))
    }
    return id
  })
}

export interface MistakeEdit {
  status: string; tags: string[]; supersededBy: string; promotedTo: string; body: string; expectedHash?: string; today: string
  actor?: string
}

export async function updateMistake(files: RegisterFiles, id: string, edit: MistakeEdit): Promise<void> {
  await recorded(files, edit.actor, async (reg) => {
    const e = mustFind(reg.mistakes, id, 'Mistake')
    checkFresh(e, edit.expectedHash)
    if (!MISTAKE_STATUSES.includes(edit.status) && (!edit.status || edit.status !== str(e.data.status))) throw new Error(`unknown status: ${edit.status}`)
    const raw = setFrontMatter(e.raw, {
      status: edit.status, tags: edit.tags,
      superseded_by: oneLine(edit.supersededBy) || null, promoted_to: oneLine(edit.promotedTo) || null,
    })
    await writeMistake(files, id, e.path, setBody(raw, edit.body), edit.today, edit.expectedHash)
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
export async function saveMemory(files: RegisterFiles, taskId: string, edit: MemoryEdit): Promise<void> {
  await recorded(files, edit.actor, async (reg) => {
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
    await writeChecked(files, rel, raw, existing ? edit.expectedHash : undefined)
    await upsertIndexLine(files, 'memory', {
      id: taskId, title: titleOf(task), status: fields.agent ?? '', updated: edit.today, path: rel,
    })
    if (parentOf(task) && !task.error && str(task.data.memory) !== rel) {
      await writeTask(files, task, setFrontMatter(task.raw, { memory: rel }))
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
async function writeSprint(files: RegisterFiles, id: string, rel: string, raw: string, today: string, ifHash?: string): Promise<void> {
  await writeChecked(files, rel, raw, ifHash)
  const d = parseDoc(raw).data
  await upsertIndexLine(files, 'sprints', { id, title: str(d.name), status: str(d.status), updated: today, path: rel })
}

export interface NewSprint { name: string; start: string; end: string; goal: string; today: string }

/** A new sprint starts `planned`. Its ID carries the day it starts. Creates sprints/ when the register has none. Returns the ID. */
export async function createSprint(files: RegisterFiles, s: NewSprint): Promise<string> {
  checkSprintFields(s.name, s.start, s.end)
  return files.exclusive(async () => {
    const reg = await loadRegister(files)
    const id = nextSprintId(s.start, [...reg.sprints.map((e) => e.id), ...reg.indexes.sprints.map((l) => l.id)])
    const name = oneLine(s.name)
    const rel = `sprints/${id}-${slugify(name)}.md`
    const data = { id, name, start: s.start, end: s.end, status: 'planned' }
    await writeSprint(files, id, rel, renderDoc(data, `## Goal\n${unix(s.goal).trim()}\n`), s.today)
    return id
  })
}

export interface SprintEdit {
  name: string; start: string; end: string; status: string; body: string; expectedHash?: string; today: string
}

/** Throws ActiveSprintError when the status is `active` and another sprint already is. */
export async function updateSprint(files: RegisterFiles, id: string, edit: SprintEdit): Promise<void> {
  await files.exclusive(async () => {
    const reg = await loadRegister(files)
    const e = mustFind(reg.sprints, id, 'Sprint')
    checkFresh(e, edit.expectedHash)
    if (!SPRINT_STATUSES.includes(edit.status)) throw new Error(`unknown status: ${edit.status}`)
    checkSprintFields(edit.name, edit.start, edit.end)
    const active = reg.sprints.find((s) => s.id !== id && statusOf(s) === 'active')
    if (edit.status === 'active' && active) {
      throw new ActiveSprintError(`${active.id} is already active. Close it before starting ${id}.`)
    }
    const raw = setFrontMatter(e.raw, { name: oneLine(edit.name), start: edit.start, end: edit.end, status: edit.status })
    await writeSprint(files, id, e.path, setBody(raw, edit.body), edit.today, edit.expectedHash)
  })
}
