// Every write to a project's files on the server passes through `authorizeWrite`, inside the unit of work that
// makes the write (see project-files.ts), so the check and the write cannot be separated. It is given who is
// writing (the person, and the agent they name), the path, and the whole text a file will have.
//
// The rule for the JSON API, in words:
// - A card's task file and memory file may be changed only by the holder of its lock (exact `<agent>/<code>`).
//   A holder of a subtask that has no memory file of its own may write its parent's memory file.
// - `claimed_by` and `claimed_at` change only through the card operations (take, release, refresh).
// - Any member may create a task file, if the ID is free and well formed for them, the file parses, and it is
//   open and unheld. Any member may add or change a mistake, a sprint or an artifact.
// - A learning is added, changed and deleted only by the person whose code is in its ID. Anyone else
//   writes a new learning that supersedes it.
// - Index files, the contents page and everything under history/ are made by the server and cannot be written.
// - A task, memory, mistake, sprint or learning file whose front matter does not parse, or lacks a required field, is refused.
// The board keeps its own rule (confirm before changing a card someone else holds); `via: 'board'` allows the write.
import { CardRefusal, checkEntryText, classifyPath, learningNameParts, taskNameParts } from '../core/cards'
import { type RegisterFiles, readTextIfExists } from '../core/files'
import { parseDoc, str } from '../core/parse'
import { type Entry, UNFINISHED_STATUSES, fileChildrenOf, loadRegister, memoryOf, parentOf, statusOf } from '../core/register'

export interface Writer {
  /** The person's ID in the database. */
  personId: string
  /** The person's short code. */
  code: string
  /** The agent the person's token is being used by (`claude-code`), or `board` for the person at the web page. */
  agent: string
  /** What is recorded as the author: `<agent>/<code>` for the API, `<name>/<code>` on the board. */
  by: string
}

export interface WriteRequest {
  /** The project's files. Read through them: inside the unit of work they see the unit's own earlier writes. */
  files: RegisterFiles
  writer: Writer
  project: string
  /** The path, as `normalizePath` returns it. */
  path: string
  /** `put` writes or replaces a file (or adds to it); `delete` removes a file or a folder. */
  op: 'put' | 'delete'
  /** Where the request came from. */
  via: 'api' | 'board'
  /** For a put: everything the file will contain afterwards. */
  content?: Uint8Array
}

export type WriteDecision = { allowed: true } | { allowed: false; code: string; message: string; status?: number; extra?: Record<string, unknown> }

/** A write that `authorizeWrite` refused. `code` is stable; `message` says why in plain words. */
export class WriteRefusedError extends CardRefusal {
  constructor(code: string, message: string, status = 403, extra: Record<string, unknown> = {}) {
    super(code, status, message, extra)
  }
}

const refuse = (code: string, message: string, status = 403, extra: Record<string, unknown> = {}): WriteDecision => ({ allowed: false, code, message, status, extra })
const ALLOWED: WriteDecision = { allowed: true }
const text = (b: Uint8Array | undefined): string => Buffer.from(b ?? new Uint8Array(0)).toString('utf8')

/** The one place that says whether a write may happen. */
export async function authorizeWrite(req: WriteRequest): Promise<WriteDecision> {
  if (req.via === 'board') return ALLOWED
  return apiRules(req)
}

export async function requireWrite(request: WriteRequest): Promise<void> {
  const d = await authorizeWrite(request)
  if (!d.allowed) throw new WriteRefusedError(d.code, d.message, d.status, d.extra)
}

async function apiRules(req: WriteRequest): Promise<WriteDecision> {
  const k = classifyPath(req.path)
  switch (k.kind) {
    case 'index':
    case 'history':
      return refuse('generated_file', `${req.path} is kept by the server and cannot be written. Change the cards and the server updates it.`)
    case 'other':
      return refuse('not_a_register_path', `${req.path} is not a file the register keeps. Use tasks/, memory/, mistakes/, artifacts/, sprints/ or learnings/.`)
    case 'artifact':
      return ALLOWED
    case 'task':
      return taskRules(req, k.name!)
    case 'memory':
      return memoryRules(req, k.name!)
    case 'mistake':
      return mistakeRules(req)
    case 'sprint':
      return sprintRules(req)
    case 'learning':
      return learningRules(req, k.name!)
  }
}

const malformed = (path: string, reason: string): WriteDecision => refuse('malformed', `${path} was not written: ${reason}`, 422)

