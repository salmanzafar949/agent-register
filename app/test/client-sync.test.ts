// The sync client against a real server: first sync, convergence, and what a file-only agent can do.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DiskFiles } from '../src/core/disk-files'
import { checkHealth } from '../src/core/health'
import { loadRegister } from '../src/core/register'
import { search } from '../src/core/search'
import { buildBoard } from '../src/core/board'
import { allFiles } from '../src/sql/transfer'
import { T1, T2, makeFolder, serveTeam } from './client-helpers'

const NOW = new Date()

describe('first sync of an empty folder', () => {
  it('gives exactly the files the server has, bytes and paths, and a register core can read without new warnings', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz)
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    expect(r.out).toContain('In sync')
    const server = team.ws.sqlFiles('demo')
    const serverPaths = await allFiles(server)
    const local = new DiskFiles(a.reg)
    const localPaths = (await allFiles(local)).filter((p) => !p.startsWith('.'))
    expect(localPaths).toEqual(serverPaths)
    for (const p of serverPaths) expect(Buffer.from(await local.readBytes(p)).equals(Buffer.from(await server.readBytes(p))), p).toBe(true)
    // modified times follow the server's change time
    for (const p of serverPaths.slice(0, 5)) expect(Math.abs((await local.stat(p))!.mtimeMs - (await server.stat(p))!.mtimeMs)).toBeLessThan(5)
    const mine = await checkHealth(await loadRegister(local), { now: NOW })
    const theirs = await checkHealth(await loadRegister(server), { now: NOW })
    expect(mine).toEqual(theirs)
    expect(mine).toEqual([])
  })

  it('ignores its own files (the link, the conflicts folder, the notes file) everywhere a register is read', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz)
    await a.run(['sync'])
    a.write('.conflicts/tasks/x.md.20261008T000000Z', '---\nid: nope\n---\n')
    a.write('SYNC-NOTES.md', '# notes mention T-20261008-sz-1 and a zebra\n')
    expect(a.has('.link.json')).toBe(true)
    const local = new DiskFiles(a.reg)
    const reg = await loadRegister(local)
    expect(reg.tasks.map((t) => t.id).sort()).toEqual(['T-20261008-sz-1', 'T-20261008-sz-2', 'T-20261008-sz-3'])
    expect(await checkHealth(reg, { now: NOW })).toEqual([])
    expect(await search(reg, 'zebra')).toEqual([])
    expect(await search(reg, 'nope')).toEqual([])
    expect(buildBoard(reg).columns.flatMap((c) => c.cards).length).toBe(3)
    // a sync neither sends them nor touches them
    const before = team.ws.sqlFiles('demo')
    const rev = await before.currentRev()
    const r = await a.run(['sync'])
    expect(r.code).toBe(0)
    expect(await before.currentRev()).toBe(rev)
    expect(a.has('SYNC-NOTES.md')).toBe(true)
    expect(a.has('.conflicts/tasks/x.md.20261008T000000Z')).toBe(true)
  })
})

describe('two people on one project', () => {
  it('converge after edits on both sides to different cards', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['sync'])
    await b.run(['sync'])
    const t1 = `tasks/${T1}-fix-login-redirect.md`
    const t2 = `tasks/${T2}-add-search-endpoint.md`
    // A takes card 1 by the command and writes a note; B takes card 2 by editing the file.
    expect((await a.run(['take', T1])).code).toBe(0)
    a.write(`memory/${T1}.md`, `---\ntask: ${T1}\nagent: claude-code\nupdated: 2026-10-08\ncommit:\n---\n## Done\nStarted.\n`)
    b.edit(t2, 'claimed_by:', 'claimed_by: codex/ak')
    b.edit(t2, 'status: open', 'status: in progress')
    const ra = await a.run(['sync'])
    const rb = await b.run(['sync'])
    expect(ra.code, ra.err + ra.out).toBe(0)
    expect(rb.code, rb.err + rb.out).toBe(0)
    await a.run(['sync'])
    await b.run(['sync'])
    const server = team.ws.sqlFiles('demo')
    const serverPaths = await allFiles(server)
    for (const f of [a, b]) {
      const local = new DiskFiles(f.reg)
      expect((await allFiles(local)).filter((p) => !p.startsWith('.'))).toEqual(serverPaths)
      for (const p of serverPaths) expect(Buffer.from(await local.readBytes(p)).equals(Buffer.from(await server.readBytes(p))), `${p} in ${f.root}`).toBe(true)
    }
    expect(a.read(t2)).toContain('claimed_by: codex/ak')
    expect(b.read(t1)).toContain('claimed_by: claude-code/sz')
    expect(b.has(`memory/${T1}.md`)).toBe(true)
  })
})
