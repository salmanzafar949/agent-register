// Waking another server process: LISTEN/NOTIFY on PostgreSQL (when TEST_POSTGRES_URL is set) and the poll on SQLite.
// "Two processes" here are two servers in this process, each with its own connection and its own bus, over one database.
import { describe, expect, it } from 'vitest'
import type { HistoryEvent } from '../src/core/history'
import { NotifyBus, PollBus } from '../src/team/cluster-bus'
import { tailOf } from '../src/team/event-log'
import { POSTGRES_URL, SQL_BACKENDS, twoConnections } from './helpers'
import { joinTeam, makeTeam, readSse } from './team-helpers'
import { onTestFinished } from 'vitest'

const NEW_CARD = { title: 'Wake card', goal: 'Reaches the other process' }
const isWake = (e: HistoryEvent) => e.actor === ''

async function pair(backend: 'sqlite' | 'postgres', listenerName = `ar-test-${Math.random().toString(36).slice(2, 8)}`) {
  const { a, b } = await twoConnections(backend)
  const make = (db: typeof a, n: string) => backend === 'postgres' ? new NotifyBus({ url: POSTGRES_URL!, name: `${listenerName}-${n}`, retryMs: 400 }) : new PollBus(db, { intervalMs: 200 })
  const busA = make(a, 'a')
  const busB = make(b, 'b')
  const A = await makeTeam({ db: a, bus: busA })
  const B = await joinTeam(A, b, { bus: busB })
  await busA.start()
  await busB.start()
  onTestFinished(async () => { await busA.close(); await busB.close() })
  const cookieA = await A.signIn(A.sz.token)
  const cookieB = await B.signIn(B.sz.token)
  return { A, B, busA, busB, cookieA, cookieB, listenerName }
}

