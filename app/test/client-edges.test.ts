// Corners of the sync: folders that already have files, deletions, expired locks, notes bookkeeping, mistakes.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DiskFiles } from '../src/core/disk-files'
import { parseDoc } from '../src/core/parse'
import { allFiles } from '../src/sql/transfer'
import { T1, T3, makeFolder, serveTeam } from './client-helpers'

const t1 = `tasks/${T1}-fix-login-redirect.md`
const memory = (id: string, body: string) => `---\ntask: ${id}\nagent: claude-code\nupdated: 2026-10-08\ncommit:\n---\n${body}`

describe('a folder that already has files', () => {
  it('takes the server\'s copy of a file that differs, saves its own, and sends nothing of what already matched', async () => {
    const { team, http } = await serveTeam()
    const server = team.ws.sqlFiles('demo')
    const f = await makeFolder(http, team.sz)
    // the folder starts as a copy of the project, with one file changed and one extra
    for (const p of await allFiles(server)) {
      fs.mkdirSync(path.dirname(path.join(f.reg, p)), { recursive: true })
      fs.writeFileSync(path.join(f.reg, p), Buffer.from(await server.readBytes(p)))
    }
    fs.writeFileSync(path.join(f.reg, 'artifacts', 'index'), '# changed by hand\n')
    f.write('artifacts/extra.txt', 'extra')
    f.edit(t1, '## Goal', '## Goal\nOlder local edit.')
    const rev = await server.currentRev()
    const r = await f.run(['sync'])
    // the generated file is simply the server's; the edited task is a conflict; the extra file goes up
    expect(r.code).toBe(3)
    expect(r.out).toContain('here before this folder was first synced')
    expect(f.read('artifacts/index')).not.toContain('by hand')
    expect(f.read(t1)).not.toContain('Older local edit.')
    expect(await server.exists('artifacts/extra.txt')).toBe(true)
    expect(await server.currentRev()).toBeGreaterThan(rev)
    expect(f.has('.conflicts')).toBe(true)
  })
})

describe('deleting', () => {
  it('sends the deletion of an artifact or a memory file, and puts back a card file that was deleted', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['take', T1])
    a.write('artifacts/gone.txt', 'soon')
    a.write(`memory/${T1}.md`, memory(T1, '## Done\nx\n'))
    expect((await a.run(['sync'])).code).toBe(0)
    a.remove('artifacts/gone.txt')
    a.remove(`memory/${T1}.md`)
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    const server = team.ws.sqlFiles('demo')
    expect(await server.exists('artifacts/gone.txt')).toBe(false)
    expect(await server.exists(`memory/${T1}.md`)).toBe(false)
    // a card is never deleted
    const before = a.read(t1)
    a.remove(t1)
    const gone = await a.run(['sync'])
    expect(gone.code).toBe(3)
    expect(gone.out).toContain('cannot be deleted')
    expect(a.read(t1)).toBe(before)
    expect(await server.exists(t1)).toBe(true)
  })

  it('removes a file here that someone removed there', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    a.write('artifacts/shared/one.txt', '1')
    await a.run(['sync'])
    await b.run(['sync'])
    expect(b.has('artifacts/shared/one.txt')).toBe(true)
    a.remove('artifacts/shared')
    await a.run(['sync'])
    await b.run(['sync'])
    expect(b.has('artifacts/shared/one.txt')).toBe(false)
    expect(b.has('artifacts/shared')).toBe(false)
    expect(b.has('artifacts')).toBe(true)
  })
})

