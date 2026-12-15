import { readTextIfExists } from './files'
import { type IndexLine, list, oneLine, statusWord, str } from './parse'
import {
  type Entry, FOLDERS, type Folder, type Register, UNFINISHED_STATUSES, fileChildrenOf, memoryOf, parentOf, ruleOf, sprintOf,
  statusOf, titleOf, topicsOf,
} from './register'
import { topicsIn } from './write'

export const CLAIM_TTL_MS = 4 * 60 * 60 * 1000
export const STALE_COMMITS = 20

/** The statuses from which a task's memory file is expected to exist. */
const MEMORY_EXPECTED = ['in review', 'done']
/** A task in one of these is finished: its memory is expected to fall behind HEAD, so it is never called stale. */
const FINISHED = ['done', 'dropped']
/** What `task` holds in a mistake or learning written by a small change: there is no task file to link to. */
const FROM_LOG = 'log'

export type ClaimState = 'none' | 'live' | 'expired'

export function lastActivity(task: Entry, memory: Entry | undefined): number {
  const claimedAt = Date.parse(str(task.data.claimed_at))
  return Math.max(Number.isNaN(claimedAt) ? 0 : claimedAt, task.mtimeMs, memory?.mtimeMs ?? 0)
}

export function claimState(task: Entry, memory: Entry | undefined, now: Date): ClaimState {
  if (!str(task.data.claimed_by)) return 'none'
  return now.getTime() - lastActivity(task, memory) > CLAIM_TTL_MS ? 'expired' : 'live'
}

export type WarningKind =
  | 'expired-claim' | 'missing-file' | 'not-indexed' | 'index-out-of-date' | 'broken-link' | 'stale-memory' | 'malformed'
  | 'duplicate-id' | 'one-way-link' | 'empty-rule' | 'active-sprints' | 'unfinished-child'

/** `where` is an entry ID, a file path or `<folder>/index`. */
export interface Warning { kind: WarningKind; where: string; detail: string }

export interface HealthOpts { now: Date; commitsBehind?: (commit: string) => number | null }


// Keys that occur more than once, in first-seen order, with what carries them.
function repeated<T>(items: T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return [...groups].filter(([, group]) => group.length > 1)
}

// A task's `mistakes` list holds paths. The mistake's ID is accepted too: registers
// written before spec v0.2 have it.
const names = (item: string, m: Entry): boolean => item === m.path || item === m.id

type Diff = [label: string, index: string, file: string]

const outOfDate = (diffs: Diff[]): string =>
  `Index says ${diffs.map(([label, index]) => `${label} ${index}`).join(', ')}; the file says ${diffs.map(([, , file]) => file).join(', ')}`