describe.each(SQL_BACKENDS)('waking another server process (%s)', (backend) => {
  it('tells the other process of a change within a second, and tells the process that made it only once, with the event', async () => {
    const { A, busA, busB, cookieA } = await pair(backend)
    const heardA: HistoryEvent[] = []
    const heardB: HistoryEvent[] = []
    busA.subscribe('demo', (e) => heardA.push(e))
    busB.subscribe('demo', (e) => heardB.push(e))
    const before = await tailOf(A.db, 'demo')
    const started = Date.now()
    expect((await A.as(cookieA, '/p/demo/tasks', { form: NEW_CARD })).status).toBe(302)
    const made = (await tailOf(A.db, 'demo')) - before
    expect(made).toBeGreaterThan(0)
    for (let i = 0; heardB.length === 0 && i < 60; i++) await new Promise((r) => setTimeout(r, 25))
    expect(heardB.length).toBeGreaterThan(0)
    expect(Date.now() - started).toBeLessThan(1500)
    // the other process is told that the project moved, and reads the log for the rest
    expect(heardB.every(isWake)).toBe(true)
    expect(Number(heardB.at(-1)!.id)).toBe(before + made)
    await new Promise((r) => setTimeout(r, 700))
    // the process that made the change delivered each event itself, once, and never heard of it again from outside
    expect(heardA.map((e) => Number(e.id))).toEqual(Array.from({ length: made }, (_, i) => before + 1 + i))
    expect(heardA.some(isWake)).toBe(false)
  })

  it('does not tell a process about a project it has nobody waiting on, and does not tell another project', async () => {
    const { A, busB, cookieA } = await pair(backend)
    const other: HistoryEvent[] = []
    busB.subscribe('other-project', (e) => other.push(e))
    await A.as(cookieA, '/p/demo/tasks', { form: NEW_CARD })
    await new Promise((r) => setTimeout(r, 600))
    expect(other).toEqual([])
  })

  it('lets go of its subscription, and a second call to the function is harmless', async () => {
    const { A, busB, cookieA } = await pair(backend)
    const heard: HistoryEvent[] = []
    const off = busB.subscribe('demo', (e) => heard.push(e))
    off()
    off()
    await A.as(cookieA, '/p/demo/tasks', { form: NEW_CARD })
    await new Promise((r) => setTimeout(r, 600))
    expect(heard).toEqual([])
  })

  it('streams on one process get what another process commits, within a second, once and in order', async () => {
    const { A, B, cookieA, cookieB } = await pair(backend)
    const stream = readSse(await B.as(cookieB, '/p/demo/events'))
    await stream.until(() => true)
    await new Promise((r) => setTimeout(r, 100))
    const before = await tailOf(A.db, 'demo')
    const started = Date.now()
    await A.as(cookieA, '/p/demo/tasks', { form: NEW_CARD })
    const made = (await tailOf(A.db, 'demo')) - before
    const got = await stream.until((ev) => ev.length >= made, 2000)
    expect(Date.now() - started).toBeLessThan(1600)
    expect(got.map((e) => e.id)).toEqual(Array.from({ length: made }, (_, i) => before + 1 + i))
    await stream.close()
  })

  it('resumes from a cursor on the other process after a disconnect: exactly the missed events, in order (board stream and API stream)', async () => {
    const { A, B, cookieA, cookieB } = await pair(backend)
    const apiStream = (team: typeof A, since: number) => team.app.request(`/api/v1/p/demo/events/stream?since=${since}`, { headers: { authorization: `Bearer ${team.sz.token}` } })
    const first = readSse(await B.as(cookieB, '/p/demo/events'))
    await first.until(() => true)
    await new Promise((r) => setTimeout(r, 100))
    const start = await tailOf(A.db, 'demo')
    await A.as(cookieA, '/p/demo/tasks', { form: { title: 'First', goal: 'seen' } })
    const afterFirst = await tailOf(A.db, 'demo')
    await first.until((ev) => ev.length >= afterFirst - start, 2000)
    const cursor = first.events().at(-1)!.id
    expect(cursor).toBe(afterFirst)
    await first.close()

    // while away: one change through each process
    await A.as(cookieA, '/p/demo/tasks', { form: { title: 'Second', goal: 'missed' } })
    await B.as(cookieB, '/p/demo/tasks', { form: { title: 'Third', goal: 'missed too' } })
    const tail = await tailOf(B.db, 'demo')
    const missed = Array.from({ length: tail - cursor }, (_, i) => cursor + 1 + i)
    expect(missed.length).toBeGreaterThan(1)

    // back, to the other process, with Last-Event-ID
    const again = readSse(await A.as(cookieA, '/p/demo/events', { headers: { 'last-event-id': String(cursor) } }))
    expect((await again.until((ev) => ev.length >= missed.length, 2000)).map((e) => e.id)).toEqual(missed)
    expect((await again.quiet(300)).map((e) => e.id)).toEqual(missed)
    await again.close()

    // the API stream resumes the same way, and then goes on with live events from the other process
    const api = readSse(await apiStream(B, cursor))
    expect((await api.until((ev) => ev.length >= missed.length, 2000)).map((e) => e.id)).toEqual(missed)
    await A.as(cookieA, '/p/demo/tasks', { form: { title: 'Fourth', goal: 'live' } })
    const live = await api.until((ev) => ev.length > missed.length, 2000)
    expect(live.map((e) => e.id)).toEqual(Array.from({ length: (await tailOf(A.db, 'demo')) - cursor }, (_, i) => cursor + 1 + i))
    await api.close()
  })
})

describe('the poll', () => {
  it('sets no timer while nothing waits, sets one while a stream or other work does, and clears it again', async () => {
    const { a } = await twoConnections('sqlite')
    const bus = new PollBus(a, { intervalMs: 200 })
    expect(bus.polling).toBe(false)
    const off = bus.subscribe('demo', () => undefined)
    expect(bus.polling).toBe(true)
    off()
    expect(bus.polling).toBe(false)
    const release = bus.holdWake()
    expect(bus.polling).toBe(true)
    release()
    release()
    expect(bus.polling).toBe(false)
    const again = bus.subscribe('demo', () => undefined)
    await bus.close()
    expect(bus.polling).toBe(false)
    again()
  })

  it('does not look at the database at all while nothing waits', async () => {
    const { a } = await twoConnections('sqlite')
    let looked = 0
    const counting = new Proxy(a, { get: (t, k) => (k === 'all' ? (...args: Parameters<typeof a.all>) => { looked++; return t.all(...args) } : (t as never)[k]) })
    const bus = new PollBus(counting, { intervalMs: 200 })
    await new Promise((r) => setTimeout(r, 600))
    expect(looked).toBe(0)
    const off = bus.subscribe('demo', () => undefined)
    await new Promise((r) => setTimeout(r, 600))
    expect(looked).toBeGreaterThan(0)
    off()
    const after = looked
    await new Promise((r) => setTimeout(r, 600))
    expect(looked).toBe(after)
    await bus.close()
  })

  it('never polls faster than its minimum', async () => {
    const { a } = await twoConnections('sqlite')
    let looked = 0
    const counting = new Proxy(a, { get: (t, k) => (k === 'all' ? (...args: Parameters<typeof a.all>) => { looked++; return t.all(...args) } : (t as never)[k]) })
    const bus = new PollBus(counting, { intervalMs: 1 })
    bus.subscribe('demo', () => undefined)
    await new Promise((r) => setTimeout(r, 1000))
    expect(looked).toBeLessThanOrEqual(6)
    await bus.close()
  })
})

