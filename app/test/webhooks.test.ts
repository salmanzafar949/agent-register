// Webhooks end to end inside one process: queued with the event, sent signed, in order, retried, filtered, claimed once.
// On SQLite always and on PostgreSQL when TEST_POSTGRES_URL is set. Time is a variable wherever the schedule matters.
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { LocalClusterBus, NotifyBus, PollBus } from '../src/team/cluster-bus'
import { tailOf } from '../src/team/event-log'
import { createSender, verifySignature } from '../src/team/webhook-send'
import { WebhookWorker } from '../src/team/webhook-worker'
import {
  DISABLE_AFTER_FAILURES, KEEP_DELIVERED_MS, KEEP_FAILED_MS, addWebhook, claimDelivery, deliveriesOf, dueDeliveries, enqueueDeliveries, getWebhook, listWebhooks,
  matches, nextDueAt, pruneDeliveries, removeWebhook, retryDelay, sendPing, setWebhookEnabled,
} from '../src/team/webhooks'
import { POSTGRES_URL, SQL_BACKENDS, twoConnections } from './helpers'
import { joinTeam, makeTeam, startReceiver, type Hit } from './team-helpers'

const START = Date.parse('2026-10-08T12:00:00Z')
let n = 0
const card = () => ({ title: `Card ${++n}`, goal: 'Something to send' })

async function setup(backend: 'sqlite' | 'postgres', opts: { realClock?: boolean; timeoutMs?: number } = {}) {
  let clock = START
  const now = () => (opts.realClock ? Date.now() : clock)
  const sender = createSender({ allowPrivate: true, ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) })
  const bus = new LocalClusterBus()
  const team = await makeTeam({ backend, now, sender, bus })
  const worker = new WebhookWorker(team.db, { sender, bus, now, random: () => 0.5 })
  onTestFinished(() => worker.stop())
  const cookie = await team.signIn(team.sz.token)
  const hook = (url: string, o: { types?: string[]; card?: string } = {}) => addWebhook(team.db, { project: 'demo', url, createdBy: 'test', now: now(), allowPrivate: true, ...o })
  const make = async (title?: string) => {
    const before = await tailOf(team.db, 'demo')
    const res = await team.as(cookie, '/p/demo/tasks', { form: title ? { title, goal: 'g' } : card() })
    expect(res.status).toBe(302)
    return { location: res.headers.get('location')!, ids: Array.from({ length: (await tailOf(team.db, 'demo')) - before }, (_, i) => before + 1 + i) }
  }
  return { team, worker, cookie, hook, make, sender, bus, tick: (ms: number) => { clock += ms }, set: (t: number) => { clock = t }, now }
}

