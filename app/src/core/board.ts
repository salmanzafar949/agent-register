import { list, str } from './parse'
import {
  type Entry, PRIORITIES, type Register, TASK_STATUSES, blockedByParent, effectiveSprint, effectiveStatus, fileChildrenOf,
  parentOf, priorityOf, statusOf,
} from './register'

/** The board's columns, in order. `dropped` is a status but not a stage: it is shown only when asked for. */
export const BOARD_STAGES = ['open', 'in progress', 'in review', 'blocked', 'done']

/** What a board shows of a register. Every field is optional; an empty one filters nothing. */
export interface BoardFilter {
  /** A sprint ID, or `backlog` for tasks in no sprint. A subtask with no sprint counts as in its parent's. */
  sprint?: string
  tag?: string
  /** A `claimed_by` value. */
  holder?: string
  /** False hides subtasks. */
  subtasks?: boolean
  /** True adds a column for dropped tasks. */
  dropped?: boolean
}

/** How far a task's subtasks are. Only subtasks with a file have a status; dropped ones are left out. */
export interface Progress { done: number; total: number; blocked: number }

export interface BoardCard {
  task: Entry
  /** The task's own status, from its file. */
  status: string
  /** True when the card is in the blocked column only because its parent is blocked. */
  byParent: boolean
  /** The sprint the card is shown in: its own, or its parent's. */
  sprint: string
  progress?: Progress
}

export interface BoardColumn { stage: string; cards: BoardCard[] }

export interface Board {
  columns: BoardColumn[]
  /** Tasks with no place in any column: a malformed file, or a status that is not one of the six. */
  off: Entry[]
}

/** The order of cards in a column, and of "next card": priority, then the most recently updated first. */
export function compareCards(a: Entry, b: Entry): number {
  return PRIORITIES.indexOf(priorityOf(a)) - PRIORITIES.indexOf(priorityOf(b))
    || str(b.data.updated).localeCompare(str(a.data.updated))
    || b.mtimeMs - a.mtimeMs
    || a.id.localeCompare(b.id, undefined, { numeric: true })
}

/** Undefined for a task with no subtask that counts. */
export function subtaskProgress(reg: Register, t: Pick<Entry, 'id'>): Progress | undefined {
  const children = fileChildrenOf(reg, t).filter((c) => statusOf(c) !== 'dropped')
  if (children.length === 0) return undefined
  return {
    done: children.filter((c) => statusOf(c) === 'done').length,
    total: children.length,
    blocked: children.filter((c) => effectiveStatus(reg, c) === 'blocked').length,
  }
}

export function buildBoard(reg: Register, filter: BoardFilter = {}): Board {
  const stages = filter.dropped ? [...BOARD_STAGES, 'dropped'] : BOARD_STAGES
  const columns: BoardColumn[] = stages.map((stage) => ({ stage, cards: [] }))
  const off: Entry[] = []
  for (const task of [...reg.tasks].sort(compareCards)) {
    if (task.error || !TASK_STATUSES.includes(statusOf(task))) {
      off.push(task)
      continue
    }
    const sprint = effectiveSprint(reg, task)
    if (filter.sprint && (filter.sprint === 'backlog' ? sprint !== '' : sprint !== filter.sprint)) continue
    if (filter.tag && !list(task.data.tags).includes(filter.tag)) continue
    if (filter.holder && str(task.data.claimed_by) !== filter.holder) continue
    if (filter.subtasks === false && parentOf(task)) continue
    const column = columns.find((c) => c.stage === effectiveStatus(reg, task))
    column?.cards.push({
      task, status: statusOf(task), byParent: blockedByParent(reg, task), sprint, progress: subtaskProgress(reg, task),
    })
  }
  return { columns, off }
}

/** How many of `tasks` are in each status, by effective status. Tasks with no known status are not counted. */
export function stageCounts(reg: Register, tasks: Entry[]): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0]))
  for (const t of tasks) {
    const stage = effectiveStatus(reg, t)
    if (!t.error && stage in counts) counts[stage]++
  }
  return counts
}