async function taskRules(req: WriteRequest, name: string): Promise<WriteDecision> {
  if (req.op === 'delete') return refuse('cannot_delete_card', `${req.path} is a card and cannot be deleted. Set its status to dropped instead.`)
  const existing = await readTextIfExists(req.files, req.path)
  // Who may write comes before what is written: a file that is not yours is refused whatever it contains.
  const old = existing === undefined ? undefined : parseDoc(existing)
  if (old) {
    const holder = str(old.data.claimed_by)
    if (holder !== req.writer.by) return notHolder(str(old.data.id) || name, holder)
  }
  const next = checkEntryText('task', text(req.content))
  if (!next.ok) return malformed(req.path, next.reason)
  const id = str(next.data.id)
  if (!old) return createRules(req, name, id, next.data)

  const oldId = str(old.data.id)
  if (id !== oldId) return malformed(req.path, `the card's id cannot change (it is ${oldId || 'missing'}, the file says ${id})`)
  if (str(next.data.claimed_by) !== str(old.data.claimed_by) || str(next.data.claimed_at) !== str(old.data.claimed_at)) {
    return refuse('use_card_operations', `claimed_by and claimed_at cannot be changed by writing the file. Use POST /cards/${id}/take, /release or /refresh.`)
  }
  if (str(next.data.status) === 'done' && str(old.data.status) !== 'done') {
    const reg = await loadRegister(req.files)
    const me = reg.tasks.find((t) => t.id === id)
    const open = me ? fileChildrenOf(reg, me).filter((c) => UNFINISHED_STATUSES.includes(statusOf(c))) : []
    if (open.length) return refuse('unfinished_children', `${id} cannot be done while a subtask is unfinished: ${open.map((c) => `${c.id} is ${statusOf(c)}`).join(', ')}`, 409)
  }
  return ALLOWED
}

function notHolder(id: string, holder: string): WriteDecision {
  return refuse(
    'not_holder',
    holder
      ? `${id} is held by ${holder}. Only the holder may change its files.`
      : `${id} is not held by anyone. Take it first with POST /cards/${id}/take, then write.`,
    403, { task: id, holder: holder || null },
  )
}

async function createRules(req: WriteRequest, name: string, id: string, data: Record<string, unknown>): Promise<WriteDecision> {
  const parts = taskNameParts(name)
  if (!parts) return refuse('bad_card_id', `${req.path}: the file name must start with a card ID, T-<YYYYMMDD>-${req.writer.code}-<n>, for example tasks/T-20261008-${req.writer.code}-1-fix-login.md.`, 422)
  if (parts.id !== id) return malformed(req.path, `the file name starts with ${parts.id} but the file says id: ${id || 'nothing'}`)
  if (!parts.parent && parts.code !== req.writer.code) {
    return refuse('bad_card_id', `${id} carries the code ${parts.code}. A card you create has your code, ${req.writer.code}.`, 422)
  }
  if (str(data.claimed_by) || str(data.claimed_at)) {
    return refuse('use_card_operations', `A new card is created unheld. Create it, then take it with POST /cards/${id}/take.`)
  }
  if (str(data.status) !== 'open') return malformed(req.path, 'a new card starts with status: open. Take it to start it, then change its status.')
  const reg = await loadRegister(req.files)
  if (reg.tasks.some((t) => t.id === id) || reg.indexes.tasks.some((l) => l.id === id)) return refuse('id_taken', `${id} is already used by another card.`, 409)
  if (parts.parent) {
    const parent = reg.tasks.find((t) => t.id === parts.parent)
    if (!parent || parent.error) return refuse('card_not_found', `${id} is a subtask of ${parts.parent}, which does not exist.`, 404)
    if (parentOf(parent)) return refuse('bad_card_id', `${parts.parent} is itself a subtask and cannot have subtasks.`, 422)
    if (str(data.parent) !== parts.parent) return malformed(req.path, `a subtask of ${parts.parent} needs parent: ${parts.parent}`)
  } else if (str(data.parent)) {
    return malformed(req.path, `${id} is not a subtask ID, so it cannot have a parent`)
  }
  return ALLOWED
}

