// How a hand edit of a task file is read, without a server.
import { describe, expect, it } from 'vitest'
import { parseDoc } from '../src/core/parse'
import { asNewCard, planClaim, rebaseAfterTake, withClaim } from '../src/client/claims'

const ME = 'claude-code/sz'
const none = { by: '', at: '' }
const mine = { by: ME, at: '2026-10-08T10:00:00Z' }
const theirs = { by: 'codex/ak', at: '2026-10-08T09:00:00Z' }

describe('planClaim', () => {
  it('leaves an untouched claim alone', () => {
    expect(planClaim(none, none, ME)).toEqual({ kind: 'plain' })
    expect(planClaim(mine, mine, ME)).toEqual({ kind: 'plain' })
    expect(planClaim(theirs, theirs, ME)).toEqual({ kind: 'plain' })
  })
  it('turns a claim written into an unheld card, whatever name, into a take', () => {
    expect(planClaim(none, { by: 'whoever/sz', at: '' }, ME)).toEqual({ kind: 'take' })
    expect(planClaim(none, { by: ME, at: '2026-10-08T11:00:00Z' }, ME)).toEqual({ kind: 'take' })
  })
  it('turns a claim written over someone else\'s into a take, which the server may refuse', () => {
    expect(planClaim(theirs, { by: ME, at: '2026-10-08T11:00:00Z' }, ME)).toEqual({ kind: 'take' })
  })
  it('turns a cleared claim on a card you hold into a release', () => {
    expect(planClaim(mine, none, ME)).toEqual({ kind: 'release' })
    expect(planClaim(mine, { by: '', at: mine.at }, ME)).toEqual({ kind: 'release' })
  })
  it('reads a changed claimed_at on a card you hold as a refresh, and another spelling of your name as nothing', () => {
    expect(planClaim(mine, { by: ME, at: '2026-10-08T12:00:00Z' }, ME)).toEqual({ kind: 'normalize', refresh: true })
    expect(planClaim(mine, { by: 'claude/sz', at: mine.at }, ME)).toEqual({ kind: 'normalize', refresh: false })
  })
  it('does not turn clearing someone else\'s claim into anything: the push is refused as it stands', () => {
    expect(planClaim(theirs, none, ME)).toEqual({ kind: 'plain' })
  })
  it('puts back a claimed_at changed on an unheld card, or on a card someone else holds, without a card operation', () => {
    expect(planClaim(none, { by: '', at: '2026-10-08T12:00:00Z' }, ME)).toEqual({ kind: 'normalize', refresh: false })
    expect(planClaim(theirs, { by: theirs.by, at: '2026-10-08T12:00:00Z' }, ME)).toEqual({ kind: 'normalize', refresh: false })
  })
})

const card = (extra: string) => `---\nid: T-1\ntitle: A card\nstatus: open  # open | done\nclaimed_by:\nclaimed_at:\ntags: [a, b]\nupdated: 2026-10-01\n${extra}---\n## Goal\nThe body stays.\n`

describe('rewriting a task file', () => {
  it('puts the server\'s claim in and leaves everything else as written', () => {
    const local = card('').replace('claimed_by:', 'claimed_by: wrong/sz')
    const fixed = withClaim(local, mine)
    const doc = parseDoc(fixed)
    expect(doc.data.claimed_by).toBe(ME)
    expect(doc.data.claimed_at).toBe(mine.at)
    expect(doc.data.tags).toEqual(['a', 'b'])
    expect(fixed).toContain('# open | done')
    expect(doc.body).toBe('## Goal\nThe body stays.\n')
    expect(parseDoc(withClaim(fixed, none)).data.claimed_by ?? null).toBeNull()
  })

  it('after a take keeps the agent\'s status and takes the server\'s only where the agent changed nothing', () => {
    const local = card('').replace('claimed_by:', 'claimed_by: x/sz').replace('status: open', 'status: in review')
    const before = parseDoc(card('')).data
    const after = { ...before, claimed_by: ME, claimed_at: mine.at, status: 'in progress', updated: '2026-10-08' }
    const kept = parseDoc(rebaseAfterTake(local, before, after, parseDoc(local).data)).data
    expect(kept.status).toBe('in review')
    expect(kept.claimed_by).toBe(ME)
    expect(kept.updated).toBe('2026-10-08')
    const untouched = card('').replace('claimed_by:', 'claimed_by: x/sz')
    expect(parseDoc(rebaseAfterTake(untouched, before, after, parseDoc(untouched).data)).data.status).toBe('in progress')
  })

  it('makes a claimed new card into the open, unheld card the server accepts', () => {
    const doc = parseDoc(asNewCard(card('').replace('status: open', 'status: in progress').replace('claimed_by:', 'claimed_by: x/sz')))
    expect(doc.data.status).toBe('open')
    expect(doc.data.claimed_by ?? null).toBeNull()
  })
})
