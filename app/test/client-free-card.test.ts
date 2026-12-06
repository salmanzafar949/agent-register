// What the client does with honest work on a card nobody holds: a file-only agent that claimed, worked, emptied the claim
// and synced once at the end. See the block in AGENTS-BLOCK.md and SPEC.md, "Running with a server".
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDoc } from '../src/core/parse'
import { cardFile, taskPath } from './cards-helpers'
import { T1, T2, makeFolder, serveTeam } from './client-helpers'

const t1 = `tasks/${T1}-fix-login-redirect.md`
const m1 = `memory/${T1}.md`
const memory = (id: string, body: string) => `---\ntask: ${id}\nagent: claude-code\nupdated: 2026-10-08\ncommit:\n---\n${body}`

const serverDoc = async (team: any, p: string) => parseDoc(await team.ws.sqlFiles('demo').readText(p))
const events = async (team: any, task = T1) =>
  (await team.db.all('SELECT type, actor, task FROM events WHERE project = ? AND task = ? ORDER BY id', ['demo', task])) as { type: string; actor: string; task: string }[]
const conflictFiles = (f: { reg: string }): string[] => {
  const dir = path.join(f.reg, '.conflicts')
  if (!fs.existsSync(dir)) return []
  const out: string[] = []
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : out.push(path.join(d, e.name)) }
  walk(dir)
  return out
}

/** What the block says, with no tool: claim in the file, work, and (at the end) empty the claim and say done. */
function claimInFile(f: any, task = t1): void {
  f.edit(task, /claimed_by:.*/, 'claimed_by: some-model/sz')
  f.edit(task, /claimed_at:.*/, 'claimed_at: 2026-10-08T09:00:00Z')
  f.write(task, f.read(task).replace(/status: open/, 'status: in progress'))
}
function finishInFile(f: any, task = t1): void {
  f.edit(task, /claimed_by:.*/, 'claimed_by:')
  f.edit(task, /claimed_at:.*/, 'claimed_at:')
  f.edit(task, 'status: in progress', 'status: done')
}