describe('an expired lock', () => {
  it('can be taken over by editing the file, and the takeover note comes with the card', async () => {
    const clock = { t: Date.now() }
    const { team, http } = await serveTeam({ now: () => clock.t })
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['take', T1])
    await b.run(['sync'])
    // too soon: refused
    b.edit(t1, /claimed_by:.*/, 'claimed_by: me/ak')
    expect((await b.run(['sync'])).code).toBe(3)
    expect(b.read(t1)).toContain('claude-code/sz')
    // five hours later
    clock.t += 5 * 3_600_000
    b.edit(t1, /claimed_by:.*/, 'claimed_by: me/ak')
    const r = await b.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    expect(parseDoc(await team.ws.sqlFiles('demo').readText(t1)).data.claimed_by).toBe('codex/ak')
    expect(await team.ws.sqlFiles('demo').readText(`memory/${T1}.md`)).toContain('Took over from claude-code/sz')
    expect(b.read(`memory/${T1}.md`)).toContain('Took over from claude-code/sz')
  })

  it('refuses, plainly, a memory edit that raced with the takeover note, and keeps the attempt', async () => {
    const clock = { t: Date.now() }
    const { team, http } = await serveTeam({ now: () => clock.t })
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['take', T1])
    a.write(`memory/${T1}.md`, memory(T1, '## Done\nFirst agent.\n'))
    await a.run(['sync'])
    await b.run(['sync'])
    clock.t += 5 * 3_600_000
    b.edit(t1, /claimed_by:.*/, 'claimed_by: me/ak')
    b.edit(`memory/${T1}.md`, 'First agent.', 'First agent.\nSecond agent continues.')
    const r = await b.run(['sync'])
    expect(r.code).toBe(3)
    expect(r.out).toContain(`memory/${T1}.md`)
    // the card was taken; only the memory edit is saved aside
    expect(parseDoc(await team.ws.sqlFiles('demo').readText(t1)).data.claimed_by).toBe('codex/ak')
    const saved = [...r.out.matchAll(/\.register\/(\.conflicts\/memory\/[^;\s]+)/g)][0]![1]!
    expect(b.read(saved)).toContain('Second agent continues.')
    expect(b.read(`memory/${T1}.md`)).toContain('Took over from')
  })
})

describe('notes', () => {
  it('lists refusals until they are read, clears one when the same file is later sent, and can be cleared by command', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['take', T1])
    await b.run(['sync'])
    b.edit(t1, '## Goal', '## Goal\nNo.')
    expect((await b.run(['sync'])).code).toBe(3)
    expect(b.read('SYNC-NOTES.md')).toContain(T1)
    // a quiet sync later does not forget it
    const again = await b.run(['sync'])
    expect(again.code).toBe(0)
    expect(b.has('SYNC-NOTES.md')).toBe(true)
    expect((await b.run(['conflicts'])).out).toContain('held by claude-code/sz')
    expect((await b.run(['status'])).out).toContain('Open notes: 1')
    expect((await b.run(['conflicts', '--clear'])).out).toContain('Cleared 1 note')
    expect(b.has('SYNC-NOTES.md')).toBe(false)
    expect(b.has('.conflicts')).toBe(true)
    // after a release the same file can be sent, and a stale note goes away on its own
    b.edit(t1, '## Goal', '## Goal\nNo, really.')
    await b.run(['sync'])
    await a.run(['release', T1])
    await b.run(['take', T1])
    b.edit(t1, '## Goal', '## Goal\nYes.')
    expect((await b.run(['sync'])).code).toBe(0)
    expect(b.has('SYNC-NOTES.md')).toBe(false)
  })

  it('the notes file and the conflicts folder do not trip the health check, and the server never sees them', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['take', T1])
    await b.run(['sync'])
    b.edit(t1, '## Goal', '## Goal\nNo.')
    await b.run(['sync'])
    expect(b.has('SYNC-NOTES.md') && b.has('.conflicts')).toBe(true)
    const files = await allFiles(team.ws.sqlFiles('demo'))
    expect(files.filter((p) => p.includes('conflicts') || p.includes('SYNC-NOTES') || p.includes('.link'))).toEqual([])
    const local = (await allFiles(new DiskFiles(b.reg))).filter((p) => !p.startsWith('.') && p !== 'SYNC-NOTES.md')
    expect(local).toEqual(files)
  })
})

describe('mistakes and sprints written by hand', () => {
  it('sends a new mistake file, tied to its card, and the card\'s link to it, together', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['take', T1])
    const id = 'M-20261008-sz-5'
    a.write(`mistakes/${id}-wrong-env.md`, `---\nid: ${id}\ntask: ${T1}\ntags: [docs]\ndate: 2026-10-08\nstatus: active\nsuperseded_by:\npromoted_to:\n---\n## What happened\nWrong env.\n\n## Rule for next time\nCheck the environment first.\n`)
    a.edit(t1, 'mistakes: []', `mistakes: [mistakes/${id}-wrong-env.md]`)
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    const server = team.ws.sqlFiles('demo')
    expect(await server.exists(`mistakes/${id}-wrong-env.md`)).toBe(true)
    expect(await server.readText('mistakes/index')).toContain(id)
    // and the next card tagged docs comes with the new rule
    const next = await a.run(['take', T3])
    expect(next.out).toContain('Check the environment first.')
  })
})
