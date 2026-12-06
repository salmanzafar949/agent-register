// Locks and card operations on the server: take, release, refresh and next. Each case runs on SQLite and, when
// TEST_POSTGRES_URL is set, on PostgreSQL.
import { describe, expect, it, vi } from 'vitest'
import { P, SQL_BACKENDS, addPersonTo, mistakeFile, sprintFile, taskPath, world } from './cards-helpers'

vi.setConfig({ testTimeout: 60_000 })

const id = (n: number | string) => `T-20261001-sz-${n}`
const HOURS = 3_600_000

describe.each(SQL_BACKENDS)('card operations (%s)', (backend) => {
  describe('take', () => {
    it('lets exactly one of twenty parallel callers take a card, and the others are told who holds it', async () => {
      const w = await world([{ id: id(1) }], { backend })
      const people = [w.t.sz, w.t.ak]
      for (let i = 0; i < 6; i++) people.push(await addPersonTo(w.t, `Person Number${'abcdefgh'[i]}`))
      const calls = Array.from({ length: 20 }, (_, i) => w.api(people[i % people.length]!, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: `bot${i}` }))
      const res = await Promise.all(calls)
      const ok = res.filter((r) => r.status === 200)
      const held = res.filter((r) => r.status === 409)
      expect(ok).toHaveLength(1)
      expect(held).toHaveLength(19)
      const winner = (await ok[0]!.json()).card.claimed_by as string
      const bodies = await Promise.all(held.map((r) => r.json()))
      expect(new Set(bodies.map((b) => b.held_by))).toEqual(new Set([winner]))
      for (const b of bodies) expect(b.error.code).toBe('held')
      expect(await w.read(taskPath(id(1)))).toContain(`claimed_by: ${winner}`)
      const events = await w.events()
      expect(events.filter((e) => e.type === 'claimed')).toHaveLength(1)
    })

    it('returns the card, its file paths, the revision and the matching active rules; the card becomes in progress', async () => {
      const w = await world([{ id: id(1), title: 'Fix login', tags: ['auth', 'e2e'], sprint: 'S-1' }, { id: id(2), tags: ['other'] }], {
        backend,
        extra: {
          'sprints/S-1-s.md': sprintFile('S-1'),
          'mistakes/M-1-a.md': mistakeFile('M-1', id(2), ['auth']),
          'mistakes/M-2-b.md': mistakeFile('M-2', id(2), ['e2e'], 'superseded'),
          'mistakes/M-3-c.md': mistakeFile('M-3', id(2), ['auth'], 'promoted'),
          'mistakes/M-4-d.md': mistakeFile('M-4', id(2), ['billing']),
          'mistakes/M-5-e.md': mistakeFile('M-5', id(2), ['E2E'], 'active', 'Run the test twice.'),
        },
      })
      const res = await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude-code' })
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.card).toMatchObject({
        id: id(1), title: 'Fix login', status: 'in progress', tags: ['auth', 'e2e'], sprint: 'S-1', parent: null, claimed_by: 'claude-code/sz',
        task_path: taskPath(id(1), 'Fix login'), memory_path: `memory/${id(1)}.md`, memory_exists: false,
      })
      expect(body.rev).toBe(await w.rev())
      expect(body.rules.map((r: { id: string }) => r.id)).toEqual(['M-1', 'M-5'])
      expect(body.rules[0]).toEqual({ id: 'M-1', rule: 'Always check the lock first.', tags: ['auth'], path: 'mistakes/M-1-a.md' })
      // a card with no matching tag gets no rules
      const other = await (await w.api(w.t.ak, `${P}/cards/${id(2)}/take`, { method: 'POST' })).json()
      expect(other.rules).toEqual([])
      expect(await w.read('tasks/index')).toContain(`${id(1)} | Fix login | in progress (claude-code/sz)`)
    })

    it('says who holds a card, that it is finished, blocked through its parent, or not there', async () => {
      const w = await world([
        { id: id(1), by: 'x/ak', at: new Date().toISOString() }, { id: id(2), status: 'done' }, { id: id(3), status: 'dropped' },
        { id: id(4), status: 'blocked' }, { id: `${id(4)}.1`, parent: id(4) },
      ], { backend })
      const held = await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST' })
      expect(held.status).toBe(409)
      const hb = await held.json()
      expect(hb).toMatchObject({ error: { code: 'held' }, held_by: 'x/ak' })
      expect(hb.since).toBeTruthy()
      expect(hb.expires_at).toBeTruthy()
      for (const n of [2, 3]) {
        const r = await w.api(w.t.sz, `${P}/cards/${id(n)}/take`, { method: 'POST' })
        expect(r.status).toBe(409)
        expect((await r.json()).error.code).toBe('finished')
      }
      const blocked = await w.api(w.t.sz, `${P}/cards/${id(4)}.1/take`, { method: 'POST' })
      expect(blocked.status).toBe(409)
      expect((await blocked.json()).error.code).toBe('blocked_by_parent')
      const none = await w.api(w.t.sz, `${P}/cards/${id(99)}/take`, { method: 'POST' })
      expect(none.status).toBe(404)
      expect((await none.json()).error.code).toBe('card_not_found')
      expect((await w.api(w.t.outsider, `${P}/cards/${id(1)}/take`, { method: 'POST' })).status).toBe(404)
      // nothing was written by any refusal
      expect(await w.events()).toEqual([])
    })

    it('holding a card already is a success that refreshes the lock', async () => {
      const w = await world([{ id: id(1) }], { backend })
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      const first = (await w.read(taskPath(id(1)))).match(/claimed_at: (\S+)/)![1]
      w.clock.t += 3 * HOURS
      const again = await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      expect(again.status).toBe(200)
      const second = (await w.read(taskPath(id(1)))).match(/claimed_at: (\S+)/)![1]
      expect(Date.parse(second!)).toBeGreaterThan(Date.parse(first!))
      // 3 hours later still: the refresh moved the 4 hour mark, so another caller is still told it is held
      w.clock.t += 3 * HOURS
      expect((await w.api(w.t.ak, `${P}/cards/${id(1)}/take`, { method: 'POST' })).status).toBe(409)
    })

    it('takes over an expired lock and leaves the takeover note in the memory file', async () => {
      const w = await world([{ id: id(1), by: 'old-agent/ak', at: new Date(Date.now() - 1000).toISOString(), status: 'in progress', memory: true }], { backend })
      expect((await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST' })).status).toBe(409)
      w.clock.t += 5 * HOURS
      const res = await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude-code' })
      expect(res.status).toBe(200)
      expect((await res.json()).card.claimed_by).toBe('claude-code/sz')
      const memory = await w.read(`memory/${id(1)}.md`)
      expect(memory).toMatch(/started\. Took over from old-agent\/ak, whose claim of \d{4}-\d{2}-\d{2} had expired\./)
      const events = await w.events()
      expect(events.filter((e) => e.type === 'claimed').map((e) => e.data)).toEqual([{ by: 'claude-code/sz', from: 'old-agent/ak' }])
      expect(events.map((e) => e.type)).toContain('memory')
    })

    it('does not take a card blocked through its parent, and it is available again when the parent is unblocked with no change to the subtask', async () => {
      const w = await world([{ id: id(1), status: 'blocked' }, { id: `${id(1)}.1`, parent: id(1) }], { backend })
      const child = taskPath(`${id(1)}.1`)
      const before = await w.read(child)
      expect((await w.api(w.t.sz, `${P}/cards/${id(1)}.1/take`, { method: 'POST' })).status).toBe(409)
      expect((await w.api(w.t.sz, `${P}/next`, { method: 'POST', json: { parent: id(1) } })).status).toBe(204)
      // the parent's holder unblocks it (the parent is unheld here, so the test writes it as the server would)
      const parent = taskPath(id(1))
      await w.files.write(parent, (await w.read(parent)).replace('status: blocked', 'status: open'))
      expect(await w.read(child)).toBe(before)
      const r = await w.api(w.t.sz, `${P}/next`, { method: 'POST', json: { parent: id(1) } })
      expect(r.status).toBe(200)
      expect((await r.json()).card.id).toBe(`${id(1)}.1`)
    })
  })

  describe('release and refresh', () => {
    it('lets only the holder release, optionally setting the status, and ends the subscription unless asked to keep watching', async () => {
      const w = await world([{ id: id(1) }, { id: id(2) }], { backend })
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      const stranger = await w.api(w.t.ak, `${P}/cards/${id(1)}/release`, { method: 'POST', agent: 'a' })
      expect(stranger.status).toBe(403)
      expect(await stranger.json()).toMatchObject({ error: { code: 'not_holder' }, task: id(1), holder: 'a/sz' })
      const other = await w.api(w.t.sz, `${P}/cards/${id(1)}/release`, { method: 'POST', agent: 'b' })
      expect(other.status).toBe(403)
      const bad = await w.api(w.t.sz, `${P}/cards/${id(1)}/release`, { method: 'POST', agent: 'a', json: { status: 'finished-ish' } })
      expect(bad.status).toBe(422)
      const ok = await w.api(w.t.sz, `${P}/cards/${id(1)}/release`, { method: 'POST', agent: 'a', json: { status: 'in review' } })
      expect(ok.status).toBe(200)
      expect((await ok.json()).card).toMatchObject({ status: 'in review', claimed_by: null })
      expect((await w.t.db.all('SELECT 1 FROM subscriptions WHERE task = ?', [id(1)]))).toHaveLength(0)
      // keep_watching stays subscribed
      await w.api(w.t.sz, `${P}/cards/${id(2)}/take`, { method: 'POST', agent: 'a' })
      await w.api(w.t.sz, `${P}/cards/${id(2)}/release`, { method: 'POST', agent: 'a', json: { keep_watching: true } })
      expect((await w.t.db.all('SELECT 1 FROM subscriptions WHERE task = ?', [id(2)]))).toHaveLength(1)
      const unheld = await w.api(w.t.sz, `${P}/cards/${id(2)}/release`, { method: 'POST', agent: 'a' })
      expect(unheld.status).toBe(403)
    })

    it('refreshes the lock for the holder only', async () => {
      const w = await world([{ id: id(1) }], { backend })
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      const before = (await w.read(taskPath(id(1)))).match(/claimed_at: (\S+)/)![1]!
      w.clock.t += 2 * HOURS
      expect((await w.api(w.t.ak, `${P}/cards/${id(1)}/refresh`, { method: 'POST', agent: 'a' })).status).toBe(403)
      const ok = await w.api(w.t.sz, `${P}/cards/${id(1)}/refresh`, { method: 'POST', agent: 'a' })
      expect(ok.status).toBe(200)
      expect(Date.parse((await w.read(taskPath(id(1)))).match(/claimed_at: (\S+)/)![1]!)).toBeGreaterThan(Date.parse(before))
      expect((await w.api(w.t.sz, `${P}/cards/${id(9)}/refresh`, { method: 'POST' })).status).toBe(404)
    })

    it('does not let a parent be done while a subtask is unfinished', async () => {
      const w = await world([{ id: id(1) }, { id: `${id(1)}.1`, parent: id(1) }], { backend })
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      const r = await w.api(w.t.sz, `${P}/cards/${id(1)}/release`, { method: 'POST', agent: 'a', json: { status: 'done' } })
      expect(r.status).toBe(409)
      expect((await r.json()).error.code).toBe('unfinished_children')
      expect(await w.read(taskPath(id(1)))).toContain('claimed_by: a/sz')
    })
  })

  describe('next', () => {
    it('hands out five distinct cards to twenty parallel callers and says 204 to the rest', async () => {
      const w = await world([1, 2, 3, 4, 5].map((n) => ({ id: id(n) })), { backend })
      const people = [w.t.sz, w.t.ak]
      for (let i = 0; i < 4; i++) people.push(await addPersonTo(w.t, `Person Number${'abcd'[i]}`))
      const res = await Promise.all(Array.from({ length: 20 }, (_, i) => w.api(people[i % people.length]!, `${P}/next`, { method: 'POST', agent: `bot${i}` })))
      const ok = res.filter((r) => r.status === 200)
      expect(ok).toHaveLength(5)
      expect(res.filter((r) => r.status === 204)).toHaveLength(15)
      const ids = await Promise.all(ok.map(async (r) => (await r.json()).card.id as string))
      expect(new Set(ids).size).toBe(5)
      for (const n of [1, 2, 3, 4, 5]) expect(await w.read(taskPath(id(n)))).toMatch(/claimed_by: bot\d+\//)
    })

    it('takes the active sprint first, then the backlog, each in the board order (priority, then most recently updated)', async () => {
      const w = await world([
        { id: id(1), updated: '2026-10-05' },
        { id: id(2), priority: 'high', updated: '2026-10-01' },
        { id: id(3), sprint: 'S-1', updated: '2026-10-01' },
        { id: id(4), sprint: 'S-1', updated: '2026-10-03' },
        { id: id(5), sprint: 'S-1', priority: 'low', updated: '2026-10-09' },
        { id: id(6), sprint: 'S-2', priority: 'high' },
      ], { backend, extra: { 'sprints/S-1-a.md': sprintFile('S-1'), 'sprints/S-2-b.md': sprintFile('S-2', 'planned') } })
      const order: string[] = []
      for (let i = 0; i < 6; i++) {
        const r = await w.api(w.t.sz, `${P}/next`, { method: 'POST', agent: `a${i}` })
        if (r.status === 204) break
        order.push((await r.json()).card.id)
      }
      // sprint S-1: 4 (newer) before 3, low-priority 5 last; then the backlog: high 2 before 1. S-2 is planned and never offered.
      expect(order).toEqual([id(4), id(3), id(5), id(2), id(1)])
      const r = await w.api(w.t.sz, `${P}/next`, { method: 'POST', json: { sprint: 'S-2' } })
      expect((await r.json()).card.id).toBe(id(6))
    })

    it('never returns a card that is held, finished, blocked through its parent or itself blocked, and offers an expired lock', async () => {
      const w = await world([
        { id: id(1), by: 'x/ak', at: new Date().toISOString(), status: 'in progress' },
        { id: id(2), status: 'done' }, { id: id(3), status: 'blocked' }, { id: id(4), status: 'in review' },
        { id: id(5), status: 'blocked' }, { id: `${id(5)}.1`, parent: id(5) },
        { id: id(6), by: 'old/ak', at: new Date(Date.now() - 10).toISOString(), status: 'in progress' },
      ], { backend })
      expect((await w.api(w.t.sz, `${P}/next`, { method: 'POST' })).status).toBe(204)
      w.clock.t += 5 * HOURS
      const got: string[] = []
      for (const agent of ['a', 'b', 'c']) {
        const r = await w.api(w.t.sz, `${P}/next`, { method: 'POST', agent })
        if (r.status === 200) got.push((await r.json()).card.id)
      }
      expect(got.sort()).toEqual([id(1), id(6)])
    })

    it('can be limited to tags (a card must carry at least one), to the backlog, to subtasks of a parent, or leave subtasks out', async () => {
      const w = await world([
        { id: id(1), tags: ['api'] }, { id: id(2), tags: ['ui', 'css'] }, { id: id(3) },
        { id: `${id(3)}.1`, parent: id(3), tags: ['ui'], priority: 'high' },
      ], { backend })
      const tagged = await w.api(w.t.sz, `${P}/next`, { method: 'POST', agent: 'a', json: { tags: ['CSS', 'db'] } })
      expect((await tagged.json()).card.id).toBe(id(2))
      expect((await w.api(w.t.sz, `${P}/next`, { method: 'POST', agent: 'b', json: { tags: ['nothing'] } })).status).toBe(204)
      const subs = await w.api(w.t.sz, `${P}/next`, { method: 'POST', agent: 'c', json: { parent: id(3) } })
      expect((await subs.json()).card.id).toBe(`${id(3)}.1`)
      const no = await w.api(w.t.ak, `${P}/next`, { method: 'POST', agent: 'd', json: { include_subtasks: false } })
      expect([id(1), id(3)]).toContain((await no.json()).card.id)
      expect((await w.api(w.t.ak, `${P}/next`, { method: 'POST', agent: 'd', json: { tags: 'ui' } })).status).toBe(400)
    })

    it('answers like take: the card, the paths, the rules and the revision', async () => {
      const w = await world([{ id: id(1), tags: ['auth'] }], { backend, extra: { 'mistakes/M-1-a.md': mistakeFile('M-1', id(1), ['auth']) } })
      const r = await w.api(w.t.sz, `${P}/next`, { method: 'POST', agent: 'claude-code' })
      const body = await r.json()
      expect(body.card).toMatchObject({ id: id(1), status: 'in progress', claimed_by: 'claude-code/sz' })
      expect(body.rules.map((x: { id: string }) => x.id)).toEqual(['M-1'])
      expect(body.rev).toBe(await w.rev())
    })
  })
})
