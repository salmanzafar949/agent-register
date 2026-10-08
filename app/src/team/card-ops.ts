// Taking, releasing and refreshing a card, and picking the next one. The API and the board's buttons both call these.
// Each runs as one unit of work (see project-files.ts): the check and the change cannot be separated, two callers
// cannot both take a card, and the file writes, history lines, event rows and the caller's subscription happen
// together or not at all. The lock is still `claimed_by` and `claimed_at` in the task file, written by core's
// `claimTask` and `releaseTask`, so every mirror of the register shows it.
import {
  CardRefusal, type NextOptions, type Rule, checkTake, lockOf, pickNext, rulesFor,
} from '../core/cards'
import { list, str } from '../core/parse'
import { type Entry, type Register, TASK_STATUSES, effectiveSprint, loadRegister, memoryOf, parentOf, statusOf } from '../core/register'
import {
  BlockedByParentError, NotFoundError, UnfinishedChildrenError, claimTask, moveTask, releaseTask,
} from '../core/write'
import { localDate } from '../server/context'
import { subscribe, unsubscribe } from './event-log'
import { ProjectFiles, type UnitHost } from './project-files'
import type { Writer } from './write-guard'

export interface CardInfo {
  id: string
  title: string
  status: string
  tags: string[]
  sprint: string | null
  parent: string | null
  claimed_by: string | null
  claimed_at: string | null
  task_path: string
  /** The memory file this card's notes go in: its own, or its parent's for a subtask without one. */
  memory_path: string
  memory_exists: boolean
}

export interface TakeResult {
  card: CardInfo
  /** The active mistake rules whose tags match the card's. */
  rules: Rule[]
  /** The project revision after the change. */
  rev: number
}

export function cardInfo(reg: Register, t: Entry): CardInfo {
  const memory = memoryOf(reg, t)
  return {
    id: t.id,
    title: t.title,
    status: statusOf(t),
    tags: list(t.data.tags),
    sprint: effectiveSprint(reg, t) || null,
    parent: parentOf(t) || null,
    claimed_by: str(t.data.claimed_by) || null,
    claimed_at: str(t.data.claimed_at) || null,
    task_path: t.path,
    memory_path: memory?.path ?? (str(t.data.memory) || `memory/${t.id}.md`),
    memory_exists: Boolean(memory),
  }
}

/** Core's errors, as the refusals a caller is told about. Anything else is a bug and passes on. */
function refusalOf(e: unknown): unknown {
  if (e instanceof CardRefusal) return e
  if (e instanceof UnfinishedChildrenError) return new CardRefusal('unfinished_children', 409, e.message)
  if (e instanceof BlockedByParentError) return new CardRefusal('blocked_by_parent', 409, e.message)
  if (e instanceof NotFoundError) return new CardRefusal('card_not_found', 404, e.message)
  return e
}

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    throw refusalOf(e)
  }
}

const systemFiles = (host: UnitHost, project: string, writer: Writer, override?: string): ProjectFiles =>
  new ProjectFiles(host, project, writer, 'system', override)

// The card as it is now. `rev` is filled in after the unit has committed.
async function result(files: ProjectFiles, id: string): Promise<TakeResult> {
  const reg = await loadRegister(files)
  const t = reg.tasks.find((e) => e.id === id)!
  return { card: cardInfo(reg, t), rules: rulesFor(reg, t), rev: 0 }
}

/** Take a card (or refresh the caller's own lock on it). Throws CardRefusal. */
export async function takeCard(host: UnitHost, project: string, writer: Writer, id: string): Promise<TakeResult> {
  const files = systemFiles(host, project, writer)
  const taken = await guarded(() => files.exclusive(async () => {
    const now = new Date(host.now)
    checkTake(await loadRegister(files), id, writer.by, now)
    await claimTask(files, id, writer.by, now, localDate(now), writer.by)
    await subscribe(files.queries(), project, writer.personId, writer.agent, id, host.now)
    return result(files, id)
  }))
  return { ...taken, rev: await files.currentRev() }
}

export interface NextRequest { tags?: string[]; sprint?: string; includeSubtasks?: boolean; parent?: string }

