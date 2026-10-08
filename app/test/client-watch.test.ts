// `register sync --watch`.
import { describe, expect, it } from 'vitest'
import { parseDoc } from '../src/core/parse'
import { T1, T2, listen, makeFolder, serveTeam, startWatch, waitFor } from './client-helpers'

const t1 = `tasks/${T1}-fix-login-redirect.md`
const t2 = `tasks/${T2}-add-search-endpoint.md`

describe('sync --watch', () => {
  it('shows another person\'s change in the folder within about two seconds', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    const w = await startWatch(b, [], { agent: 'codex' })
    try {
      expect(b.has(t1)).toBe(true)
      const start = Date.now()
      expect((await a.run(['take', T1])).code).toBe(0)
      const took = await waitFor('the claim to reach the folder', () => b.read(t1).includes('claimed_by: claude-code/sz'), 4000)
      expect(Date.now() - start).toBeLessThan(2500)
      expect(took).toBeLessThan(2500)
      // and the index file that came with it
      expect(b.read('tasks/index')).toContain('in progress (claude-code/sz)')
    } finally {
      expect(await w.stop()).toBe(0)
    }
  })

  it('sends a local edit within about two seconds, including a claim made by hand', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const w = await startWatch(a, [], { agent: 'claude-code' })
    try {
      const server = team.ws.sqlFiles('demo')
      a.write('artifacts/notes.txt', 'hello')
      const sent = await waitFor('the artifact to reach the server', async () => (await server.exists('artifacts/notes.txt')), 4000)
      expect(sent).toBeLessThan(2500)
      a.edit(t2, /claimed_by:.*/, 'claimed_by: me/sz')
      a.edit(t2, 'status: open', 'status: in progress')
      const claimed = await waitFor('the claim to be taken', async () => parseDoc(await server.readText(t2)).data.claimed_by === 'claude-code/sz', 4000)
      expect(claimed).toBeLessThan(2500)
      await waitFor('the folder to show the real name', () => a.read(t2).includes('claimed_by: claude-code/sz'), 3000)
    } finally {
      await w.stop()
    }
  })

  it('refreshes the locks it holds while it runs', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['take', T1])
    const server = team.ws.sqlFiles('demo')
    const at = async () => String(parseDoc(await server.readText(t1)).data.claimed_at)
    const before = await at()
    await new Promise((r) => setTimeout(r, 1100))
    const w = await startWatch(a, ['--refresh-every', '1'], { agent: 'claude-code' })
    try {
      await waitFor('the lock to be refreshed', async () => (await at()) !== before, 5000)
      await waitFor('the refreshed file to reach the folder', () => parseDoc(a.read(t1)).data.claimed_at !== before, 3000)
      // The line is printed after the refresh lands, so wait for it rather than look once.
      await waitFor('the watch to say so', () => w.out.join('\n').includes(`Refreshed the lock on ${T1}`), 3000)
    } finally {
      await w.stop()
    }
  })

  it('recovers when the connection drops and the server comes back', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    const w = await startWatch(b, ['--interval', '1'], { agent: 'codex' })
    const port = Number(new URL(http.url).port)
    try {
      await http.close()
      await waitFor('the watch to notice', () => w.out.some((l) => l.startsWith('Offline')), 8000)
      b.write('artifacts/while-down.txt', 'edited while the server was away')
      await new Promise((r) => setTimeout(r, 600))
      await listen(team, port)
      await a.run(['take', T1])
      const back = await waitFor('the folder to catch up', () => b.read(t1).includes('claimed_by: claude-code/sz'), 12_000)
      expect(back).toBeLessThan(12_000)
      await waitFor('the offline edit to be sent', async () => team.ws.sqlFiles('demo').exists('artifacts/while-down.txt'), 6000)
      await waitFor('the watch to say it is back', () => w.out.some((l) => l.startsWith('Back online')), 4000)
    } finally {
      await w.stop()
    }
  })

  it('stops at once when told to', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz)
    const w = await startWatch(a)
    const start = Date.now()
    expect(await w.stop()).toBe(0)
    expect(Date.now() - start).toBeLessThan(1500)
  })

  it('can run for several folders at once without them getting in each other\'s way', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    const c = await makeFolder(http, team.sz, { agent: 'cursor' })
    const ws = await Promise.all([startWatch(a, [], { agent: 'claude-code' }), startWatch(b, [], { agent: 'codex' }), startWatch(c, [], { agent: 'cursor' })])
    try {
      a.write('artifacts/from-a.txt', 'a')
      b.write('artifacts/from-b.txt', 'b')
      for (const f of [a, b, c]) {
        await waitFor('every folder to have both files', () => f.has('artifacts/from-a.txt') && f.has('artifacts/from-b.txt'), 6000)
      }
    } finally {
      for (const w of ws) await w.stop()
    }
  })
})
