import fs from 'node:fs'
import path from 'node:path'
import { type IndexLine, escapeRe, firstSentence, oneLine, parseDoc, parseIndex, sectionOf, str } from './parse'
import { PathEscapeError, resolveInside } from './paths'

/** The folders that have an index. `history/` is not one of them. */
export type Folder = 'tasks' | 'memory' | 'mistakes' | 'artifacts' | 'sprints'
export const FOLDERS: Folder[] = ['tasks', 'memory', 'mistakes', 'artifacts', 'sprints']
export const HISTORY_FOLDER = 'history'
export type Kind = 'task' | 'memory' | 'mistake' | 'sprint'

export const TASK_STATUSES = ['open', 'in progress', 'in review', 'blocked', 'done', 'dropped']
/** The statuses that keep a parent from being done. */
export const UNFINISHED_STATUSES = ['open', 'in progress', 'in review', 'blocked']
export const SPRINT_STATUSES = ['planned', 'active', 'closed']
export const PRIORITIES = ['high', 'normal', 'low'] as const
export type Priority = (typeof PRIORITIES)[number]

export const RULE_HEADING = 'Rule for next time'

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
  root: string
  tasks: Entry[]
  memory: Entry[]
  mistakes: Entry[]
  /** Empty for a register with no sprints/ folder. */
  sprints: Entry[]
  artifacts: ArtifactFile[]
  indexes: Record<Folder, IndexLine[]>
}

export class RegisterNotFoundError extends Error {}

const REQUIRED: Record<Kind, string[]> = {
  task: ['id', 'title', 'status'],
  memory: ['task'],
  mistake: ['id', 'task'],
  sprint: ['id', 'name', 'status'],
}
const ID_FIELD: Record<Kind, string> = { task: 'id', memory: 'task', mistake: 'id', sprint: 'id' }

// The absolute path and stat of a file or folder inside the register, or undefined
// when it is missing, unreadable, a broken link or a link out of the register.
function statInside(root: string, rel: string): { abs: string; stat: fs.Stats } | undefined {
  try {
    const abs = resolveInside(root, rel)
    return { abs, stat: fs.statSync(abs) }
  } catch (e) {
    if (e instanceof PathEscapeError || typeof (e as NodeJS.ErrnoException).code === 'string') return undefined
    throw e
  }
}

const slugOf = (id: string, relPath: string): string => {
  const stem = path.basename(relPath, '.md')
  return stem.startsWith(`${id}-`) ? stem.slice(id.length + 1) : ''
}

/** A mistake's rule in one sentence: the first sentence under "Rule for next time". Empty when there is none. */
export function ruleOf(e: Pick<Entry, 'body'>): string {
  return firstSentence(sectionOf(e.body, RULE_HEADING))
}

/**
 * What to show for an entry. Task: its title. Sprint: its name. Mistake: its rule in
 * one sentence. Each falls back to the slug in the file name (hyphens as spaces), then to the ID.
 */
export function titleOf(e: Pick<Entry, 'kind' | 'id' | 'path' | 'data' | 'body'>): string {
  const title = e.kind === 'mistake' ? ruleOf(e) : oneLine(str(e.kind === 'sprint' ? e.data.name : e.data.title))
  return title || slugOf(e.id, e.path).replaceAll('-', ' ') || e.id
}

function loadEntries(root: string, folder: Folder, kind: Kind): Entry[] {
  const dir = statInside(root, folder)
  if (!dir?.stat.isDirectory()) return []
  const out: Entry[] = []
  for (const name of fs.readdirSync(dir.abs).sort()) {
    if (!name.endsWith('.md') || name.startsWith('.')) continue
    const rel = `${folder}/${name}`
    const file = statInside(root, rel)
    if (!file?.stat.isFile()) continue
    const raw = fs.readFileSync(file.abs, 'utf8')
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
      mtimeMs: file.stat.mtimeMs,
      error,
    }
    entry.title = titleOf(entry)
    if (kind === 'memory' && str(parsed.data.phase)) entry.phase = str(parsed.data.phase)
    out.push(entry)
  }
  return out
}

function loadArtifacts(root: string): ArtifactFile[] {
  const out: ArtifactFile[] = []
  const walk = (rel: string) => {
    const dir = statInside(root, rel)
    if (!dir?.stat.isDirectory()) return
    for (const name of fs.readdirSync(dir.abs).sort()) {
      const childRel = `${rel}/${name}`
      if (childRel === 'artifacts/index' || name.startsWith('.')) continue
      const child = statInside(root, childRel)
      if (!child) continue
      if (child.stat.isDirectory()) {
        // A linked folder could point back up the tree; do not walk it.
        if (!fs.lstatSync(child.abs).isSymbolicLink()) walk(childRel)
      } else if (child.stat.isFile()) {
        const parts = childRel.split('/')
        out.push({ taskId: parts.length > 2 ? parts[1] : '', path: childRel, size: child.stat.size })
      }
    }
  }
  walk('artifacts')
  return out
}

function loadIndex(root: string, folder: Folder): IndexLine[] {
  const file = statInside(root, `${folder}/index`)
  return file?.stat.isFile() ? parseIndex(fs.readFileSync(file.abs, 'utf8')) : []
}

export function loadRegister(root: string): Register {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new RegisterNotFoundError(`No .register/ folder at ${root}`)
  }
  return {
    root,
    tasks: loadEntries(root, 'tasks', 'task'),
    memory: loadEntries(root, 'memory', 'memory'),
    mistakes: loadEntries(root, 'mistakes', 'mistake'),
    sprints: loadEntries(root, 'sprints', 'sprint'),
    artifacts: loadArtifacts(root),
    indexes: {
      tasks: loadIndex(root, 'tasks'),
      memory: loadIndex(root, 'memory'),
      mistakes: loadIndex(root, 'mistakes'),
      artifacts: loadIndex(root, 'artifacts'),
      sprints: loadIndex(root, 'sprints'),
    },
  }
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
