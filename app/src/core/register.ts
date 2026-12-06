import { type RegisterFiles, statQuiet } from './files'
import { type IndexLine, escapeRe, firstSentence, list, oneLine, parseDoc, parseIndex, sectionOf, str } from './parse'

/** The folders that have an index. `history/` is not one of them. */
export type Folder = 'tasks' | 'memory' | 'mistakes' | 'artifacts' | 'sprints' | 'learnings'
export const FOLDERS: Folder[] = ['tasks', 'memory', 'mistakes', 'artifacts', 'sprints', 'learnings']
export const HISTORY_FOLDER = 'history'
export type Kind = 'task' | 'memory' | 'mistake' | 'sprint' | 'learning'

export const TASK_STATUSES = ['open', 'in progress', 'in review', 'blocked', 'done', 'dropped']
/** The statuses that keep a parent from being done. */
export const UNFINISHED_STATUSES = ['open', 'in progress', 'in review', 'blocked']
export const SPRINT_STATUSES = ['planned', 'active', 'closed']
export const PRIORITIES = ['high', 'normal', 'low'] as const
export type Priority = (typeof PRIORITIES)[number]

export const RULE_HEADING = 'Rule for next time'
/** The section of a learning whose first sentence is its index line. */
export const TRUE_HEADING = 'What is true'

export interface Entry {
  kind: Kind
  id: string
  /** Relative to the register root, with `/` separators. */
  path: string
  /** What to show for the entry; see titleOf. */
  title: string
  raw: string
  data: Record<string, unknown>
  body: string
  mtimeMs: number
  /** Memory only: the work-loop phase, when the file has one. */
  phase?: string
  error?: string
}

export interface ArtifactFile {
  /** The folder under artifacts/ the file is in; empty for a file directly under artifacts/. */
  taskId: string
  path: string
  size: number
}

export interface Register {
  /** Where the register's files are; checks that need a file (a link to one) go through it. */
  files: RegisterFiles
  tasks: Entry[]
  memory: Entry[]
  mistakes: Entry[]
  /** Empty for a register with no sprints/ folder. */
  sprints: Entry[]
  /** Empty for a register with no learnings/ folder. */
  learnings: Entry[]
  artifacts: ArtifactFile[]
  indexes: Record<Folder, IndexLine[]>
}

export class RegisterNotFoundError extends Error {}

/** The front-matter fields an entry of each kind must have. */
export const REQUIRED: Record<Kind, string[]> = {
  task: ['id', 'title', 'status'],
  memory: ['task'],
  mistake: ['id', 'task'],
  sprint: ['id', 'name', 'status'],
  learning: ['id', 'task'],
}
const ID_FIELD: Record<Kind, string> = { task: 'id', memory: 'task', mistake: 'id', sprint: 'id', learning: 'id' }

const slugOf = (id: string, relPath: string): string => {
  const base = relPath.slice(relPath.lastIndexOf('/') + 1)
  const stem = base.endsWith('.md') && base !== '.md' ? base.slice(0, -3) : base
  return stem.startsWith(`${id}-`) ? stem.slice(id.length + 1) : ''
}

/** A mistake's rule in one sentence: the first sentence under "Rule for next time". Empty when there is none. */
export function ruleOf(e: Pick<Entry, 'body'>): string {
  return firstSentence(sectionOf(e.body, RULE_HEADING))
}

/**
 * What to show for an entry. Task: its title. Sprint: its name. Mistake: its rule in
 * one sentence. Learning: the first sentence under "What is true". Each falls back to the slug in the file name (hyphens as spaces), then to the ID.
 */
export function titleOf(e: Pick<Entry, 'kind' | 'id' | 'path' | 'data' | 'body'>): string {
  const title = e.kind === 'mistake' ? ruleOf(e)
    : e.kind === 'learning' ? firstSentence(sectionOf(e.body, TRUE_HEADING))
    : oneLine(str(e.kind === 'sprint' ? e.data.name : e.data.title))
  return title || slugOf(e.id, e.path).replaceAll('-', ' ') || e.id
}

