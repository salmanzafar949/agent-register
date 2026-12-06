// What a card is, for a server that decides who may take it and who may write it: which card a path belongs to,
// whether a card can be taken, which card is next, which rules apply to it, and whether a file's text is fit to be
// stored. All of it is plain functions over a loaded register, with no storage and no clock of its own.
import { compareCards } from './board'
import { type RegisterFiles, readTextIfExists } from './files'
import { CLAIM_TTL_MS, claimState, lastActivity } from './health'
import { type IndexLine, list, oneLine, parseDoc, parseIndex, str } from './parse'
import {
  type Entry, FOLDERS, type Folder, type Kind, REQUIRED, type Register, SPRINT_STATUSES, TASK_STATUSES, blockedByParent, effectiveSprint,
  learningStatus, loadRegister, memoryOf, parentOf, ruleOf, statusOf, titleOf, topicsOf,
} from './register'
import { INDEX_HEADER, MISTAKE_STATUSES, contentsText, upsertIndexLine } from './write'

/** A refusal with a stable `code`, an HTTP-like `status`, and what to tell the caller (`extra`). */
export class CardRefusal extends Error {
  constructor(readonly code: string, readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message)
  }
}

export type PathKind = 'task' | 'memory' | 'mistake' | 'sprint' | 'learning' | 'artifact' | 'index' | 'history' | 'other'

/**
 * What a register path is. `tasks/<name>.md`, `memory/<name>.md`, `mistakes/<name>.md` and `sprints/<name>.md` are
 * entries; anything under `artifacts/` (except its index) is an artifact; `<folder>/index` is an index;
 * `history/...` is history; every other path is `other`, which is not part of a register.
 */
export function classifyPath(path: string): { kind: PathKind; folder?: Folder; name?: string } {
  // The contents page: the one index that is in no folder.
  if (path === 'index') return { kind: 'index' }
  const parts = path.split('/')
  if (parts[0] === 'history') return { kind: 'history' }
  const folder = FOLDERS.find((f) => f === parts[0])
  if (!folder) return { kind: 'other' }
  if (parts.length === 2 && parts[1] === 'index') return { kind: 'index', folder }
  if (parts.some((p) => p === '' || p.startsWith('.'))) return { kind: 'other' }
  if (folder === 'artifacts') return parts.length >= 2 ? { kind: 'artifact', folder } : { kind: 'other' }
  if (parts.length !== 2 || !parts[1].endsWith('.md') || parts[1].length <= 3) return { kind: 'other' }
  const kind: Record<string, PathKind> = { tasks: 'task', memory: 'memory', mistakes: 'mistake', sprints: 'sprint', learnings: 'learning' }
  return { kind: kind[folder]!, folder, name: parts[1].slice(0, -3) }
}

// T-<YYYYMMDD>-<code>-<n>, or <that>.<m> for a subtask, then an optional -<slug>.
const TASK_NAME = /^(T-\d{8}-([a-z0-9]{1,8})-(\d+)(?:\.(\d+))?)(?:-.+)?$/

/** The ID a new task file's name starts with, split into its parts. Undefined when the name is not a task ID. */
export function taskNameParts(name: string): { id: string; code: string; parent?: string } | undefined {
  const m = TASK_NAME.exec(name)
  if (!m) return undefined
  const id = m[1]!
  return { id, code: m[2]!, ...(m[4] !== undefined ? { parent: id.slice(0, id.lastIndexOf('.')) } : {}) }
}

export interface Checked { ok: true; data: Record<string, unknown>; body: string }
export interface Unchecked { ok: false; reason: string }