describe('honest work on a free card, sent in one sync at the end', () => {
  it('takes the card, sends the task and memory, and releases it, as the real person', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    expect((await a.run(['sync'])).code).toBe(0)
    claimInFile(a)
    a.write(m1, memory(T1, '## Done\nFixed the redirect.\n'))
    finishInFile(a)
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    expect(r.out).toContain(`Took ${T1}, sent your changes and released it.`)
    const doc = await serverDoc(team, t1)
    expect(doc.data.status).toBe('done')
    expect(String(doc.data.claimed_by ?? '')).toBe('')
    expect(await team.ws.sqlFiles('demo').readText(m1)).toContain('Fixed the redirect.')
    const log = await events(team)
    const types = log.map((e) => e.type)
    for (const t of ['claimed', 'changed', 'memory', 'released']) expect(types, JSON.stringify(log)).toContain(t)
    expect(types.indexOf('claimed')).toBeLessThan(types.indexOf('released'))
    expect(log.filter((e) => e.type === 'claimed' || e.type === 'released').every((e) => e.actor === 'claude-code/sz')).toBe(true)
    expect(a.has('SYNC-NOTES.md')).toBe(false)
    expect(conflictFiles(a)).toEqual([])
    expect(a.read(t1)).toContain('status: done')
  })

  it('also covers a change to the memory file alone', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    a.write(m1, memory(T1, '## Done\nJust a note.\n'))
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    const doc = await serverDoc(team, t1)
    expect(String(doc.data.claimed_by ?? '')).toBe('')
    expect(doc.data.status).toBe('open')
    expect(await team.ws.sqlFiles('demo').readText(m1)).toContain('Just a note.')
  })

  it('keeps holding the card when the file still carries a claim', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    claimInFile(a)
    a.write(m1, memory(T1, '## Done\nHalf way.\n'))
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    const doc = await serverDoc(team, t1)
    expect(doc.data.claimed_by).toBe('claude-code/sz')
    expect(doc.data.status).toBe('in progress')
    expect(await team.ws.sqlFiles('demo').readText(m1)).toContain('Half way.')
  })

  it('gives one of two folders the card and the other the restore, its attempt saved, and a note naming the holder', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['sync'])
    await b.run(['sync'])
    for (const f of [a, b]) {
      claimInFile(f)
      f.write(m1, memory(T1, `## Done\nWork by ${f.who.person.code}.\n`))
    }
    const first = await a.run(['sync'])
    expect(first.code, first.err + first.out).toBe(0)
    const second = await b.run(['sync'])
    expect(second.code).toBe(3)
    expect(second.out).toContain('claude-code/sz')
    expect(b.read(t1)).toContain('claimed_by: claude-code/sz')
    expect(conflictFiles(b).some((p) => p.includes(`${T1}-fix-login-redirect.md.`))).toBe(true)
    expect(b.read('SYNC-NOTES.md')).toContain('claude-code/sz')
    expect((await serverDoc(team, t1)).data.claimed_by).toBe('claude-code/sz')
    expect(await team.ws.sqlFiles('demo').readText(m1)).toContain(`Work by ${team.sz.person.code}.`)
    expect(b.read(m1)).toContain(`Work by ${team.sz.person.code}.`)
  })

  it('lets exactly one of two folders finish the same card when both emptied their claims', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['sync'])
    await b.run(['sync'])
    for (const f of [a, b]) { claimInFile(f); f.write(m1, memory(T1, `## Done\nWork by ${f.who.person.code}.\n`)); finishInFile(f) }
    expect((await a.run(['sync'])).code).toBe(0)
    const second = await b.run(['sync'])
    expect(second.code).toBe(3)
    expect(conflictFiles(b).length).toBeGreaterThan(0)
    expect(b.has('SYNC-NOTES.md')).toBe(true)
    expect(await team.ws.sqlFiles('demo').readText(m1)).toContain(`Work by ${team.sz.person.code}.`)
    expect(await team.ws.sqlFiles('demo').readText(m1)).not.toContain(`Work by ${team.ak.person.code}.`)
  })

  it('takes over a card whose lock expired, notes it, and sends the work on top of the note', async () => {
    const clock = { t: Date.now() }
    const { team, http } = await serveTeam({ now: () => clock.t })
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['take', T1])
    a.write(m1, memory(T1, '## Done\nFirst agent.\n'))
    await a.run(['sync'])
    await b.run(['sync'])
    clock.t += 5 * 3_600_000
    claimInFile(b)
    b.edit(m1, 'First agent.', 'First agent.\nSecond agent finished it.')
    finishInFile(b)
    const r = await b.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    const server = await team.ws.sqlFiles('demo').readText(m1)
    expect(server).toContain('Took over from claude-code/sz')
    expect(server).toContain('Second agent finished it.')
    expect(b.read(m1)).toContain('Took over from claude-code/sz')
    const doc = await serverDoc(team, t1)
    expect(doc.data.status).toBe('done')
    expect(String(doc.data.claimed_by ?? '')).toBe('')
  })

  it('takes over an expired card that had no memory file yet, with new memory written', async () => {
    const clock = { t: Date.now() }
    const { team, http } = await serveTeam({ now: () => clock.t })
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['take', T1])
    await b.run(['sync'])
    clock.t += 5 * 3_600_000
    claimInFile(b)
    b.write(m1, memory(T1, '## Done\nSecond agent finished it.\n'))
    finishInFile(b)
    const r = await b.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    const server = await team.ws.sqlFiles('demo').readText(m1)
    expect(server).toContain('Took over from claude-code/sz')
    expect(server).toContain('Second agent finished it.')
  })

  it('does not take a card that is done, and says why', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['sync'])
    await b.run(['sync'])
    await a.run(['take', T1])
    await a.run(['release', T1, '--status', 'done'])
    b.write(m1, memory(T1, '## Done\nToo late.\n'))
    const r = await b.run(['sync'])
    expect(r.code).toBe(3)
    expect(r.out).toMatch(/is done, so it cannot be taken/)
    expect((await events(team)).filter((e) => e.actor.startsWith('codex')).length).toBe(0)
    expect(b.has(m1)).toBe(false)
    expect(conflictFiles(b).length).toBe(1)
    expect(await team.ws.sqlFiles('demo').exists(m1)).toBe(false)
  })

  it('does not take a card blocked through its parent, and says why', async () => {
    const { team, http } = await serveTeam()
    const sub = `${T1}.1`
    const files = team.ws.sqlFiles('demo')
    await files.write(taskPath(sub, 'Sub'), cardFile({ id: sub, parent: T1, title: 'Sub' }))
    await files.write(t1, (await files.readText(t1)).replace('status: open', 'status: blocked'))
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    expect((await b.run(['sync'])).code).toBe(0)
    b.write(`memory/${sub}.md`, memory(sub, '## Done\nTried.\n'))
    const r = await b.run(['sync'])
    expect(r.code).toBe(3)
    expect(r.out).toMatch(/blocked because its parent/)
    expect((await events(team, sub)).length).toBe(0)
  })

  it('still refuses, as before, a change to a card someone else holds', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['take', T1])
    await b.run(['sync'])
    b.write(m1, memory(T1, '## Done\nNot mine.\n'))
    b.edit(t1, '## Goal', '## Goal\nNo.')
    const r = await b.run(['sync'])
    expect(r.code).toBe(3)
    expect(r.out).toContain(`${T1} is held by claude-code/sz, so only they may change`)
    expect(r.out).not.toMatch(/Took/)
    expect((await serverDoc(team, t1)).data.claimed_by).toBe('claude-code/sz')
    expect(await team.ws.sqlFiles('demo').exists(m1)).toBe(false)
    expect((await events(team)).filter((e) => e.actor.startsWith('codex')).length).toBe(0)
  })

  it('never pushes or takes anything for index and history edits', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    const rev = await team.ws.sqlFiles('demo').currentRev()
    a.edit('tasks/index', new RegExp(`(- ${T1} \\|.*?\\|) open`), '$1 done')
    const hist = fs.readdirSync(path.join(a.reg, 'history'))
    if (hist.length) fs.appendFileSync(path.join(a.reg, 'history', hist[0]!), 'forged\n')
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    expect(await team.ws.sqlFiles('demo').currentRev()).toBe(rev)
    expect(r.out).not.toMatch(/Took/)
    expect(await events(team)).toEqual([])
    expect(T2).toBeTruthy()
  })
})