async function loadEntries(files: RegisterFiles, folder: Folder, kind: Kind): Promise<Entry[]> {
  if (!(await statQuiet(files, folder))?.isDir) return []
  const out: Entry[] = []
  for (const file of await files.list(folder)) {
    const name = file.name
    if (!name.endsWith('.md') || name.startsWith('.') || file.isDir) continue
    const rel = `${folder}/${name}`
    const raw = await files.readText(rel)
    const parsed = parseDoc(raw)
    let error = parsed.error
    if (!error) {
      const missing = REQUIRED[kind].filter((k) => !str(parsed.data[k]))
      if (missing.length) error = `missing required field: ${missing.join(', ')}`
    }
    const entry: Entry = {
      kind,
      id: str(parsed.data[ID_FIELD[kind]]) || name.replace(/\.md$/, ''),
      path: rel,
      title: '',
      raw,
      data: parsed.data,
      body: parsed.body,
      mtimeMs: file.mtimeMs,
      error,
    }
    entry.title = titleOf(entry)
    if (kind === 'memory' && str(parsed.data.phase)) entry.phase = str(parsed.data.phase)
    out.push(entry)
  }
  return out
}

async function loadArtifacts(files: RegisterFiles): Promise<ArtifactFile[]> {
  const out: ArtifactFile[] = []
  const walk = async (rel: string) => {
    for (const child of await files.list(rel)) {
      const childRel = `${rel}/${child.name}`
      if (childRel === 'artifacts/index' || child.name.startsWith('.')) continue
      if (child.isDir) await walk(childRel)
      else {
        const parts = childRel.split('/')
        out.push({ taskId: parts.length > 2 ? parts[1] : '', path: childRel, size: child.size })
      }
    }
  }
  if ((await statQuiet(files, 'artifacts'))?.isDir) await walk('artifacts')
  return out
}

async function loadIndex(files: RegisterFiles, folder: Folder): Promise<IndexLine[]> {
  const rel = `${folder}/index`
  const st = await statQuiet(files, rel)
  if (!st || st.isDir) return []
  return parseIndex(await files.readText(rel))
}

export async function loadRegister(files: RegisterFiles): Promise<Register> {
  if (!(await files.stat(''))?.isDir) throw new RegisterNotFoundError(`No .register/ folder at ${files.label}`)
  return {
    files,
    tasks: await loadEntries(files, 'tasks', 'task'),
    memory: await loadEntries(files, 'memory', 'memory'),
    mistakes: await loadEntries(files, 'mistakes', 'mistake'),
    sprints: await loadEntries(files, 'sprints', 'sprint'),
    learnings: await loadEntries(files, 'learnings', 'learning'),
    artifacts: await loadArtifacts(files),
    indexes: {
      tasks: await loadIndex(files, 'tasks'),
      memory: await loadIndex(files, 'memory'),
      mistakes: await loadIndex(files, 'mistakes'),
      artifacts: await loadIndex(files, 'artifacts'),
      sprints: await loadIndex(files, 'sprints'),
      learnings: await loadIndex(files, 'learnings'),
    },
  }
}

// Learnings ---------------------------------------------------------------------------------------------------
// A learning has no status of its own. It is superseded when another learning names it in `supersedes`,
// and that is the only place it is recorded: the old file is never edited to say so.

/** The IDs that some learning supersedes. A learning that does not parse supersedes nothing. */
export function supersededIds(reg: Pick<Register, 'learnings'>): Set<string> {
  return new Set(reg.learnings.filter((l) => !l.error).flatMap((l) => list(l.data.supersedes)))
}

export function learningStatus(reg: Pick<Register, 'learnings'>, e: Pick<Entry, 'id'>): 'active' | 'superseded' {
  return supersededIds(reg).has(e.id) ? 'superseded' : 'active'
}

/** A learning's topic: its first tag, as one clean line. Empty when it has none, or the tag is not a plain value. */
export function topicOf(e: Pick<Entry, 'data'>): string {
  const tags = e.data.tags
  const first = Array.isArray(tags) ? tags[0] : tags
  return typeof first === 'string' || typeof first === 'number' ? oneLine(String(first)) : ''
}

/**
 * The topics of a register: the topic of each learning that parses, once each, sorted. They are in
 * the form the contents page holds them, so the page can be compared with this list.
 */
export function topicsOf(reg: Pick<Register, 'learnings'>): string[] {
  return [...new Set(reg.learnings.filter((l) => !l.error).map(topicOf).filter(Boolean))].sort()
}

type Fields = Pick<Entry, 'data'>

export const statusOf = (e: Fields): string => str(e.data.status)
/** The ID of a subtask's parent. Empty for a task that is not a subtask. */
export const parentOf = (t: Fields): string => str(t.data.parent)
/** The ID of the sprint a task is in. Empty for the backlog. */
export const sprintOf = (t: Fields): string => str(t.data.sprint)