/** Whether a file's text parses as an entry of this kind: front matter that is valid YAML, the required fields, a known status. */
export function checkEntryText(kind: Kind, raw: string): Checked | Unchecked {
  const parsed = parseDoc(raw)
  if (parsed.error) return { ok: false, reason: parsed.error }
  const missing = REQUIRED[kind].filter((k) => !str(parsed.data[k]))
  if (missing.length) return { ok: false, reason: `missing required field: ${missing.join(', ')}` }
  const status = str(parsed.data.status)
  if (kind === 'task' && !TASK_STATUSES.includes(status)) return { ok: false, reason: `unknown status: ${status}. Use one of ${TASK_STATUSES.join(', ')}` }
  if (kind === 'mistake' && status && !MISTAKE_STATUSES.includes(status)) return { ok: false, reason: `unknown status: ${status}. Use one of ${MISTAKE_STATUSES.join(', ')}` }
  if (kind === 'sprint' && !SPRINT_STATUSES.includes(status)) return { ok: false, reason: `unknown status: ${status}. Use one of ${SPRINT_STATUSES.join(', ')}` }
  return { ok: true, data: parsed.data, body: parsed.body }
}

const FINISHED = ['done', 'dropped']

/** The card to work with: a task whose file parses. */
export function cardOf(reg: Register, id: string): Entry | undefined {
  return reg.tasks.find((t) => t.id === id && !t.error)
}

export interface Lock { holder: string; since: string; expiresAt: string }

/** Who holds a card and since when, with the moment the lock runs out (4 hours after the latest activity). Undefined when unheld. */
export function lockOf(reg: Register, t: Entry): Lock | undefined {
  const holder = str(t.data.claimed_by)
  if (!holder) return undefined
  return { holder, since: str(t.data.claimed_at), expiresAt: new Date(lastActivity(t, memoryOf(reg, t)) + CLAIM_TTL_MS).toISOString().replace(/\.\d{3}Z$/, 'Z') }
}

/**
 * Whether `who` may take a card now. Throws CardRefusal when not: `card_not_found` (404), `finished` (409) for a done or
 * dropped card, `blocked_by_parent` (409), `held` (409, with `held_by`, `since` and `expires_at`). A card that `who`
 * holds already is takeable (it refreshes the lock), and so is one whose lock has expired.
 */
export function checkTake(reg: Register, id: string, who: string, now: Date): Entry {
  const t = reg.tasks.find((e) => e.id === id)
  if (!t) throw new CardRefusal('card_not_found', 404, `There is no card ${id}.`)
  if (t.error) throw new CardRefusal('malformed', 422, `${t.path} is malformed: ${t.error}`)
  if (FINISHED.includes(statusOf(t))) throw new CardRefusal('finished', 409, `${id} is ${statusOf(t)}, so it cannot be taken.`)
  if (blockedByParent(reg, t)) throw new CardRefusal('blocked_by_parent', 409, `${id} is blocked because its parent ${parentOf(t)} is blocked.`, { parent: parentOf(t) })
  const lock = lockOf(reg, t)
  if (lock && lock.holder !== who && claimState(t, memoryOf(reg, t), now) === 'live') {
    throw new CardRefusal('held', 409, `${id} is held by ${lock.holder}${lock.since ? ` since ${lock.since}` : ''}.`, {
      held_by: lock.holder, since: lock.since, expires_at: lock.expiresAt,
    })
  }
  return t
}

export interface NextOptions {
  who: string
  now: Date
  /** Only cards carrying at least one of these tags. */
  tags?: string[]
  /** A sprint ID, or `backlog`. Without one: the active sprint, then the backlog. */
  sprint?: string
  /** False leaves out subtasks. Default true. */
  includeSubtasks?: boolean
  /** Only subtasks of this card. */
  parent?: string
}

/** A card that is free: open or in progress, not blocked through its parent, with no lock or an expired one. */
function isFree(reg: Register, t: Entry, now: Date): boolean {
  if (t.error || !['open', 'in progress'].includes(statusOf(t))) return false
  if (blockedByParent(reg, t)) return false
  return claimState(t, memoryOf(reg, t), now) !== 'live'
}