/** Take the best free card for the caller. Undefined when nothing is free. */
export async function nextCard(host: UnitHost, project: string, writer: Writer, o: NextRequest): Promise<TakeResult | undefined> {
  const files = systemFiles(host, project, writer)
  const taken = await guarded(() => files.exclusive(async () => {
    const now = new Date(host.now)
    const opts: NextOptions = { who: writer.by, now, ...(o.tags ? { tags: o.tags } : {}), ...(o.sprint ? { sprint: o.sprint } : {}), ...(o.includeSubtasks !== undefined ? { includeSubtasks: o.includeSubtasks } : {}), ...(o.parent ? { parent: o.parent } : {}) }
    const pick = pickNext(await loadRegister(files), opts)
    if (!pick) return undefined
    await claimTask(files, pick.id, writer.by, now, localDate(now), writer.by)
    await subscribe(files.queries(), project, writer.personId, writer.agent, pick.id, host.now)
    return result(files, pick.id)
  }))
  return taken && { ...taken, rev: await files.currentRev() }
}

export interface ReleaseRequest {
  /** Set the card's status in the same step (`in review`, `done`, `open` ...). */
  status?: string
  /** Stay subscribed to the card after letting go. */
  keepWatching?: boolean
  /** The board: the person may release a lock someone else holds (the route has asked them to confirm). `override` is that holder. */
  board?: { override?: string }
}

/** Let go of a card. For the API only the holder may; the board's person may release another's lock when it has been confirmed. */
export async function releaseCard(host: UnitHost, project: string, writer: Writer, id: string, o: ReleaseRequest = {}): Promise<TakeResult> {
  if (o.status !== undefined && !TASK_STATUSES.includes(o.status)) throw new CardRefusal('bad_status', 422, `unknown status: ${o.status}. Use one of ${TASK_STATUSES.join(', ')}`)
  const files = systemFiles(host, project, writer, o.board?.override)
  const out = await guarded(() => files.exclusive(async () => {
    const now = new Date(host.now)
    const today = localDate(now)
    const reg = await loadRegister(files)
    const t = reg.tasks.find((e) => e.id === id)
    if (!t) throw new CardRefusal('card_not_found', 404, `There is no card ${id}.`)
    if (t.error) throw new CardRefusal('malformed', 422, `${t.path} is malformed: ${t.error}`)
    const holder = lockOf(reg, t)?.holder ?? ''
    if (!o.board && holder !== writer.by) {
      throw new CardRefusal('not_holder', 403, holder ? `${id} is held by ${holder}. Only the holder may release it.` : `${id} is not held by anyone.`, { task: id, holder: holder || null })
    }
    if (o.status !== undefined) await moveTask(files, id, o.status, today, writer.by)
    await releaseTask(files, id, today, writer.by)
    if (!o.keepWatching) await unsubscribe(files.queries(), project, writer.personId, writer.agent, id)
    return result(files, id)
  }))
  return { ...out, rev: await files.currentRev() }
}

/** Extend the caller's lock on a card they hold. */
export async function refreshCard(host: UnitHost, project: string, writer: Writer, id: string): Promise<TakeResult> {
  const files = systemFiles(host, project, writer)
  const out = await guarded(() => files.exclusive(async () => {
    const now = new Date(host.now)
    const reg = await loadRegister(files)
    const t = reg.tasks.find((e) => e.id === id)
    if (!t) throw new CardRefusal('card_not_found', 404, `There is no card ${id}.`)
    if (t.error) throw new CardRefusal('malformed', 422, `${t.path} is malformed: ${t.error}`)
    const holder = str(t.data.claimed_by)
    if (holder !== writer.by) {
      throw new CardRefusal('not_holder', 403, holder ? `${id} is held by ${holder}. Only the holder may refresh the lock.` : `${id} is not held by anyone. Take it first.`, { task: id, holder: holder || null })
    }
    await claimTask(files, id, writer.by, now, localDate(now), writer.by)
    return result(files, id)
  }))
  return { ...out, rev: await files.currentRev() }
}

/** Watch a card without holding it. Throws CardRefusal (404) for a card that does not exist. */
export async function watchCard(host: UnitHost, project: string, writer: Writer, id: string): Promise<void> {
  const files = systemFiles(host, project, writer)
  await guarded(() => files.exclusive(async () => {
    const reg = await loadRegister(files)
    if (!reg.tasks.some((e) => e.id === id)) throw new CardRefusal('card_not_found', 404, `There is no card ${id}.`)
    await subscribe(files.queries(), project, writer.personId, writer.agent, id, host.now)
  }))
}

export async function unwatchCard(host: UnitHost, project: string, writer: Writer, id: string): Promise<boolean> {
  return unsubscribe(host.db, project, writer.personId, writer.agent, id)
}
