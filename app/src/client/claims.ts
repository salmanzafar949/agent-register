// How a change to a task file made by hand becomes a card operation. A model that knows nothing about the server edits
// `claimed_by` itself; the server only lets the card operations change it. This file decides which operation the edit
// means, and rewrites the front matter so that what is left of the edit can be pushed as an ordinary write.
//
// All of it is plain functions over text, so it can be tested without a server.
import { setBody, setFrontMatter } from '../core/write'
import { parseDoc, str } from '../core/parse'

export interface Claim { by: string; at: string }

export const claimOf = (data: Record<string, unknown>): Claim => ({ by: str(data.claimed_by), at: str(data.claimed_at) })

/**
 * What a hand-edited task file means, given the server's claim (`server`), the claim in the local file (`local`) and the
 * caller's identity (`me`, `<agent>/<code>`):
 *
 * - `plain`: the claim fields were not touched (or someone else's claim was cleared, which the server will refuse): push
 *   the file as it is. If the card is not held by `me`, the server says so.
 * - `take`: the file names a holder and the server's copy is unheld or held by someone else. Call `take`; the server
 *   decides (an expired lock may be taken over; a live one gives `held`). Whatever name the agent wrote is replaced.
 * - `release`: `me` holds the card and the file's claim is empty. Push the other changes, then call `release`.
 * - `normalize`: `me` holds it, or the card is unheld, and only the claim's text differs (another spelling of the agent's
 *   name, or `claimed_at` moved by hand): put the server's claim back into the file before pushing. `refresh` is true when
 *   `me` holds the card and moved `claimed_at`, which means "I am still working on this": call `refresh`.
 */
export type ClaimPlan = { kind: 'plain' } | { kind: 'take' } | { kind: 'release' } | { kind: 'normalize'; refresh: boolean }

export function planClaim(server: Claim, local: Claim, me: string): ClaimPlan {
  if (local.by === server.by && local.at === server.at) return { kind: 'plain' }
  if (server.by === me) {
    if (!local.by) return { kind: 'release' }
    return { kind: 'normalize', refresh: local.at !== '' && local.at !== server.at }
  }
  if (local.by && local.by !== server.by) return { kind: 'take' }
  if (!local.by && server.by) return { kind: 'plain' }
  return { kind: 'normalize', refresh: false }
}

/** The text with the claim fields set to the server's. */
export function withClaim(raw: string, claim: Claim): string {
  return setFrontMatter(raw, { claimed_by: claim.by || null, claimed_at: claim.at || null })
}

/**
 * After the server has taken a card for the caller, the local text still carries what the agent wrote. Put the server's
 * claim in, and for `status` and `updated`, which taking changes (an `open` card becomes `in progress`, `updated` becomes
 * today), take the server's value unless the agent had changed it from what the server had before (`before`).
 */
export function rebaseAfterTake(raw: string, before: Record<string, unknown>, after: Record<string, unknown>, local: Record<string, unknown>): string {
  const changes: Record<string, unknown> = { claimed_by: str(after.claimed_by) || null, claimed_at: str(after.claimed_at) || null }
  for (const key of ['status', 'updated']) {
    if (str(local[key]) === str(before[key])) changes[key] = str(after[key]) || null
  }
  return setFrontMatter(raw, changes)
}

/** The text of a new card with its claim taken out and its status `open`, which is how the server accepts a new card. */
export const asNewCard = (raw: string): string => setFrontMatter(raw, { claimed_by: null, claimed_at: null, status: 'open' })

/** The lines of a memory file's text that record a takeover of an expired lock (see SPEC.md, section 6). */
export const takeoverLines = (raw: string): string[] => parseDoc(raw).body.split('\n').filter((l) => /^- .* Took over from /.test(l))

/** The memory text with these lines added at the end of its `## Done` section (the section is made when there is none). */
export function withNotes(raw: string, lines: string[]): string {
  const body = parseDoc(raw).body.replace(/\r\n/g, '\n').trimEnd().split('\n')
  const start = body.findIndex((l) => /^##\s+Done\s*$/.test(l))
  if (start < 0) return setBody(raw, `${[...body, '', '## Done', ...lines].join('\n').trimStart()}\n`)
  let end = start + 1
  while (end < body.length && !/^#{1,2}\s/.test(body[end]!)) end++
  while (end > start + 1 && body[end - 1]!.trim() === '') end--
  body.splice(end, 0, ...lines)
  return setBody(raw, `${body.join('\n')}\n`)
}
