import fs from 'node:fs'
import path from 'node:path'
import { type IndexLine, firstSentence, oneLine, parseDoc, parseIndex, sectionOf, str } from './parse'
import { PathEscapeError, resolveInside } from './paths'

export type Folder = 'tasks' | 'memory' | 'mistakes' | 'artifacts'
export const FOLDERS: Folder[] = ['tasks', 'memory', 'mistakes', 'artifacts']
export type Kind = 'task' | 'memory' | 'mistake'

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
  artifacts: ArtifactFile[]
  indexes: Record<Folder, IndexLine[]>
}

export class RegisterNotFoundError extends Error {}

const REQUIRED: Record<Kind, string[]> = {
  task: ['id', 'title', 'status'],
  memory: ['task'],
  mistake: ['id', 'task'],
}
const ID_FIELD: Record<Kind, string> = { task: 'id', memory: 'task', mistake: 'id' }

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
 * What to show for an entry. Task: its title. Mistake: its rule in one sentence.
 * Either falls back to the slug in the file name (hyphens as spaces), then to the ID.
 */
export function titleOf(e: Pick<Entry, 'kind' | 'id' | 'path' | 'data' | 'body'>): string {
  const title = e.kind === 'mistake' ? ruleOf(e) : oneLine(str(e.data.title))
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
    artifacts: loadArtifacts(root),
    indexes: {
      tasks: loadIndex(root, 'tasks'),
      memory: loadIndex(root, 'memory'),
      mistakes: loadIndex(root, 'mistakes'),
      artifacts: loadIndex(root, 'artifacts'),
    },
  }
}