describe.each(SQL_BACKENDS)('webhooks (%s)', (backend) => {
  it('queues nothing when the project has no webhook, and sends nothing', async () => {
    const t = await setup(backend)
    await t.make()
    expect(await t.team.db.all('SELECT * FROM webhook_deliveries')).toEqual([])
    expect(await t.worker.drain()).toBe(0)
    expect(await nextDueAt(t.team.db)).toBeUndefined()
  })

  it('sends an event within a second, as one signed JSON request with the headers a receiver needs', async () => {
    const t = await setup(backend, { realClock: true })
    const r = await startReceiver()
    const w = await t.hook(r.url)
    t.worker.start()
    const started = Date.now()
    const { ids } = await t.make('Hello hook')
    await r.waitFor(ids.length, 1500)
    expect(Date.now() - started).toBeLessThan(1000)
    const hit = r.hits[0]!
    expect(hit.json).toMatchObject({ id: ids[0], project: 'demo', type: 'created', actor: 'salman-zafar/sz' })
    expect(Object.keys(hit.json).sort()).toEqual(['actor', 'at', 'data', 'id', 'project', 'rev', 'task', 'text', 'type'])
    expect(typeof hit.json.text).toBe('string')
    expect(hit.json.text.length).toBeGreaterThan(0)
    expect(hit.json.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
    expect(hit.json.rev).toBeGreaterThan(0)
    expect(hit.headers).toMatchObject({ 'content-type': 'application/json', 'user-agent': 'agent-register', 'x-register-event': 'created' })
    expect(hit.headers['x-register-delivery']).toMatch(/^dl_[0-9a-f]{12}$/)
    const stamp = hit.headers['x-register-timestamp'] as string
    expect(Math.abs(Number(stamp) - Date.now() / 1000)).toBeLessThan(5)
    const signature = hit.headers['x-register-signature'] as string
    expect(verifySignature({ secret: w.secret, timestamp: stamp, signature, body: hit.body })).toBe(true)
    // a body altered on the way, or a different secret, does not verify
    expect(verifySignature({ secret: w.secret, timestamp: stamp, signature, body: hit.body.replace('Hello hook', 'Hello hoax') })).toBe(false)
    expect(verifySignature({ secret: `${w.secret}x`, timestamp: stamp, signature, body: hit.body })).toBe(false)
    // an old request is refused even with a good signature
    expect(verifySignature({ secret: w.secret, timestamp: stamp, signature, body: hit.body, nowSeconds: Number(stamp) + 3600 })).toBe(false)
  })

  it('sends events one per request, in event order, once each, even when the receiver is slow to answer the first', async () => {
    const t = await setup(backend, { realClock: true })
    const r = await startReceiver((_h, k, res) => { if (k === 1) setTimeout(() => res.end('ok'), 250); else res.end('ok') })
    await t.hook(r.url)
    t.worker.start()
    const all: number[] = []
    for (const title of ['One', 'Two', 'Three']) all.push(...(await t.make(title)).ids)
    await r.waitFor(all.length, 4000)
    await new Promise((res) => setTimeout(res, 300))
    expect(r.hits.map((h) => h.json.id)).toEqual(all)
    expect(new Set(r.hits.map((h) => h.headers['x-register-delivery'])).size).toBe(all.length)
  })

  it('sends each webhook only the events its filters want', async () => {
    const t = await setup(backend, { realClock: true })
    const all = await startReceiver()
    const created = await startReceiver()
    const cardOnly = await startReceiver()
    await t.hook(all.url)
    await t.hook(created.url, { types: ['created'] })
    t.worker.start()
    const first = await t.make('First')
    const id = /\/tasks\/([^/]+)$/.exec(first.location)![1]!
    await t.hook(cardOnly.url, { card: id })
    await all.waitFor(first.ids.length)
    const second = await t.make('Second')
    // move the first card: a "changed" event on it
    const moved = await t.team.as(t.cookie, `${first.location}/move`, { form: { status: 'in progress', confirm: '1', back: '/p/demo/board' } })
    expect(moved.status).toBe(302)
    const tail = await tailOf(t.team.db, 'demo')
    await all.waitFor(tail)
    await new Promise((res) => setTimeout(res, 400))
    expect(all.hits.map((h) => h.json.id)).toEqual(Array.from({ length: tail }, (_, i) => i + 1))
    expect(created.hits.length).toBeGreaterThan(0)
    expect(created.hits.every((h) => h.json.type === 'created')).toBe(true)
    expect(created.hits.map((h) => h.json.id)).toEqual(all.hits.filter((h) => h.json.type === 'created').map((h) => h.json.id))
    expect(cardOnly.hits.length).toBeGreaterThan(0)
    expect(cardOnly.hits.every((h) => h.json.task === id)).toBe(true)
    expect(cardOnly.hits.some((h) => h.json.type === 'changed')).toBe(true)
    expect(second.ids.length).toBeGreaterThan(0)
    expect(cardOnly.hits.map((h) => h.json.id)).not.toContain(second.ids[0])
  })

  it('retries a 500 on the schedule and delivers when the receiver recovers', async () => {
    const t = await setup(backend)
    const r = await startReceiver((_h, k, res) => { res.statusCode = k <= 2 ? 500 : 200; res.end() })
    await t.hook(r.url)
    const { ids } = await t.make('Retry me')
    const first = ids[0]!
    // only the first event is looked at: later ones wait behind it
    expect(await t.worker.drain()).toBe(1)
    expect(r.hits).toHaveLength(1)
    const wh = (await listWebhooks(t.team.db, 'demo'))[0]!
    const state = async () => (await deliveriesOf(t.team.db, wh.id, 50)).find((d) => d.eventId === first)!
    expect(await state()).toMatchObject({ state: 'pending', attempts: 1, lastStatus: 500, nextAttempt: START + 10_000 })
    t.tick(9_999)
    expect(await t.worker.drain()).toBe(0)
    expect(r.hits).toHaveLength(1)
    t.tick(1)
    expect(await t.worker.drain()).toBe(1)
    expect(await state()).toMatchObject({ state: 'pending', attempts: 2, nextAttempt: START + 10_000 + 30_000 })
    t.tick(30_000)
    await t.worker.drain()
    expect(await state()).toMatchObject({ state: 'delivered', attempts: 3, lastStatus: 200, lastError: null })
    // the same delivery ID and the same event each time
    expect(new Set(r.hits.slice(0, 3).map((h) => h.headers['x-register-delivery'])).size).toBe(1)
    expect(new Set(r.hits.slice(0, 3).map((h) => h.json.id))).toEqual(new Set([first]))
    expect((await getWebhook(t.team.db, wh.id))!.failureStreak).toBe(0)
  })

  it('gives up on a delivery after a day of tries, goes on to the next event, and turns the webhook off after enough in a row', async () => {
    const t = await setup(backend)
    const r = await startReceiver((_h, _k, res) => { res.statusCode = 503; res.end() })
    const wh = await t.hook(r.url)
    const ids: number[] = []
    for (let i = 0; i < DISABLE_AFTER_FAILURES + 2; i++) ids.push(...(await t.make()).ids.slice(0, 1))
    // walk the clock to whenever the next delivery is due
    let rounds = 0
    const firstSeen: number[] = []
    for (let next = await nextDueAt(t.team.db); next !== undefined && rounds < 2000; next = await nextDueAt(t.team.db), rounds++) {
      t.set(Math.max(next, START))
      await t.worker.drain()
      for (const h of r.hits) if (!firstSeen.includes(h.json.id)) firstSeen.push(h.json.id)
    }
    const after = (await getWebhook(t.team.db, wh.id))!
    expect(after.enabled).toBe(false)
    expect(after.disabledReason).toMatch(/turned off after 10 deliveries/)
    expect(after.failureStreak).toBe(DISABLE_AFTER_FAILURES)
    const all = await deliveriesOf(t.team.db, wh.id, 50)
    const failed = all.filter((d) => d.state === 'failed')
    expect(failed).toHaveLength(DISABLE_AFTER_FAILURES)
    // the first event took the whole schedule: 10 s, 30 s, 2 min, 10 min, 1 h, then 6 h each, until a day is over
    expect(failed.find((d) => d.eventId === ids[0])).toMatchObject({ attempts: 9, lastStatus: 503 })
    expect(failed.every((d) => d.createdAt === START)).toBe(true)
    // events went in order: an event is not tried before the one ahead of it is given up on
    expect(firstSeen).toEqual(ids.slice(0, DISABLE_AFTER_FAILURES))
    // the two events behind the tenth failure stay queued but are not sent while the webhook is off
    expect(all.filter((d) => d.state === 'pending')).toHaveLength(2)
  })

  it('does not send to a webhook that is off, queues nothing for it, and goes on from the next event once it is on again', async () => {
    const t = await setup(backend)
    const r = await startReceiver()
    const wh = await t.hook(r.url)
    expect(await setWebhookEnabled(t.team.db, wh.id, false)).toBe(true)
    const off = await t.make()
    expect(await t.worker.drain()).toBe(0)
    expect(r.hits).toEqual([])
    expect(await t.team.db.all('SELECT * FROM webhook_deliveries')).toEqual([])
    await setWebhookEnabled(t.team.db, wh.id, true)
    const on = await t.make()
    await t.worker.drain()
    expect(r.hits.map((h) => h.json.id)).toEqual(on.ids)
    expect(r.hits.map((h) => h.json.id)).not.toContain(off.ids[0])
    // turned off with deliveries waiting: nothing is sent either
    await t.make()
    await setWebhookEnabled(t.team.db, wh.id, false)
    const seen = r.hits.length
    expect(await t.worker.drain()).toBe(0)
    expect(r.hits).toHaveLength(seen)
    expect((await getWebhook(t.team.db, wh.id))!.disabledReason).toBe('turned off by a person')
  })

  it('treats a receiver that never answers as a failed try, and a redirect as one too, without following it', async () => {
    const slow = await setup(backend, { timeoutMs: 250 })
    const never = await startReceiver(() => undefined)
    await slow.hook(never.url)
    await slow.make()
    const started = Date.now()
    await slow.worker.drain()
    expect(Date.now() - started).toBeLessThan(2500)
    const [d] = await deliveriesOf(slow.team.db, (await listWebhooks(slow.team.db, 'demo'))[0]!.id, 5)
    expect(d).toMatchObject({ state: 'pending', attempts: 1, lastStatus: null })
    expect(d!.lastError).toContain('no answer')

    const t = await setup(backend)
    const elsewhere = await startReceiver()
    const redirecting = await startReceiver((_h, _k, res) => { res.statusCode = 307; res.setHeader('location', elsewhere.url); res.end() })
    await t.hook(redirecting.url)
    await t.make()
    await t.worker.drain()
    await new Promise((res) => setTimeout(res, 200))
    expect(redirecting.hits).toHaveLength(1)
    expect(elsewhere.hits).toEqual([])
    expect((await deliveriesOf(t.team.db, (await listWebhooks(t.team.db, 'demo'))[0]!.id, 5))[0]).toMatchObject({ state: 'pending', lastStatus: 307 })
  })

  it('sends a signed ping on request and keeps it in the delivery list, without touching the failure count', async () => {
    const t = await setup(backend)
    const r = await startReceiver()
    const wh = await t.hook(r.url)
    expect(await sendPing(t.team.db, t.sender, wh, START)).toEqual({ ok: true, status: 200 })
    const hit = r.hits[0]!
    expect(hit.headers['x-register-event']).toBe('ping')
    expect(hit.json).toMatchObject({ id: 0, project: 'demo', type: 'ping', data: {} })
    expect(verifySignature({ secret: wh.secret, timestamp: hit.headers['x-register-timestamp'] as string, signature: hit.headers['x-register-signature'] as string, body: hit.body, nowSeconds: START / 1000 })).toBe(true)
    expect(await deliveriesOf(t.team.db, wh.id, 5)).toMatchObject([{ eventId: 0, state: 'delivered', attempts: 1, lastStatus: 200 }])
    await r.close()
    expect((await sendPing(t.team.db, t.sender, wh, START)).ok).toBe(false)
    expect(await deliveriesOf(t.team.db, wh.id, 5, 'failed')).toMatchObject([{ eventId: 0, state: 'failed' }])
    expect((await getWebhook(t.team.db, wh.id))!.failureStreak).toBe(0)
    expect(await t.worker.drain()).toBe(0) // a ping is never retried
  })

  it('takes a delivery for one worker only, and lets it go again when the worker dies', async () => {
    const t = await setup(backend)
    const r = await startReceiver()
    await t.hook(r.url)
    await t.make()
    const [due] = await dueDeliveries(t.team.db, START, 5)
    const claims = await Promise.all(Array.from({ length: 8 }, () => claimDelivery(t.team.db, due!.id, START)))
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(await dueDeliveries(t.team.db, START + 1000, 5)).toEqual([]) // held while it is being sent
    expect((await dueDeliveries(t.team.db, START + 61_000, 5)).map((d) => d.id)).toEqual([due!.id]) // the lease ran out
  })

  it('removes deliveries with their webhook, and prunes old ones: delivered after a few days, failed after a few weeks', async () => {
    const t = await setup(backend)
    const r = await startReceiver()
    const wh = await t.hook(r.url)
    const put = (id: string, state: string, age: number) => t.team.db.run(
      'INSERT INTO webhook_deliveries (id, webhook, event_id, attempts, next_attempt, state, created_at, updated_at) VALUES (?, ?, 1, 1, ?, ?, ?, ?)',
      [id, wh.id, START, state, START - age, START - age],
    )
    await put('dl_old_ok', 'delivered', KEEP_DELIVERED_MS + 1)
    await put('dl_new_ok', 'delivered', KEEP_DELIVERED_MS - 60_000)
    await put('dl_old_bad', 'failed', KEEP_FAILED_MS + 1)
    await put('dl_mid_bad', 'failed', KEEP_DELIVERED_MS + 1)
    expect(await pruneDeliveries(t.team.db, START)).toBe(2)
    expect((await t.team.db.all<{ id: string }>('SELECT id FROM webhook_deliveries ORDER BY id')).map((x) => x.id)).toEqual(['dl_mid_bad', 'dl_new_ok'])
    expect(await removeWebhook(t.team.db, wh.id)).toBe(true)
    expect(await t.team.db.all('SELECT * FROM webhook_deliveries')).toEqual([])
    expect(await removeWebhook(t.team.db, wh.id)).toBe(false)
  })

  it('queues a delivery in the unit of work that stored the event, so a rolled-back unit leaves none', async () => {
    const t = await setup(backend)
    const r = await startReceiver()
    await t.hook(r.url)
    const event = { id: '1', at: '2026-10-08T12:00:00Z', actor: 'x', type: 'created' as const, task: 'T-1', data: {}, rev: 1 }
    await expect(t.team.db.transaction(async (tx) => {
      expect(await enqueueDeliveries(tx, 'demo', [event], START)).toBe(1)
      throw new Error('rolled back')
    })).rejects.toThrow('rolled back')
    expect(await t.team.db.all('SELECT * FROM webhook_deliveries')).toEqual([])
  })

  it('sets no timer and holds no wake while nothing is waiting', async () => {
    const t = await setup(backend)
    await t.worker.drain()
    expect((t.worker as unknown as { timer: unknown }).timer).toBeUndefined()
    const r = await startReceiver((_h, _k, res) => { res.statusCode = 500; res.end() })
    await t.hook(r.url)
    await t.make()
    await t.worker.drain()
    expect((t.worker as unknown as { timer: unknown }).timer).toBeDefined() // the retry is waited for
    await t.worker.stop()
    expect((t.worker as unknown as { timer: unknown }).timer).toBeUndefined()
  })
})

describe('what a webhook wants', () => {
  it('matches by type and by card, and a card covers its subtasks only', () => {
    const w = (types: string[] | null, card: string | null) => ({ types, card })
    expect(matches(w(null, null), { type: 'created', task: 'T-1' })).toBe(true)
    expect(matches(w(['changed'], null), { type: 'created', task: 'T-1' })).toBe(false)
    expect(matches(w(['changed', 'created'], null), { type: 'created', task: 'T-1' })).toBe(true)
    expect(matches(w(null, 'T-1'), { type: 'created', task: 'T-1' })).toBe(true)
    expect(matches(w(null, 'T-1'), { type: 'created', task: 'T-1.2' })).toBe(true)
    expect(matches(w(null, 'T-1'), { type: 'created', task: 'T-10' })).toBe(false)
    expect(matches(w(null, 'T-1'), { type: 'created', task: 'T-2' })).toBe(false)
    expect(matches(w(['claimed'], 'T-1'), { type: 'created', task: 'T-1' })).toBe(false)
  })

  it('waits 10 s, 30 s, 2 min, 10 min, 1 h and then 6 h, with up to a fifth either way', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map((a) => retryDelay(a, () => 0.5))).toEqual([10_000, 30_000, 120_000, 600_000, 3_600_000, 21_600_000, 21_600_000, 21_600_000])
    expect(retryDelay(1, () => 0)).toBe(8_000)
    expect(retryDelay(1, () => 0.999999)).toBeLessThanOrEqual(12_000)
    expect(retryDelay(0, () => 0.5)).toBe(10_000)
  })
})