describe.skipIf(!POSTGRES_URL)('the PostgreSQL listener (skipped: set TEST_POSTGRES_URL)', () => {
  it('reconnects after its connection is killed from another session, and streams catch up', async () => {
    const { A, B, busB: anyBusB, cookieA, cookieB, listenerName } = await pair('postgres')
    const busB = anyBusB as NotifyBus
    const stream = readSse(await B.as(cookieB, '/p/demo/events'))
    await stream.until(() => true)
    await new Promise((r) => setTimeout(r, 100))
    const heard: HistoryEvent[] = []
    busB.subscribe('demo', (e) => heard.push(e))
    expect(busB.listening).toBe(true)

    const killed = await A.db.all<{ pid: number }>('SELECT pid FROM pg_stat_activity WHERE application_name = ?', [`${listenerName}-b`])
    expect(killed).toHaveLength(1)
    await A.db.run('SELECT pg_terminate_backend(?)', [killed[0]!.pid])
    for (let i = 0; busB.listening && i < 100; i++) await new Promise((r) => setTimeout(r, 10))
    expect(busB.listening).toBe(false)

    // a change made while B cannot hear: no notification reaches it
    const before = await tailOf(A.db, 'demo')
    await A.as(cookieA, '/p/demo/tasks', { form: NEW_CARD })
    const made = (await tailOf(A.db, 'demo')) - before
    expect(made).toBeGreaterThan(0)

    // B listens again, and tells its streams to look at the log; the stream (heartbeat 20 s) has the events long before that
    const got = await stream.until((ev) => ev.length >= made, 4000)
    expect(got.map((e) => e.id)).toEqual(Array.from({ length: made }, (_, i) => before + 1 + i))
    expect(busB.reconnects).toBe(1)
    expect(busB.listening).toBe(true)
    expect(heard.some(isWake)).toBe(true)

    // and it hears new changes again by notification
    const before2 = await tailOf(A.db, 'demo')
    await A.as(cookieA, '/p/demo/tasks', { form: { title: 'After', goal: 'again' } })
    const made2 = (await tailOf(A.db, 'demo')) - before2
    await stream.until((ev) => ev.length >= made + made2, 2000)
    await stream.close()
  })

  it('sends nothing when a unit of work rolls back', async () => {
    const { A, busB } = await pair('postgres')
    const heard: HistoryEvent[] = []
    busB.subscribe('demo', (e) => heard.push(e))
    await expect(A.db.transaction(async (tx) => {
      await (await import('../src/team/cluster-bus')).NotifyBus.prototype.announce.call(busB, tx, 'demo', 99)
      throw new Error('rolled back')
    })).rejects.toThrow('rolled back')
    await new Promise((r) => setTimeout(r, 500))
    // (other test files notify on the same channel at the same time; this one's rolled-back ID is 99)
    expect(heard.filter((e) => e.id === '99')).toEqual([])
  })

  it('carries the project and the last event ID in a notification, and nothing of the event', async () => {
    const { A, busA } = await pair('postgres')
    const origin = (busA as NotifyBus).origin
    const pg = (await import('pg')).default
    const listener = new pg.Client({ connectionString: POSTGRES_URL })
    await listener.connect()
    await listener.query('LISTEN agent_register_events')
    // other test files notify on this channel too: this process's own notification is the one with its origin
    const got = new Promise<string>((resolve) => listener.on('notification', (m) => { if (m.payload?.includes(origin)) resolve(m.payload) }))
    await A.as(await A.signIn(A.sz.token), '/p/demo/tasks', { form: { title: 'SECRET TITLE', goal: 'SECRET GOAL' } })
    const payload = await got
    await listener.end()
    expect(JSON.parse(payload)).toMatchObject({ p: 'demo', id: await tailOf(A.db, 'demo') })
    expect(payload).not.toContain('SECRET')
    expect(payload.length).toBeLessThan(200)
  })
})