export async function checkHealth(reg: Register, opts: HealthOpts): Promise<Warning[]> {
  const exists = (rel: string) => reg.files.exists(rel)
  const out: Warning[] = []
  const add = (kind: WarningKind, where: string, detail: string) => out.push({ kind, where, detail })
  const taskOf = new Map(reg.tasks.map((t) => [t.id, t]))
  const mistakeIds = new Set(reg.mistakes.map((m) => m.id))
  const sprintIds = new Set(reg.sprints.map((s) => s.id))

  const learningIds = new Set(reg.learnings.map((l) => l.id))

  for (const e of [...reg.tasks, ...reg.memory, ...reg.mistakes, ...reg.sprints, ...reg.learnings]) {
    if (e.error) add('malformed', e.path, e.error)
  }

  for (const entries of [reg.tasks, reg.memory, reg.mistakes, reg.sprints, reg.learnings]) {
    for (const [id, files] of repeated(entries, (e) => e.id)) {
      add('duplicate-id', id, `${files.map((f) => f.path).join(' and ')} carry the same ID`)
    }
  }
  for (const folder of FOLDERS) {
    // One task has many artifacts, so its ID repeats there; a repeated path does not.
    const key = (l: IndexLine) => (folder === 'artifacts' ? l.path : l.id)
    for (const [k, lines] of repeated(reg.indexes[folder], key)) {
      add('duplicate-id', `${folder}/index`, `${lines.length} lines for ${k}`)
    }
  }

  for (const t of reg.tasks) {
    if (t.error) continue
    // A subtask with no memory file of its own keeps its notes in its parent's.
    const memory = memoryOf(reg, t)
    if (claimState(t, memory, opts.now) === 'expired') {
      const hours = Math.floor((opts.now.getTime() - lastActivity(t, memory)) / 3_600_000)
      add('expired-claim', t.id, `Claimed by ${str(t.data.claimed_by)}, no update for ${hours} hours`)
    }
    const mem = str(t.data.memory)
    // A new task names its memory file before any agent has written it. It is expected
    // once the task is in review or done; a task that is only started or blocked may lack it.
    if (mem && MEMORY_EXPECTED.includes(str(t.data.status)) && !(await exists(mem))) {
      add('broken-link', t.id, `memory ${mem} does not exist`)
    }
    for (const a of list(t.data.artifacts)) {
      if (!(await exists(a))) add('broken-link', t.id, `artifact ${a} does not exist`)
    }
    for (const item of list(t.data.mistakes)) {
      if (!reg.mistakes.some((m) => names(item, m)) && !(await exists(item))) {
        add('broken-link', t.id, `mistake ${item} does not exist`)
      }
    }
    for (const item of list(t.data.learnings)) {
      if (!reg.learnings.some((l) => names(item, l)) && !(await exists(item))) {
        add('broken-link', t.id, `learning ${item} does not exist`)
      }
    }
    const parent = parentOf(t)
    if (parent && !taskOf.has(parent)) add('broken-link', t.id, `parent ${parent} does not exist`)
    const sprint = sprintOf(t)
    if (sprint && !sprintIds.has(sprint)) add('broken-link', t.id, `sprint ${sprint} does not exist`)
    // Only a child with a file has a status; an inline child never holds its parent back.
    if (statusOf(t) === 'done') {
      for (const c of fileChildrenOf(reg, t)) {
        if (UNFINISHED_STATUSES.includes(statusOf(c))) add('unfinished-child', t.id, `Done, but ${c.id} is ${statusOf(c)}`)
      }
    }
  }

  const active = reg.sprints.filter((s) => !s.error && statusOf(s) === 'active')
  if (active.length > 1) {
    for (const s of active) {
      const others = active.filter((o) => o !== s).map((o) => o.id).join(', ')
      add('active-sprints', s.id, `Active at the same time as ${others}; at most one sprint is active`)
    }
  }

  for (const m of reg.mistakes) {
    if (m.error) continue
    // `task: log` is an entry written by a small change, which has no task file (SPEC.md, Log).
    const task = taskOf.get(str(m.data.task))
    if (str(m.data.task) === FROM_LOG) { /* nothing to link to */ }
    else if (!task) add('broken-link', m.id, `task ${str(m.data.task)} does not exist`)
    else if (!task.error && !list(task.data.mistakes).some((item) => names(item, m))) {
      add('one-way-link', m.id, `Task ${task.id} does not list ${m.path} in its mistakes`)
    }
    const sup = str(m.data.superseded_by)
    if (sup && !mistakeIds.has(sup)) add('broken-link', m.id, `superseded_by ${sup} does not exist`)
    if (str(m.data.status) === 'active' && !ruleOf(m)) {
      add('empty-rule', m.id, 'Active, with nothing under "Rule for next time"')
    }
  }

  // A learning links to its task both ways. Whether it is superseded is not checked against its
  // own index line: only the newer learning records that, and marking the old line is optional.
  for (const l of reg.learnings) {
    if (l.error) continue
    const task = taskOf.get(str(l.data.task))
    if (str(l.data.task) === FROM_LOG) { /* nothing to link to */ }
    else if (!task) add('broken-link', l.id, `task ${str(l.data.task)} does not exist`)
    else if (!task.error && !list(task.data.learnings).some((item) => names(item, l))) {
      add('one-way-link', l.id, `Task ${task.id} does not list ${l.path} in its learnings`)
    }
    for (const old of list(l.data.supersedes)) {
      if (!learningIds.has(old)) add('broken-link', l.id, `supersedes ${old}, which does not exist`)
    }
  }

  for (const m of reg.memory) {
    if (m.error) continue
    if (!taskOf.has(m.id)) add('broken-link', m.id, `task ${m.id} does not exist`)
    const commit = str(m.data.commit)
    // A finished task's memory is a record, not a guide to the current code.
    const finished = FINISHED.includes(str(taskOf.get(m.id)?.data.status))
    if (commit && opts.commitsBehind && !finished) {
      const behind = opts.commitsBehind(commit)
      if (behind === null) add('stale-memory', m.id, `Written at commit ${commit}, which is not in the repository`)
      else if (behind > STALE_COMMITS) add('stale-memory', m.id, `Written at commit ${commit}, now ${behind} commits behind HEAD`)
    }
  }

  const filesIn: Record<Folder, { path: string }[]> = {
    tasks: reg.tasks, memory: reg.memory, mistakes: reg.mistakes, artifacts: reg.artifacts, sprints: reg.sprints, learnings: reg.learnings,
  }
  for (const folder of FOLDERS) {
    const lines = reg.indexes[folder]
    for (const l of lines) {
      if (!(await exists(l.path))) add('missing-file', `${folder}/index`, `Line for ${l.id} points at ${l.path}, which does not exist`)
    }
    for (const f of filesIn[folder]) {
      const indexed = lines.some((l) => l.path === f.path || f.path.startsWith(`${l.path.replace(/\/$/, '')}/`))
      if (!indexed) add('not-indexed', f.path, `No line in ${folder}/index`)
    }
  }

  // Index lines against their files. A status is compared without the claim or tags
  // after it, and a date or agent only when the file has one.
  const compare = (folder: Folder, e: Entry, diffsOf: (line: IndexLine) => Diff[]) => {
    const line = reg.indexes[folder].find((l) => l.path === e.path)
    if (!line || e.error) return
    const diffs = diffsOf(line).filter(([, index, file]) => file !== '' && index !== file)
    if (diffs.length) add('index-out-of-date', e.id, outOfDate(diffs))
  }
  for (const t of reg.tasks) {
    compare('tasks', t, (line) => {
      const sameTitle = oneLine(line.title).toLowerCase() === oneLine(titleOf(t)).toLowerCase()
      return [
        ['title', sameTitle ? '' : `"${line.title}"`, sameTitle ? '' : `"${titleOf(t)}"`],
        ['status', statusWord(line.status), str(t.data.status)],
        ['updated', line.updated, str(t.data.updated)],
      ]
    })
  }
  for (const m of reg.memory) {
    compare('memory', m, (line) => [
      ['agent', line.status, oneLine(str(m.data.agent))],
      ['updated', line.updated, str(m.data.updated)],
    ])
  }
  // A sprint's index line carries the day the file was last written, which the file
  // itself does not hold, so the date is not compared.
  for (const sp of reg.sprints) {
    compare('sprints', sp, (line) => {
      const sameName = oneLine(line.title).toLowerCase() === oneLine(titleOf(sp)).toLowerCase()
      return [
        ['name', sameName ? '' : `"${line.title}"`, sameName ? '' : `"${titleOf(sp)}"`],
        ['status', statusWord(line.status), statusOf(sp)],
      ]
    })
  }
  // A mistake's index title is its rule in one sentence, or a plain title in older
  // registers. Either is fine, so it is not compared.
  for (const m of reg.mistakes) {
    compare('mistakes', m, (line) => [
      ['status', statusWord(line.status), str(m.data.status)],
      ['date', line.updated, str(m.data.date)],
    ])
  }

  // A learning's index line carries its date, and names what it supersedes.
  for (const l of reg.learnings) {
    compare('learnings', l, (line) => {
      const replaces = list(l.data.supersedes)
      const said = (line.status.split(' supersedes ')[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      const missing = replaces.some((id) => !said.includes(id))
      return [
        ['date', line.updated, str(l.data.date)],
        ['supersedes', missing ? said.join(', ') || 'nothing' : '', missing ? replaces.join(', ') : ''],
      ]
    })
  }

  // The contents page lists the topics: the first tag of each learning. It is checked only when it
  // is there, and only when every learning parses, since a broken one has no topic to count.
  const page = await readTextIfExists(reg.files, 'index')
  if (page !== undefined && !reg.learnings.some((l) => l.error)) {
    const want = topicsOf(reg)
    const have = topicsIn(page)
    const missing = want.filter((t) => !have.includes(t))
    const extra = have.filter((t) => !want.includes(t))
    if (missing.length || extra.length) {
      const parts = [missing.length ? `missing ${missing.join(', ')}` : '', extra.length ? `lists ${extra.join(', ')}, which no learning has` : ''].filter(Boolean)
      add('index-out-of-date', 'index', `Topics on the contents page: ${parts.join('; ')}`)
    }
  }

  return out
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/**
 * Things in the older (spec v0.1) format. They are fine and are not warnings; each is
 * mentioned once, with a count.
 */
export function checkNotes(reg: Register): string[] {
  const notes: string[] = []
  const oldLines = reg.indexes.mistakes.filter((l) => !/\s\[.*\]/.test(` ${l.status}`)).length
  if (oldLines) {
    notes.push(`${count(oldLines, 'line in mistakes/index is', 'lines in mistakes/index are')} in the older format (a title instead of a rule, no tags)`)
  }
  const bare = reg.tasks.filter((t) => str(t.data.claimed_by) && !str(t.data.claimed_by).includes('/')).length
  if (bare) notes.push(`${count(bare, 'task has', 'tasks have')} a claimed_by without initials`)
  return notes
}