async function memoryRules(req: WriteRequest, id: string): Promise<WriteDecision> {
  if (req.op === 'put') {
    const m = checkEntryText('memory', text(req.content))
    if (!m.ok) return malformed(req.path, m.reason)
    if (str(m.data.task) !== id) return malformed(req.path, `the file name is for ${id} but the file says task: ${str(m.data.task)}`)
  }
  const reg = await loadRegister(req.files)
  const task: Entry | undefined = reg.tasks.find((t) => t.id === id)
  if (!task) return refuse('card_not_found', `There is no card ${id} for this memory file.`, 404)
  const holder = str(task.data.claimed_by)
  if (holder === req.writer.by) return ALLOWED
  // A subtask with no memory file of its own keeps its notes in its parent's memory file.
  const viaChild = fileChildrenOf(reg, task).some((c) => str(c.data.claimed_by) === req.writer.by && memoryOf(reg, c)?.path === req.path)
  if (viaChild) return ALLOWED
  return notHolder(id, holder)
}

const plain = (v: unknown): boolean => typeof v === 'string' || typeof v === 'number'
/** Nothing, one plain value, or a list of plain values. */
const plainList = (v: unknown): boolean => v === undefined || v === null || plain(v) || (Array.isArray(v) && v.every(plain))

/**
 * A learning belongs to the person whose code is in its ID, and only that person adds, changes or
 * deletes it. Anyone else who finds it wrong writes a new learning that supersedes it. Who may write
 * is decided from the file name, before the content is looked at, so a delete is judged the same way.
 */
async function learningRules(req: WriteRequest, name: string): Promise<WriteDecision> {
  const parts = learningNameParts(name)
  if (!parts) {
    return refuse('bad_learning_id', `${req.path}: the file name must start with a learning ID, L-<YYYYMMDD>-${req.writer.code}-<n>, for example L-20261206-${req.writer.code}-1-what-is-true.md.`, 422)
  }
  if (parts.code !== req.writer.code) {
    return refuse('not_author', `${parts.id} belongs to ${parts.code}. Only its author changes or deletes a learning. If it is wrong or out of date, write a new learning of your own with supersedes: [${parts.id}].`)
  }
  if (req.op === 'delete') return ALLOWED
  const l = checkEntryText('learning', text(req.content))
  if (!l.ok) return malformed(req.path, l.reason)
  const id = str(l.data.id)
  if (id !== parts.id) return malformed(req.path, `the file name starts with ${parts.id} but the file says id: ${id}`)
  // These go into index lines and the contents page as words, so each is one plain value or a list of them.
  for (const field of ['tags', 'supersedes', 'related']) {
    if (!plainList(l.data[field])) return malformed(req.path, `${field} must be a list of plain values, for example ${field}: [a, b]`)
  }
  const reg = await loadRegister(req.files)
  const task = str(l.data.task)
  if (!reg.tasks.some((t) => t.id === task)) return refuse('card_not_found', `${req.path}: the learning's task ${task} does not exist.`, 404)
  if (reg.learnings.some((e) => e.id === id && e.path !== req.path)) return refuse('id_taken', `${id} is already used by another learning.`, 409)
  return ALLOWED
}

async function mistakeRules(req: WriteRequest): Promise<WriteDecision> {
  if (req.op === 'delete') return ALLOWED
  const m = checkEntryText('mistake', text(req.content))
  if (!m.ok) return malformed(req.path, m.reason)
  const reg = await loadRegister(req.files)
  const task = str(m.data.task)
  if (!reg.tasks.some((t) => t.id === task)) return refuse('card_not_found', `${req.path}: the mistake's task ${task} does not exist.`, 404)
  const id = str(m.data.id)
  if (reg.mistakes.some((e) => e.id === id && e.path !== req.path)) return refuse('id_taken', `${id} is already used by another mistake.`, 409)
  return ALLOWED
}

async function sprintRules(req: WriteRequest): Promise<WriteDecision> {
  if (req.op === 'delete') return ALLOWED
  const s = checkEntryText('sprint', text(req.content))
  if (!s.ok) return malformed(req.path, s.reason)
  const reg = await loadRegister(req.files)
  const id = str(s.data.id)
  if (reg.sprints.some((e) => e.id === id && e.path !== req.path)) return refuse('id_taken', `${id} is already used by another sprint.`, 409)
  const other = reg.sprints.find((e) => e.path !== req.path && !e.error && statusOf(e) === 'active')
  if (str(s.data.status) === 'active' && other) return refuse('active_sprint', `${other.id} is already active. Close it before starting ${id}.`, 409)
  return ALLOWED
}