/**
 * The best free card, or undefined. Cards in the active sprint come first, then the backlog; each group is in the
 * board's order (priority, then most recently updated). A card in a sprint that is not active is only offered when
 * that sprint is asked for. The caller's own live locks are not offered again.
 */
export function pickNext(reg: Register, o: NextOptions): Entry | undefined {
  const wantTags = (o.tags ?? []).map((t) => t.toLowerCase())
  const active = reg.sprints.find((s) => !s.error && statusOf(s) === 'active')?.id
  const groups: string[] = o.sprint ? [o.sprint === 'backlog' ? '' : o.sprint] : active ? [active, ''] : ['']
  const free = reg.tasks.filter((t) => {
    if (!isFree(reg, t, o.now)) return false
    if (o.includeSubtasks === false && parentOf(t)) return false
    if (o.parent && parentOf(t) !== o.parent) return false
    if (wantTags.length && !list(t.data.tags).some((tag) => wantTags.includes(tag.toLowerCase()))) return false
    return true
  })
  for (const sprint of groups) {
    const best = free.filter((t) => effectiveSprint(reg, t) === sprint).sort(compareCards)[0]
    if (best) return best
  }
  return undefined
}

export interface Rule { id: string; rule: string; tags: string[]; path: string }

/** The active mistake rules whose tags share at least one tag with the card. A superseded or promoted mistake is not one. */
export function rulesFor(reg: Register, t: Entry): Rule[] {
  const tags = list(t.data.tags).map((x) => x.toLowerCase())
  if (tags.length === 0) return []
  return reg.mistakes
    .filter((m) => !m.error && str(m.data.status) === 'active' && list(m.data.tags).some((x) => tags.includes(x.toLowerCase())))
    .map((m) => ({ id: m.id, rule: ruleOf(m), tags: list(m.data.tags), path: m.path }))
    .sort((a, b) => a.id.localeCompare(b.id))
}

// L-<YYYYMMDD>-<code>-<n>, then an optional -<slug>.
const LEARNING_NAME = /^(L-\d{8}-([a-z0-9]{1,8})-(\d+))(?:-.+)?$/

/** The ID a learning file's name starts with, and the code of the person it belongs to. Undefined when the name is not a learning ID. */
export function learningNameParts(name: string): { id: string; code: string } | undefined {
  const m = LEARNING_NAME.exec(name)
  return m ? { id: m[1]!, code: m[2]! } : undefined
}

// Index lines ------------------------------------------------------------------------------------------------

function indexLineFor(reg: Register, e: Entry, today: string): IndexLine {
  const status = str(e.data.status)
  switch (e.kind) {
    case 'task': {
      const holder = oneLine(str(e.data.claimed_by))
      return { id: e.id, title: titleOf(e), status: holder ? `${status} (${holder})` : status, updated: str(e.data.updated), path: e.path }
    }
    case 'memory': {
      const task = reg.tasks.find((t) => t.id === e.id)
      return { id: e.id, title: task ? titleOf(task) : e.id, status: str(e.data.agent), updated: str(e.data.updated), path: e.path }
    }
    case 'mistake':
      return { id: e.id, title: titleOf(e), status: `${status} [${list(e.data.tags).join(', ')}]`, updated: str(e.data.date) || today, path: e.path }
    case 'learning': {
      // The status is worked out from the other learnings. The line of one that replaces others says which.
      const replaces = list(e.data.supersedes)
      const tail = replaces.length ? ` supersedes ${replaces.join(', ')}` : ''
      return { id: e.id, title: titleOf(e), status: `${learningStatus(reg, e)} [${list(e.data.tags).join(', ')}]${tail}`, updated: str(e.data.date) || today, path: e.path }
    }
    default:
      return { id: e.id, title: titleOf(e), status, updated: today, path: e.path }
  }
}

const clean = (l: IndexLine): IndexLine => ({ id: oneLine(l.id), title: oneLine(l.title), status: oneLine(l.status), updated: oneLine(l.updated), path: oneLine(l.path) })