describe.each(SQL_BACKENDS)('two server processes, one database (%s)', (backend) => {
  it('never send the same delivery twice, and each webhook still gets its events in order', async () => {
    const { a, b } = await twoConnections(backend)
    const mk = (db: typeof a) => backend === 'postgres' ? new NotifyBus({ url: POSTGRES_URL! }) : new PollBus(db, { intervalMs: 200 })
    const sender = createSender({ allowPrivate: true })
    const busA = mk(a)
    const busB = mk(b)
    const A = await makeTeam({ db: a, sender, bus: busA })
    const B = await joinTeam(A, b, { sender, bus: busB })
    await busA.start()
    await busB.start()
    const workerA = new WebhookWorker(a, { sender, bus: busA })
    const workerB = new WebhookWorker(b, { sender, bus: busB })
    onTestFinished(async () => { await workerA.stop(); await workerB.stop(); await busA.close(); await busB.close() })
    const r1 = await startReceiver()
    const r2 = await startReceiver((_h, k, res) => { if (k % 4 === 0) setTimeout(() => res.end(), 120); else res.end() })
    await addWebhook(a, { project: 'demo', url: r1.url, createdBy: 't', now: Date.now(), allowPrivate: true })
    await addWebhook(a, { project: 'demo', url: r2.url, createdBy: 't', now: Date.now(), allowPrivate: true })
    workerA.start()
    workerB.start()
    const cookieA = await A.signIn(A.sz.token)
    const cookieB = await B.signIn(B.sz.token)
    for (let i = 0; i < 8; i++) {
      await Promise.all([A.as(cookieA, '/p/demo/tasks', { form: card() }), B.as(cookieB, '/p/demo/tasks', { form: card() })])
    }
    const tail = await tailOf(a, 'demo')
    expect(tail).toBeGreaterThanOrEqual(16)
    await Promise.all([r1.waitFor(tail, 8000), r2.waitFor(tail, 8000)])
    await new Promise((res) => setTimeout(res, 800))
    const expected = Array.from({ length: tail }, (_, i) => i + 1)
    for (const r of [r1, r2]) {
      expect(r.hits.map((h: Hit) => h.json.id)).toEqual(expected)
    }
    expect(workerA.sent + workerB.sent).toBe(tail * 2)
    expect(await a.all("SELECT * FROM webhook_deliveries WHERE state <> 'delivered'")).toEqual([])
  })
})
