import fs from 'node:fs'
import path from 'node:path'
import { oneLine } from './parse'
import { resolveInside } from './paths'
import { HISTORY_FOLDER } from './register'

export const EVENT_TYPES = ['created', 'changed', 'claimed', 'released', 'memory', 'mistake', 'child', 'sprint'] as const
export type EventType = (typeof EVENT_TYPES)[number]

/** One line of `history/<task id>.ndjson`. */
export interface HistoryEvent {
  /** A counter in decimal digits, unique within the file and greater than the line before. */
  id: string
  /** UTC, ISO 8601. */
  at: string
  /** Written like `claimed_by`, or `unknown`. */
  actor: string
  type: EventType
  task: string
  data: Record<string, unknown>
}

/** `actor` defaults to `unknown`, `at` to now and `data` to an empty object. */
export interface NewEvent { type: EventType; actor?: string; at?: Date; data?: Record<string, unknown> }

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** A task's history file, relative to the register root. Throws when the ID could not be a file name. */
export function historyPath(taskId: string): string {
  if (!FILE_NAME.test(taskId)) throw new Error(`"${taskId}" is not a task ID a history file can be named after`)
  return `${HISTORY_FOLDER}/${taskId}.ndjson`
}

function isEvent(v: unknown): v is HistoryEvent {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const e = v as Record<string, unknown>
  return typeof e.id === 'string' && typeof e.type === 'string' && typeof e.at === 'string'
}

function parse(raw: string): HistoryEvent[] {
  const out: HistoryEvent[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const v: unknown = JSON.parse(line)
      if (isEvent(v)) out.push(v)
    } catch {
      // A line cut short by an interrupted write. The lines around it are still good.
    }
  }
  return out
}

const readRaw = (abs: string): string => (fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '')

/** A task's events, oldest first. Empty when it has no history. Lines that are not events are skipped. */
export function readHistory(root: string, taskId: string): HistoryEvent[] {
  return parse(readRaw(resolveInside(root, historyPath(taskId))))
}

/**
 * Add one event to the end of a task's history, creating the file and the folder
 * when they are missing. The line is written in a single call, so a reader never
 * sees half of it mixed into another line.
 */
export function appendEvent(root: string, taskId: string, event: NewEvent): HistoryEvent {
  const abs = resolveInside(root, historyPath(taskId))
  const raw = readRaw(abs)
  let last = 0
  for (const e of parse(raw)) {
    const n = Number.parseInt(e.id, 10)
    if (n > last) last = n
  }
  const full: HistoryEvent = {
    id: String(last + 1),
    at: (event.at ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    actor: oneLine(event.actor ?? '') || 'unknown',
    type: event.type,
    task: taskId,
    data: event.data ?? {},
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  // If the last write was cut short, start on a new line so this event stays readable.
  const lead = raw && !raw.endsWith('\n') ? '\n' : ''
  fs.appendFileSync(abs, `${lead}${JSON.stringify(full)}\n`)
  return full
}