/**
 * Bring the index lines of the entries at `paths` up to date with their files, using the same line shapes core's
 * writers use: a line is added or rewritten when it differs, and removed when its file is gone. An artifact gets a
 * line only if it has none. Lines that are already right are left alone, so a second call writes nothing.
 */
export async function refreshIndexFor(files: RegisterFiles, paths: string[], today: string): Promise<void> {
  const reg = await loadRegister(files)
  for (const path of [...new Set(paths)].sort()) {
    const k = classifyPath(path)
    // Learnings are done together below: a change to one can change the status of another.
    if (!k.folder || !['task', 'memory', 'mistake', 'sprint', 'artifact'].includes(k.kind)) continue
    const folder = k.folder
    const rel = `${folder}/index`
    const raw = (await readTextIfExists(files, rel)) ?? INDEX_HEADER
    const lines = parseIndex(raw)
    if (k.kind === 'artifact') {
      if (!(await files.exists(path))) {
        await removeLines(files, rel, raw, (l) => l.path === path)
      } else if (!lines.some((l) => l.path === path)) {
        const owner = path.split('/')[1] ?? ''
        const file = path.slice(path.lastIndexOf('/') + 1)
        await upsertIndexLine(files, 'artifacts', { id: oneLine(owner), title: file, status: 'file', updated: today, path })
      }
      continue
    }
    const entry = [...reg.tasks, ...reg.memory, ...reg.mistakes, ...reg.sprints].find((e) => e.path === path)
    if (!entry) {
      await removeLines(files, rel, raw, (l) => l.path === path)
      continue
    }
    if (entry.error) continue
    const want = clean(indexLineFor(reg, entry, today))
    const have = lines.find((l) => l.id === want.id)
    // A sprint's index date is the day the file was last written, which the file does not hold: it is not compared.
    const same = have && have.title === want.title && have.status === want.status && have.path === want.path && (entry.kind === 'sprint' || have.updated === want.updated)
    if (!same) await upsertIndexLine(files, folder, want)
  }
  if (paths.some((p) => classifyPath(p).kind === 'learning')) await refreshLearnings(files, reg, today)
}

/**
 * Bring `learnings/index` and the contents page up to date with the learning files. Every learning's
 * line is checked, not only the changed one, because a learning becomes superseded when another names it.
 * The contents page is written when the register has a learning or already has the page.
 */
async function refreshLearnings(files: RegisterFiles, reg: Register, today: string): Promise<void> {
  const rel = 'learnings/index'
  const raw = await readTextIfExists(files, rel)
  if (raw !== undefined) await removeLines(files, rel, raw, (l) => !reg.learnings.some((e) => e.path === l.path))
  for (const entry of reg.learnings) {
    if (entry.error) continue
    const want = clean(indexLineFor(reg, entry, today))
    const have = parseIndex((await readTextIfExists(files, rel)) ?? '').find((l) => l.id === want.id)
    // A learning with no date keeps the day its line was first written, not the day of this refresh.
    if (have && !str(entry.data.date)) want.updated = have.updated
    const same = have && have.title === want.title && have.status === want.status && have.path === want.path && have.updated === want.updated
    if (!same) await upsertIndexLine(files, 'learnings', want)
  }
  const page = await readTextIfExists(files, 'index')
  if (reg.learnings.length === 0 && page === undefined) return
  const text = contentsText(page, topicsOf(reg))
  if (text !== page) await files.write('index', text)
}

async function removeLines(files: RegisterFiles, rel: string, raw: string, drop: (l: IndexLine) => boolean): Promise<void> {
  const kept = raw.split('\n').filter((line) => {
    if (!line.startsWith('- ')) return true
    const l = parseIndex(line)[0]
    return !(l && drop(l))
  })
  const text = kept.join('\n')
  if (text !== raw) await files.write(rel, text)
}
