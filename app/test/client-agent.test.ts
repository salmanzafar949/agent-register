// What a model that knows nothing about the server does to the files, and what the client makes of it.
import { describe, expect, it } from 'vitest'
import { DiskFiles } from '../src/core/disk-files'
import { checkHealth } from '../src/core/health'
import { parseDoc } from '../src/core/parse'
import { loadRegister } from '../src/core/register'
import { T1, T2, makeFolder, serveTeam } from './client-helpers'

const t1 = `tasks/${T1}-fix-login-redirect.md`
const t2 = `tasks/${T2}-add-search-endpoint.md`
const memory = (id: string, body: string) => `---\ntask: ${id}\nagent: claude-code\nupdated: 2026-10-08\ncommit:\n---\n${body}`

const serverDoc = async (team: any, path: string) => parseDoc(await team.ws.sqlFiles('demo').readText(path))
const events = async (team: any) => (await team.db.all('SELECT type, actor, task FROM events WHERE project = ? ORDER BY id', ['demo'])) as { type: string; actor: string; task: string }[]

describe('a file-only agent', () => {
  it('claims a card, writes memory and edits an index line by hand; after a sync the server holds it under the real name, and no warning is shown', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    expect((await a.run(['sync'])).code).toBe(0)
    // what AGENTS.md tells it to do, with no tool
    a.edit(t1, /claimed_by:.*/, 'claimed_by: some-model/sz')
    a.edit(t1, /claimed_at:.*/, 'claimed_at: 2026-10-08T09:00:00Z')
    a.edit(t1, 'status: open', 'status: in progress')
    a.write(`memory/${T1}.md`, memory(T1, '## Done\nStarted on the redirect.\n'))
    a.edit('tasks/index', new RegExp(`(- ${T1} \\|.*?\\|) open`), '$1 in progress (some-model/sz)')
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    expect(r.out).not.toMatch(/index|warning/i)
    const doc = await serverDoc(team, t1)
    expect(doc.data.claimed_by).toBe('claude-code/sz')
    expect(doc.data.status).toBe('in progress')
    expect(String(doc.data.claimed_at)).not.toBe('2026-10-08T09:00:00Z')
    expect(await team.ws.sqlFiles('demo').readText(`memory/${T1}.md`)).toContain('Started on the redirect.')
    const log = await events(team)
    expect(log.some((e) => e.type === 'claimed' && e.actor === 'claude-code/sz' && e.task === T1)).toBe(true)
    expect(log.some((e) => e.type === 'memory' && e.task === T1)).toBe(true)
    // the local files are the server's now, including the index
    expect(a.read(t1)).toContain('claimed_by: claude-code/sz')
    expect(a.read('tasks/index')).toContain('in progress (claude-code/sz)')
    expect(a.has('SYNC-NOTES.md')).toBe(false)
    // a folder that has synced passes the register checks with no warnings
    expect(await checkHealth(await loadRegister(new DiskFiles(a.reg)), { now: new Date() })).toEqual([])

    // finishing: clear the claim, say done
    a.edit(t1, /claimed_by:.*/, 'claimed_by:')
    a.edit(t1, /claimed_at:.*/, 'claimed_at:')
    a.edit(t1, 'status: in progress', 'status: done')
    const done = await a.run(['sync'])
    expect(done.code, done.err + done.out).toBe(0)
    const after = await serverDoc(team, t1)
    expect(after.data.claimed_by ?? '').toBe('')
    expect(after.data.status).toBe('done')
    expect((await events(team)).some((e) => e.type === 'released' && e.task === T1)).toBe(true)
    expect(a.read(t1)).not.toContain('claude-code/sz')
    expect(await checkHealth(await loadRegister(new DiskFiles(a.reg)), { now: new Date() })).toEqual([])
  })

  it('has a hand-edited index file put back without a word', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz)
    await a.run(['sync'])
    const original = a.read('tasks/index')
    a.write('tasks/index', `${original}- T-nonsense | made up | open | 2026-10-08 | tasks/nope.md\n`)
    a.write('history/T-x.ndjson', '{"x":1}\n')
    a.remove('mistakes/index')
    const r = await a.run(['sync'])
    expect(r.code).toBe(0)
    expect(r.out).not.toMatch(/index|history|refus|warn/i)
    expect(a.read('tasks/index')).toBe(original)
    expect(a.has('history/T-x.ndjson')).toBe(false)
    expect(a.has('mistakes/index')).toBe(true)
    expect(await team.ws.sqlFiles('demo').exists('history/T-x.ndjson')).toBe(false)
  })

  it('cannot take a card a colleague holds by editing the file: the loser is restored, its attempt saved, and the notes name the holder', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['sync'])
    await b.run(['sync'])
    a.edit(t1, /claimed_by:.*/, 'claimed_by: me/sz')
    a.edit(t1, 'status: open', 'status: in progress')
    b.edit(t1, /claimed_by:.*/, 'claimed_by: me/ak')
    b.edit(t1, 'status: open', 'status: in progress')
    b.write(`memory/${T1}.md`, memory(T1, '## Done\nB tried.\n'))
    expect((await a.run(['sync'])).code).toBe(0)
    const rb = await b.run(['sync'])
    expect(rb.code, rb.err + rb.out).toBe(3)
    expect(rb.out).toContain('claude-code/sz')
    // restored to the server's version
    expect(b.read(t1)).toContain('claimed_by: claude-code/sz')
    expect(b.has(`memory/${T1}.md`)).toBe(false)
    // the attempt is saved, in a folder nothing treats as register content
    const saved = [...rb.out.matchAll(/\.register\/(\.conflicts\/[^;\s]+)/g)].map((m) => m[1]!).find((p) => p.startsWith('.conflicts/tasks/'))!
    expect(b.read(saved)).toContain('claimed_by: me/ak')
    expect(b.has('SYNC-NOTES.md')).toBe(true)
    const notes = b.read('SYNC-NOTES.md')
    expect(notes).toContain('claude-code/sz')
    expect(notes).toContain(T1)
    // nothing of B's reached the server
    expect((await serverDoc(team, t1)).data.claimed_by).toBe('claude-code/sz')
    expect(await team.ws.sqlFiles('demo').exists(`memory/${T1}.md`)).toBe(false)
    // deleting the notes file says they were read; a later sync does not bring them back
    b.remove('SYNC-NOTES.md')
    const again = await b.run(['sync'])
    expect(again.code).toBe(0)
    expect(b.has('SYNC-NOTES.md')).toBe(false)
  })

  it('has a non-holder\'s edit to a held card refused, restored and reported, with nothing changed on the server', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['sync'])
    await b.run(['sync'])
    expect((await a.run(['take', T1])).code).toBe(0)
    await b.run(['sync'])
    const rev = await team.ws.sqlFiles('demo').currentRev()
    const before = b.read(t1)
    b.edit(t1, '## Goal', '## Goal\nI know better.')
    const r = await b.run(['sync'])
    expect(r.code).toBe(3)
    expect(r.out).toContain('held by claude-code/sz')
    expect(b.read(t1)).toBe(before)
    expect(await team.ws.sqlFiles('demo').currentRev()).toBe(rev)
    expect(b.read(b.read('SYNC-NOTES.md').match(/`\.register\/(\.conflicts\/[^`]+)`/)![1]!)).toContain('I know better.')
  })

  it('has a malformed task file refused, restored and reported with the reason', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    await a.run(['take', T2])
    const good = a.read(t2)
    a.write(t2, good.replace('status: in progress', 'status: sort of done'))
    const r = await a.run(['sync'])
    expect(r.code).toBe(3)
    expect(r.out).toMatch(/unknown status: sort of done/)
    expect(a.read(t2)).toBe(good)
    a.write(t2, 'no front matter at all\n')
    const r2 = await a.run(['sync'])
    expect(r2.code).toBe(3)
    expect(r2.out).toMatch(/no front matter/)
    expect(a.read(t2)).toBe(good)
  })

  it('leaves a new card with the wrong initials where it is, unpushed, and says what Initials must be; with the right code it is created', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    const text = (id: string) => `---\nid: ${id}\ntitle: Brand new\nstatus: open\nclaimed_by:\nclaimed_at:\ntags: [api]\nupdated: 2026-10-08\nmemory: memory/${id}.md\nartifacts: []\nmistakes: []\n---\n## Goal\nSomething new.\n`
    a.write('tasks/T-20261008-xx-1-brand-new.md', text('T-20261008-xx-1'))
    const r = await a.run(['sync'])
    expect(r.code).toBe(3)
    expect(r.out).toContain('Initials: sz')
    expect(r.out).toContain('"xx"')
    expect(a.has('tasks/T-20261008-xx-1-brand-new.md')).toBe(true)
    expect(await team.ws.sqlFiles('demo').exists('tasks/T-20261008-xx-1-brand-new.md')).toBe(false)
    // fixing it: the right code
    a.remove('tasks/T-20261008-xx-1-brand-new.md')
    a.write('tasks/T-20261008-sz-9-brand-new.md', text('T-20261008-sz-9'))
    const ok = await a.run(['sync'])
    expect(ok.code, ok.err + ok.out).toBe(0)
    expect(await team.ws.sqlFiles('demo').exists('tasks/T-20261008-sz-9-brand-new.md')).toBe(true)
    expect((await a.run(['sync'])).code).toBe(0)
  })

  it('creates a new card it has already claimed, and its memory, in one sync', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    const id = 'T-20261008-sz-7'
    a.write(`tasks/${id}-my-card.md`, `---\nid: ${id}\ntitle: My card\nstatus: in progress\nclaimed_by: whatever/sz\nclaimed_at: 2026-10-08T10:00:00Z\ntags: [api]\nupdated: 2026-10-08\nmemory: memory/${id}.md\nartifacts: []\nmistakes: []\n---\n## Goal\nMine.\n`)
    a.write(`memory/${id}.md`, memory(id, '## Done\nStarted.\n'))
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    const doc = await serverDoc(team, `tasks/${id}-my-card.md`)
    expect(doc.data.claimed_by).toBe('claude-code/sz')
    expect(doc.data.status).toBe('in progress')
    expect(await team.ws.sqlFiles('demo').readText(`memory/${id}.md`)).toContain('Started.')
  })

  it('creates a subtask under a parent it holds', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    await a.run(['take', T1])
    const id = `${T1}.1`
    a.write(`tasks/${id}-child.md`, `---\nid: ${id}\ntitle: Child\nparent: ${T1}\nstatus: open\nclaimed_by:\nclaimed_at:\ntags: [auth]\nupdated: 2026-10-08\nmemory:\nartifacts: []\nmistakes: []\n---\n## Goal\nA part.\n`)
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    expect(await team.ws.sqlFiles('demo').exists(`tasks/${id}-child.md`)).toBe(true)
  })

  it('creates a new card and its new subtask in one sync, the parent first', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    const parent = 'T-20261008-sz-8'
    const child = `${parent}.1`
    const card = (id: string, extra: string) => `---\nid: ${id}\ntitle: Card ${id}\n${extra}status: open\nclaimed_by:\nclaimed_at:\ntags: [api]\nupdated: 2026-10-08\nmemory:\nartifacts: []\nmistakes: []\n---\n## Goal\nx\n`
    a.write(`tasks/${child}-child.md`, card(child, `parent: ${parent}\n`))
    a.write(`tasks/${parent}-parent.md`, card(parent, ''))
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    const server = team.ws.sqlFiles('demo')
    expect(await server.exists(`tasks/${parent}-parent.md`)).toBe(true)
    expect(await server.exists(`tasks/${child}-child.md`)).toBe(true)
  })
})