/** The sprint a task is shown in: its own, or its parent's for a subtask with none. Worked out, never written. */
export function effectiveSprint(reg: Register, t: Fields): string {
  const own = sprintOf(t)
  if (own) return own
  const parent = parentTaskOf(reg, t)
  return parent ? sprintOf(parent) : ''
}

/** A task's priority. A task with none, or with a value that is not a priority, is normal. */
export function priorityOf(t: Fields): Priority {
  const p = str(t.data.priority) as Priority
  return PRIORITIES.includes(p) ? p : 'normal'
}

/** One child of a task. `task` is its file when it has one; an inline child has none, and no status of its own. */
export interface ChildRef { id: string; title: string; task?: Entry }

/** The `### <parent id>.<n> — <title>` headings under a task's Children section, in order. */
export function childHeadings(parentId: string, body: string): { id: string; title: string }[] {
  const re = new RegExp(`^###\\s+(${escapeRe(parentId)}\\.\\d+)(?:\\s+[—–-]+)?(?:\\s+(.*?))?\\s*$`)
  const out: { id: string; title: string }[] = []
  for (const line of sectionOf(body, 'Children').split(/\r?\n/)) {
    const m = re.exec(line)
    if (m && !out.some((c) => c.id === m[1])) out.push({ id: m[1], title: oneLine(m[2] ?? '') })
  }
  return out
}

/**
 * The body without its Children section, for a page that shows the children as cards
 * of their own. The section is left in when it holds anything besides the child
 * headings and blank lines, so that text written there is not hidden.
 */
export function withoutChildrenList(body: string): string {
  const lines = body.split(/\r?\n/)
  const heading = /^(#{1,6})\s+(.*?)\s*$/
  const start = lines.findIndex((l) => heading.exec(l)?.[2].toLowerCase() === 'children')
  if (start < 0) return body
  const level = heading.exec(lines[start])![1].length
  let end = start + 1
  while (end < lines.length && !((heading.exec(lines[end])?.[1].length ?? 99) <= level)) end++
  const prose = lines.slice(start + 1, end).some((l) => l.trim() !== '' && !/^#{3,6}\s/.test(l))
  if (prose) return body
  return [...lines.slice(0, start), ...lines.slice(end)].join('\n')
}

/** The tasks whose `parent` names this task: its children that have a file. */
export function fileChildrenOf(reg: Register, t: Pick<Entry, 'id'>): Entry[] {
  return reg.tasks.filter((c) => parentOf(c) === t.id && c.id !== t.id)
}

/**
 * A task's children: those listed under its Children section, in that order, then
 * any file child the section does not list. A child with a file takes its title
 * from the file.
 */
export function childrenOf(reg: Register, t: Pick<Entry, 'id' | 'body'>): ChildRef[] {
  const files = fileChildrenOf(reg, t)
  const out: ChildRef[] = childHeadings(t.id, t.body).map((h) => {
    const task = files.find((f) => f.id === h.id)
    return task ? { id: h.id, title: task.title, task } : h
  })
  for (const task of files) {
    if (!out.some((c) => c.id === task.id)) out.push({ id: task.id, title: task.title, task })
  }
  return out
}

export function parentTaskOf(reg: Register, t: Fields): Entry | undefined {
  const id = parentOf(t)
  return id ? reg.tasks.find((p) => p.id === id) : undefined
}

/** The memory file a task's notes are in: its own, or its parent's when it is a subtask with none. */
export function memoryOf(reg: Register, t: Pick<Entry, 'id' | 'data'>): Entry | undefined {
  const own = reg.memory.find((m) => m.id === t.id)
  if (own) return own
  const parent = parentOf(t)
  return parent ? reg.memory.find((m) => m.id === parent) : undefined
}

/**
 * True for an unfinished subtask whose parent is blocked. This is worked out from
 * the parent each time and never written: the subtask keeps its own status in its
 * file. A done or dropped subtask is not affected.
 */
export function blockedByParent(reg: Register, t: Fields): boolean {
  const parent = parentTaskOf(reg, t)
  return Boolean(parent) && statusOf(parent!) === 'blocked' && UNFINISHED_STATUSES.includes(statusOf(t))
}

/** A task's status as a board shows it: `blocked` while it is blocked through its parent, otherwise its own. */
export function effectiveStatus(reg: Register, t: Fields): string {
  return blockedByParent(reg, t) ? 'blocked' : statusOf(t)
}

/** How many of a task's file children are blocked, in their own right or through this task. */
export function blockedChildCount(reg: Register, t: Pick<Entry, 'id'>): number {
  return fileChildrenOf(reg, t).filter((c) => effectiveStatus(reg, c) === 'blocked').length
}
