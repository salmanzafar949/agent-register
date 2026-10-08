// The card commands, the inbox and the hook.
import { describe, expect, it } from 'vitest'
import { parseDoc } from '../src/core/parse'
import { T1, T2, T3, makeFolder, serveTeam } from './client-helpers'

const t1 = `tasks/${T1}-fix-login-redirect.md`

describe('next and take', () => {
  it('print the card, the paths of its files and the mistake rules that matched its tags', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const r = await a.run(['next', '--tags', 'auth'])
    expect(r.code, r.err).toBe(0)
    expect(r.out).toContain(`Took ${T1}: Fix login redirect`)
    expect(r.out).toContain(`.register/${t1}`)
    expect(r.out).toContain(`.register/memory/${T1}.md`)
    expect(r.out).toContain('Refresh the token before each login step.')
    expect(r.out).toMatch(/Rules from earlier mistakes/)
    // the files are there: the command ends with a sync
    expect(a.read(t1)).toContain('claimed_by: claude-code/sz')
    expect(parseDoc(await team.ws.sqlFiles('demo').readText(t1)).data.claimed_by).toBe('claude-code/sz')
    // a card with no matching rule says so
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    const t = await b.run(['take', T2])
    expect(t.out).toContain('No mistake rules match this card.')
    expect(t.out).toContain(`.register/tasks/${T2}-add-search-endpoint.md`)
    expect(t.out).toContain('not written yet')
  })

  it('two folders asking for the next card never get the same one, and an empty answer is not an error', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    const [ra, rb] = await Promise.all([a.run(['next', '--json']), b.run(['next', '--json'])])
    const ids = [JSON.parse(ra.out).card.id, JSON.parse(rb.out).card.id]
    expect(new Set(ids).size).toBe(2)
    await a.run(['next'])
    const last = await b.run(['next'])
    expect(last.code).toBe(0)
    const none = await a.run(['next', '--tags', 'auth'])
    expect(none.out).toContain('No free card matches')
    expect(none.code).toBe(0)
  })

  it('say who holds a card that cannot be taken, and exit 3', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['take', T1])
    const r = await b.run(['take', T1])
    expect(r.code).toBe(3)
    expect(r.err).toContain('held by claude-code/sz')
    expect((await b.run(['take', 'T-nope'])).code).toBe(3)
  })

  it('release sends what is waiting first, then lets go with the status asked for', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['take', T1])
    a.write(`memory/${T1}.md`, `---\ntask: ${T1}\nagent: claude-code\nupdated: 2026-10-08\ncommit:\n---\n## Done\nAll of it.\n`)
    const r = await a.run(['release', T1, '--status', 'in review'])
    expect(r.code, r.err).toBe(0)
    expect(r.out).toContain('in review')
    expect(await team.ws.sqlFiles('demo').readText(`memory/${T1}.md`)).toContain('All of it.')
    const doc = parseDoc(await team.ws.sqlFiles('demo').readText(t1))
    expect(doc.data.status).toBe('in review')
    expect(doc.data.claimed_by ?? '').toBe('')
    expect((await a.run(['release', T1])).code).toBe(3)
  })

  it('refresh extends the lock of one card, or of every card held', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['take', T1])
    await a.run(['take', T3])
    const at = async () => String(parseDoc(await team.ws.sqlFiles('demo').readText(t1)).data.claimed_at)
    const before = await at()
    await new Promise((r) => setTimeout(r, 1100))
    const one = await a.run(['refresh', T1])
    expect(one.out).toContain(T1)
    expect(await at()).not.toBe(before)
    const all = await a.run(['refresh'])
    expect(all.out).toContain(T1)
    expect(all.out).toContain(T3)
    expect((await a.run(['refresh', T2])).code).toBe(3)
  })
})

describe('inbox and hook', () => {
  it('the inbox shows what others did on watched cards and not what you did; --ack moves on', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['sync'])
    await b.run(['sync'])
    await a.run(['take', T1])
    expect((await a.run(['inbox'])).out).toContain('No changes')
    expect((await b.run(['subscribe', T1])).code).toBe(0)
    // a changes status by editing the held file
    a.edit(t1, 'status: in progress', 'status: in review')
    await a.run(['sync'])
    expect((await a.run(['inbox'])).out).toContain('No changes')
    const seen = await b.run(['inbox'])
    expect(seen.out).toContain(`${T1}: status changed from in progress to in review (by claude-code/sz)`)
    const json = JSON.parse((await b.run(['inbox', '--json'])).out)
    expect(json.events.length).toBeGreaterThan(0)
    expect((await b.run(['inbox', '--ack'])).out).toContain('status changed')
    expect((await b.run(['inbox'])).out).toContain('No changes')
    expect((await b.run(['unsubscribe', T1])).out).toContain('no longer watching')
  })

  it('the hook prints news once and then nothing, and prints nothing at all when there is none', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['sync'])
    await b.run(['sync'])
    await b.run(['take', T2])
    const quiet = await b.run(['hook'])
    expect(quiet).toEqual({ code: 0, out: '', err: '' })
    // a takes over nothing; a changes b's card only through the board-like route: here, a second person comments by editing a free card
    await a.run(['subscribe', T2])
    await a.run(['sync'])
    b.edit(`tasks/${T2}-add-search-endpoint.md`, 'status: in progress', 'status: in review')
    await b.run(['sync'])
    const first = await a.run(['hook'])
    expect(first.code).toBe(0)
    expect(first.out).toBe(`${T2}: status changed from in progress to in review (by codex/ak)`)
    const second = await a.run(['hook'])
    expect(second).toEqual({ code: 0, out: '', err: '' })
    // the folder was brought up to date by the hook
    expect(a.read(`tasks/${T2}-add-search-endpoint.md`)).toContain('status: in review')
  })

  it('the hook also tells an agent what the server refused, once', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['take', T1])
    await b.run(['sync'])
    b.edit(t1, '## Goal', '## Goal\nUninvited.')
    const first = await b.run(['hook'])
    expect(first.code).toBe(0)
    expect(first.out).toContain('Refused')
    expect(first.out).toContain('held by claude-code/sz')
    expect((await b.run(['hook'])).out).toBe('')
    expect(b.has('SYNC-NOTES.md')).toBe(true)
  })

  it('the hook exits 0 with one line when the server is down, and nothing when the folder is not linked', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    await http.close()
    const r = await a.run(['hook'])
    expect(r.code).toBe(0)
    expect(r.out.split('\n')).toHaveLength(1)
    expect(r.out).toContain('cannot be reached')
    const stranger = await makeFolder(http, team.sz, { login: false })
    expect(await stranger.run(['hook'])).toEqual({ code: 0, out: '', err: '' })
  })

  it('the hook is fast when there is nothing to do', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    await a.run(['hook'])
    const start = performance.now()
    for (let i = 0; i < 5; i++) await a.run(['hook'])
    expect((performance.now() - start) / 5).toBeLessThan(250)
  })
})
