// What a refusal from the server means, in plain words for the agent or person who made the change.
import type { ApiFailure } from './api'

export interface Subject {
  path: string
  /** The card the file belongs to (or the file's own ID for a mistake or sprint). */
  card: string
  /** The caller's own code on the server, when known: a lock held as `<other agent>/<code>` is then the caller's own. */
  code?: string
}

/** The holder, when it is the caller's own code under another agent name; its agent part. */
function ownAgent(holder: unknown, code: string | undefined): string | undefined {
  if (typeof holder !== 'string' || !code || !holder.endsWith(`/${code}`)) return undefined
  return holder.slice(0, -code.length - 1)
}

function ownLock(card: string, holder: string, agent: string, id: string): string {
  return `${card} is held by ${holder}, which is your own lock under another agent name (from this folder or another). Release it with \`register release ${id || '<id>'} --agent ${agent}\`, or carry on with \`--agent ${agent}\`. Your change was not sent.`
}

/** One sentence or two that say what was refused and what to do. */
export function explain(err: ApiFailure, s: Subject): string {
  const b = err.body
  const card = s.card || 'This card'
  const code = s.code ?? (typeof b.mine === 'string' ? b.mine : undefined)
  const own = ownAgent(err.code === 'held' ? b.held_by : b.holder, code)
  if (own && (err.code === 'held' || err.code === 'not_holder')) return ownLock(card, String(err.code === 'held' ? b.held_by : b.holder), own, s.card)
  switch (err.code) {
    case 'held':
      return `${card} is held by ${b.held_by ?? 'someone else'}${b.since ? ` since ${b.since}` : ''}, and the lock runs until ${b.expires_at ?? 'it expires'}. You cannot take it now, so your changes to it were not sent. Take a free card with \`register next\`, or ask ${b.held_by ?? 'the holder'} to release it.`
    case 'not_holder': {
      const holder = typeof b.holder === 'string' && b.holder ? b.holder : ''
      return holder
        ? `${card} is held by ${holder}, so only they may change ${s.path}. Your change was not sent. Pick a free card with \`register next\`, or ask ${holder} to release this one.`
        : `${card} is not held by anyone. You must hold a card before you change its files: set claimed_by in the task file (or run \`register take ${s.card}\`) and make your change again.`
    }
    case 'use_card_operations':
      return `claimed_by and claimed_at cannot be changed by writing the file, and the change could not be turned into a take or a release. ${err.message}`
    case 'blocked_by_parent':
      return `${card} is blocked because its parent ${b.parent ?? ''} is blocked, so it cannot be taken. Pick another card with \`register next\`.`
    case 'finished':
      return `${err.message} Open a new card for new work.`
    case 'malformed':
      return `${err.message.replace(/^.* was not written: /, '')} Fix the front matter of ${s.path} and save it again.`
    case 'unfinished_children':
      return `${err.message} Finish or drop the subtasks first.`
    case 'conflict':
      return `${s.path} was changed on the server after you last synced it, so your version was not applied. Read the file again, then repeat your edit.`
    case 'cannot_delete_card':
      return `${s.path} is a card and cannot be deleted. Set its status to dropped instead.`
    case 'id_taken':
      return `${err.message} Choose another number for the new file.`
    case 'bad_card_id':
      return `${err.message}`
    default:
      return err.message
  }
}

/** Why a new task file was not sent: its ID does not carry this person's code. */
export function wrongInitials(path: string, id: string, code: string, mine: string): string {
  return `${path}: the card ID ${id} carries the code "${code}", but your code on this server is "${mine}". A card you create must be named T-<YYYYMMDD>-${mine}-<n>. Set \`Initials: ${mine}\` in AGENTS.md, then rename the file and change id: inside it to use ${mine} (for example T-<YYYYMMDD>-${mine}-1-short-title.md). It has not been sent to the server; it stays here until you fix it.`
}

export function badCardName(path: string, mine: string): string {
  return `${path}: a task file must be named T-<YYYYMMDD>-${mine}-<n>-<short-title>.md, with the same ID in id: inside it. Set \`Initials: ${mine}\` in AGENTS.md. It has not been sent to the server; it stays here until you fix it.`
}
