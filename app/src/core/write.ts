import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Document, isMap, isNode, isSeq, parseDocument, visit } from 'yaml'
import { INITIALS, nextChildId, nextId, slugify } from './ids'
import { FRONT_MATTER, type IndexLine, formatIndexLine, list, oneLine, parseDoc, str } from './parse'
import { resolveInside } from './paths'
import { type Entry, type Folder, loadRegister, titleOf } from './register'

export { oneLine }

export class StaleError extends Error {}
export class NotFoundError extends Error {}

export const INDEX_HEADER =
  "# One line per entry, never details. Edit only your own task's lines.\n# id | title | status | last updated | path\n"
export const TASK_STATUSES = ['open', 'in progress', 'blocked', 'done', 'dropped']
export const MISTAKE_STATUSES = ['active', 'superseded', 'promoted']
export const MISTAKE_BODY =
  '## What happened\n\n## How it was caught\n\n## Root cause\n\n## Fix\n\n## Rule for next time\n'
export const MEMORY_BODY = '## Done\n\n## Decisions\n\n## Files touched\n\n## Next step\n'

const YAML_OUT = { nullStr: '', lineWidth: 0, flowCollectionPadding: false }

export const hashOf = (raw: string): string => crypto.createHash('sha256').update(raw).digest('hex')

const unix = (s: string): string => s.replace(/\r\n?/g, '\n')

export function writeAtomic(abs: string, content: string): void {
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

export interface NewTask { title: string; tags: string[]; goal: string; initials: string; today: string }

export function createTask(root: string, t: NewTask): string {
  const initials = checkIdParts(t.initials, t.today)
  const reg = loadRegister(root)
  const existing = [...reg.tasks.map((e) => e.id), ...reg.indexes.tasks.map((l) => l.id)]
  const id = nextId('T', t.today, initials, existing)
  const title = oneLine(t.title) || 'Untitled'
  const rel = `tasks/${id}-${slugify(title)}.md`
  const data = {
    id, title, status: 'open', claimed_by: null, claimed_at: null, tags: t.tags, updated: t.today,
    memory: `memory/${id}.md`, artifacts: [], mistakes: [],
  }
  writeAtomic(resolveInside(root, rel), renderDoc(data, `## Goal\n${unix(t.goal).trim()}\n\n## Children\n`))
  upsertIndexLine(root, 'tasks', { id, title, status: 'open', updated: t.today, path: rel })
  return id
}

export interface TaskEdit { title: string; status: string; tags: string[]; body: string; expectedHash?: string; today: string }

export function updateTask(root: string, id: string, edit: TaskEdit): void {
  const e = mustFind(loadRegister(root).tasks, id, 'Task')
  checkFresh(e, edit.expectedHash)
  if (!TASK_STATUSES.includes(edit.status)) throw new Error(`unknown status: ${edit.status}`)
  const raw = setFrontMatter(e.raw, {
    title: oneLine(edit.title) || 'Untitled', status: edit.status, tags: edit.tags, updated: edit.today,
  })
  writeTask(root, e, setBody(raw, edit.body))
}

/** Add a `### <id>.<n> — <title>` heading at the end of the task's Children section. Returns the child ID. */
export function addChild(root: string, id: string, title: string, today: string): string {
  const e = mustFind(loadRegister(root).tasks, id, 'Task')
  const childId = nextChildId(id, e.body)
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
  lines.splice(end, 0, `### ${childId} — ${oneLine(title) || 'Untitled'}`)
  writeTask(root, e, setBody(setFrontMatter(e.raw, { updated: today }), `${lines.join('\n')}\n`))
  return childId
}

/** `who` is written to claimed_by as given: `<agent>/<initials>` or a bare name. An open task becomes in progress. */
export function claimTask(root: string, id: string, who: string, now: Date, today: string): void {
  const e = mustFind(loadRegister(root).tasks, id, 'Task')
  const claimedBy = oneLine(who)
  if (!claimedBy) throw new Error('claimed_by is required to claim a task')
  const status = str(e.data.status) === 'open' ? 'in progress' : str(e.data.status)
  const claimedAt = now.toISOString().replace(/\.\d{3}Z$/, 'Z')
  writeTask(root, e, setFrontMatter(e.raw, { status, claimed_by: claimedBy, claimed_at: claimedAt, updated: today }))
}

export function releaseTask(root: string, id: string, today: string): void {
  const e = mustFind(loadRegister(root).tasks, id, 'Task')
  writeTask(root, e, setFrontMatter(e.raw, { claimed_by: null, claimed_at: null, updated: today }))
}

export interface NewMistake { taskId: string; summary: string; tags: string[]; body: string; initials: string; today: string }

/**
 * `summary` names the file (its slug). The index line carries the first sentence
 * under "Rule for next time" in `body`. The mistake's path is added to its task's
 * `mistakes` list. Returns the new ID.
 */
export function createMistake(root: string, m: NewMistake): string {
  const initials = checkIdParts(m.initials, m.today)
  const reg = loadRegister(root)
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
}

export interface MistakeEdit {
  status: string; tags: string[]; supersededBy: string; promotedTo: string; body: string; expectedHash?: string; today: string
}

export function updateMistake(root: string, id: string, edit: MistakeEdit): void {
  const e = mustFind(loadRegister(root).mistakes, id, 'Mistake')
  checkFresh(e, edit.expectedHash)
  if (!MISTAKE_STATUSES.includes(edit.status)) throw new Error(`unknown status: ${edit.status}`)
  const raw = setFrontMatter(e.raw, {
    status: edit.status, tags: edit.tags,
    superseded_by: oneLine(edit.supersededBy) || null, promoted_to: oneLine(edit.promotedTo) || null,
  })
  writeMistake(root, id, e.path, setBody(raw, edit.body), edit.today)
}

/** `phase` is optional: leave it out to keep the file's phase, pass '' to empty it. */
export interface MemoryEdit { agent: string; commit: string; phase?: string; body: string; expectedHash?: string; today: string }

export function saveMemory(root: string, taskId: string, edit: MemoryEdit): void {
  const reg = loadRegister(root)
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
}
