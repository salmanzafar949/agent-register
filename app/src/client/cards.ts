// The card commands (`next`, `take`, `release`, `refresh`, `subscribe`, `inbox`): thin wrappers over the API. The ones that
// change a card end with a sync, so that the files in `.register/` match what the server now says. The command line
// and the MCP server both call these.
import { DiskFiles } from '../core/disk-files'
import { loadRegister } from '../core/register'
import { str } from '../core/parse'
import { ApiFailure } from './api'
import { explain } from './explain'
import { type Session } from './session'
import { reportLines } from './report'
import { type SyncReport, sync } from './sync'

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
  memory_path: string
  memory_exists: boolean
}
export interface RuleInfo { id: string; rule: string; tags: string[]; path: string }
export interface CardOutcome { card: CardInfo | null; rules: RuleInfo[]; sync: SyncReport }

const p = (s: Session): string => `/p/${encodeURIComponent(s.link.project)}`
const cardPath = (s: Session, id: string, op: string): string => `${p(s)}/cards/${encodeURIComponent(id)}/${op}`

/** A refusal from the server, in words. Anything else is passed on. */
export function refusalText(e: unknown, card = ''): string | undefined {
  return e instanceof ApiFailure && e.status < 500 ? explain(e, { path: '', card }) : undefined
}

/** What a sync has to say when it was not simply "in sync": refusals, an offline server. Nothing when all is well. */
export const problemLines = (r: SyncReport): string[] => (r.status === 'in-sync' ? [] : reportLines(r))

/** Bring the files up to date after a command that does not change them itself. */
export async function syncAfter(s: Session): Promise<string[]> {
  return problemLines(await sync(s))
}

export async function nextCard(s: Session, o: { tags?: string[]; sprint?: string } = {}): Promise<CardOutcome> {
  const res = await s.api.call('POST', `${p(s)}/next`, { json: { ...(o.tags?.length ? { tags: o.tags } : {}), ...(o.sprint ? { sprint: o.sprint } : {}) } })
  if (res.status === 204) return { card: null, rules: [], sync: await sync(s) }
  const body = JSON.parse(Buffer.from(res.bytes).toString('utf8')) as { card: CardInfo; rules: RuleInfo[] }
  return { card: body.card, rules: body.rules, sync: await sync(s) }
}

export async function takeCard(s: Session, id: string): Promise<CardOutcome> {
  const body = await s.api.json<{ card: CardInfo; rules: RuleInfo[] }>('POST', cardPath(s, id, 'take'))
  return { card: body.card, rules: body.rules, sync: await sync(s) }
}

/** Anything not yet sent goes first, because a card that is released can no longer be written to. */
export async function releaseCard(s: Session, id: string, status?: string): Promise<CardOutcome> {
  const before = await sync(s)
  if (before.status === 'offline') return { card: null, rules: [], sync: before }
  const body = await s.api.json<{ card: CardInfo; rules: RuleInfo[] }>('POST', cardPath(s, id, 'release'), status ? { status } : {})
  return { card: body.card, rules: body.rules, sync: await sync(s) }
}

/** Cards in the local files that this agent holds and has not finished. */
export async function heldCards(s: Session, by: string): Promise<string[]> {
  const reg = await loadRegister(new DiskFiles(s.folder.reg)).catch(() => undefined)
  return (reg?.tasks ?? []).filter((t) => !t.error && str(t.data.claimed_by) === by && !['done', 'dropped'].includes(str(t.data.status))).map((t) => t.id)
}

export async function whoAmI(s: Session): Promise<{ person: { name: string; code: string }; agent: string; by: string }> {
  return s.api.json('GET', '/me')
}

/** Extend the lock on one card, or on every card this agent holds. */
export async function refreshCards(s: Session, id?: string): Promise<{ refreshed: string[] }> {
  const ids = id ? [id] : await heldCards(s, (await whoAmI(s)).by)
  for (const one of ids) await s.api.json('POST', cardPath(s, one, 'refresh'))
  if (ids.length) await sync(s)
  return { refreshed: ids }
}

export async function watch(s: Session, id: string, on: boolean): Promise<{ was?: boolean }> {
  const r = await s.api.json<{ was_subscribed?: boolean }>('POST', cardPath(s, id, on ? 'subscribe' : 'unsubscribe'))
  await sync(s)
  return r.was_subscribed === undefined ? {} : { was: r.was_subscribed }
}

export interface InboxEvent { id: number; at: string; actor: string; type: string; task: string; text: string }
export interface Inbox { events: InboxEvent[]; more: boolean; ack_through: number }

export function readInbox(s: Session): Promise<Inbox> {
  return s.api.json('GET', `${p(s)}/inbox?limit=100`)
}

export async function ackInbox(s: Session, through: number): Promise<void> {
  if (through > 0) await s.api.json('POST', `${p(s)}/inbox/ack`, { through })
}

/** "T-...: status changed from open to done (by claude-code/ak)". */
export function inboxLine(e: InboxEvent): string {
  return `${e.task}: ${e.text}${e.text.includes(e.actor) ? '' : ` (by ${e.actor})`}`
}

// Text -----------------------------------------------------------------------------------------------------

const REGISTER = '.register'

/** The card, where its files are, and the lessons that came with it, in a form an agent can read and follow. */
export function renderCard(verb: string, o: CardOutcome): string[] {
  const c = o.card
  if (!c) return ['No free card matches. Nothing was taken.']
  const lines = [
    `${verb} ${c.id}: ${c.title}`,
    `  status: ${c.status}${c.tags.length ? `   tags: ${c.tags.join(', ')}` : ''}${c.sprint ? `   sprint: ${c.sprint}` : ''}${c.parent ? `   parent: ${c.parent}` : ''}`,
    c.claimed_by ? `  held by: ${c.claimed_by} since ${c.claimed_at}` : '  held by: nobody',
    `  task file:   ${REGISTER}/${c.task_path}`,
    `  memory file: ${REGISTER}/${c.memory_path}${c.memory_exists ? '' : '   (not written yet: create it from the memory template when you have notes)'}`,
  ]
  if (o.rules.length) {
    lines.push('', 'Rules from earlier mistakes. Follow every one of them on this card:')
    for (const r of o.rules) lines.push(`  - ${r.rule}  [${r.id}; tags: ${r.tags.join(', ')}; ${REGISTER}/${r.path}]`)
  } else {
    lines.push('', 'No mistake rules match this card.')
  }
  lines.push('', `Read and write the card's content in the files above. The server keeps the lock, the index files and the history; \`register sync\` sends your edits.`)
  return lines
}
