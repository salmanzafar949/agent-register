// Learnings through the sync client, against a real server, with two people.
import { describe, expect, it, vi } from 'vitest'
import { CONTENTS_HEADER } from '../src/core/write'
import { learningFile } from './cards-helpers'
import { T1, makeFolder, serveTeam } from './client-helpers'

vi.setConfig({ testTimeout: 60_000 })

const [A, B] = ['L-20261206-sz-1', 'L-20261210-ak-1']
const pA = `learnings/${A}-tokens.md`
const pB = `learnings/${B}-tokens.md`
const textA = learningFile(A, T1, ['auth'], 'Tokens rotate hourly.')
const textB = learningFile(B, T1, ['auth'], 'Tokens rotate every 15 minutes.', [A], '2026-12-10')

async function two() {
  const { team, http } = await serveTeam()
  const sz = await makeFolder(http, team.sz, { agent: 'claude-code' })
  const ak = await makeFolder(http, team.ak, { agent: 'codex' })
  await sz.run(['sync'])
  await ak.run(['sync'])
  const server = team.ws.sqlFiles('demo')
  const events = () => team.db.all<{ id: number; actor: string; type: string; task: string }>('SELECT id, actor, type, task FROM events WHERE project = ? ORDER BY id', ['demo'])
  return { team, sz, ak, server, events }
}

describe('learnings and the sync client', () => {
  it('a learning written in one folder reaches the other, with its index line and its topic', async () => {
    const { sz, ak, server } = await two()
    sz.write(pA, textA)
    const r = await sz.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    expect(await server.readText(pA)).toBe(textA)
    expect((await ak.run(['sync'])).code).toBe(0)
    for (const f of [sz, ak]) {
      expect(f.read(pA)).toBe(textA)
      expect(f.read('learnings/index')).toContain(`- ${A} | Tokens rotate hourly. | active [auth] | 2026-12-06 | ${pA}\n`)
      expect(f.read('index')).toBe(`${CONTENTS_HEADER}- auth\n`)
      expect(f.has('SYNC-NOTES.md')).toBe(false)
    }
  })

  it('a contents page made in the folder is left alone while the server has none', async () => {
    const { sz, server } = await two()
    expect(await server.exists('index')).toBe(false)
    sz.write('index', '# Ours\n\n## Topics\n')
    expect((await sz.run(['sync'])).code).toBe(0)
    expect(sz.read('index')).toBe('# Ours\n\n## Topics\n')
    expect(await server.exists('index')).toBe(false)
    // Once the server has a page, the server's is the one every folder holds.
    sz.write(pA, textA)
    await sz.run(['sync'])
    await sz.run(['sync'])
    expect(sz.read('index')).toBe(await server.readText('index'))
  })

  it('a hand edit to learnings/index or the contents page is put back at the next sync', async () => {
    const { sz, server } = await two()
    sz.write(pA, textA)
    await sz.run(['sync'])
    sz.write('learnings/index', 'mine now\n')
    sz.write('index', '# Scribbled\n')
    expect((await sz.run(['sync'])).code).toBe(0)
    expect(sz.read('learnings/index')).toBe(await server.readText('learnings/index'))
    expect(sz.read('index')).toBe(`${CONTENTS_HEADER}- auth\n`)
    expect(await server.readText('index')).toBe(`${CONTENTS_HEADER}- auth\n`)
  })

  it("changing someone else's learning is refused, put back, saved aside and explained", async () => {
    const { sz, ak, server } = await two()
    sz.write(pA, textA)
    await sz.run(['sync'])
    await ak.run(['sync'])
    ak.write(pA, textA.replace('hourly', 'never'))
    await ak.run(['sync'])
    expect(ak.read(pA)).toBe(textA)
    expect(await server.readText(pA)).toBe(textA)
    const notes = ak.read('SYNC-NOTES.md')
    expect(notes).toContain(pA)
    expect(notes).toMatch(/Only its author changes or deletes a learning/)
    expect(notes).toMatch(new RegExp(`supersedes: \\[${A}\\]`))
    expect(ak.has('.conflicts')).toBe(true)
    // Deleting it is refused the same way, and the file comes back.
    ak.remove(pA)
    await ak.run(['sync'])
    expect(ak.read(pA)).toBe(textA)
    expect(await server.readText(pA)).toBe(textA)
  })

  it('superseding works across folders, and the author\'s own file never changes', async () => {
    const { sz, ak, server } = await two()
    sz.write(pA, textA)
    await sz.run(['sync'])
    await ak.run(['sync'])
    ak.write(pB, textB)
    const r = await ak.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    expect((await sz.run(['sync'])).code).toBe(0)
    for (const f of [sz, ak]) {
      expect(f.read(pA)).toBe(textA)
      expect(f.read(pB)).toBe(textB)
      const index = f.read('learnings/index')
      expect(index).toContain(`- ${A} | Tokens rotate hourly. | superseded [auth] |`)
      expect(index).toContain(`- ${B} | Tokens rotate every 15 minutes. | active [auth] supersedes ${A} |`)
      expect(index).toBe(await server.readText('learnings/index'))
    }
  })

  it('two people adding a first learning with the same new topic at the same moment both land, and the topic is listed once', async () => {
    const { sz, ak, server, events } = await two()
    const before = await events()
    const mine = 'learnings/L-20261206-sz-7-invoices.md'
    const theirs = 'learnings/L-20261206-ak-7-refunds.md'
    sz.write(mine, learningFile('L-20261206-sz-7', T1, ['billing'], 'Invoices are numbered per customer.'))
    ak.write(theirs, learningFile('L-20261206-ak-7', T1, ['billing'], 'Refunds go back to the original card.'))
    const [ra, rb] = await Promise.all([sz.run(['sync']), ak.run(['sync'])])
    expect(ra.code, ra.err + ra.out).toBe(0)
    expect(rb.code, rb.err + rb.out).toBe(0)
    await sz.run(['sync'])
    await ak.run(['sync'])
    expect(await server.exists(mine)).toBe(true)
    expect(await server.exists(theirs)).toBe(true)
    const index = await server.readText('learnings/index')
    expect(index.split('\n').filter((l) => l.startsWith('- L-20261206-')).length).toBe(2)
    expect(await server.readText('index')).toBe(`${CONTENTS_HEADER}- billing\n`)
    for (const f of [sz, ak]) {
      expect(f.has(mine) && f.has(theirs)).toBe(true)
      expect(f.read('learnings/index')).toBe(index)
      expect(f.read('index')).toBe(`${CONTENTS_HEADER}- billing\n`)
      expect(f.has('SYNC-NOTES.md')).toBe(false)
    }
    // The event log, read afterwards: nothing repeated, and nothing recorded against a card for a learning.
    const after = await events()
    expect(new Set(after.map((e) => e.id)).size).toBe(after.length)
    expect(after.slice(before.length).filter((e) => e.task === T1)).toEqual([])
  })
})
