// Subscriptions, the inbox, and the event streams (the API's, and the board's own).
import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from '../src/core/bus'
import { P, SQL_BACKENDS, openStream, taskPath, world, type World } from './cards-helpers'

vi.setConfig({ testTimeout: 60_000 })

const id = (n: number | string) => `T-20261001-sz-${n}`
const rev = async (w: World, p: string) => String((await w.files.stat(p))?.rev ?? 0)

/** The holder rewrites a card's goal, which is one `changed` event on it. */
async function edit(w: World, who: World['t']['sz'], agent: string, cid: string, goal: string) {
  const p = taskPath(cid)
  const text = await w.read(p)
  return w.api(who, `${P}/files/${p}`, { method: 'PUT', agent, body: text.replace(/## Goal\n.*\n/, `## Goal\n${goal}\n`), headers: { 'if-match-rev': await rev(w, p) } })
}

describe.each(SQL_BACKENDS)('subscriptions and the inbox (%s)', (backend) => {
  it('shows an agent what another agent did to a card it watches, and not what it did itself', async () => {
    const w = await world([{ id: id(1) }], { backend })
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude' })
    await w.api(w.t.ak, `${P}/cards/${id(1)}/subscribe`, { method: 'POST', agent: 'kimi' })
    // the holder's own change: in its own inbox nothing, in the watcher's inbox the change
    expect((await edit(w, w.t.sz, 'claude', id(1), 'Changed by claude.')).status).toBe(200)
    const own = await (await w.api(w.t.sz, `${P}/inbox`, { agent: 'claude' })).json()
    expect(own.events).toEqual([])
    const theirs = await (await w.api(w.t.ak, `${P}/inbox`, { agent: 'kimi' })).json()
    expect(theirs.events.map((e: { text: string }) => e.text)).toEqual(['description edited'])
    expect(theirs.events[0]).toMatchObject({ actor: 'claude/sz', type: 'changed', task: id(1), data: { body: true } })
    expect(theirs.more).toBe(false)
    // another agent of the same person (a different actor) sees it too
    const sibling = await (await w.api(w.t.sz, `${P}/inbox`, { agent: 'cursor' })).json()
    expect(sibling.events).toEqual([])
  })

  it('keeps events that happened before the subscription out of the inbox', async () => {
    const w = await world([{ id: id(1) }], { backend })
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude' })
    await w.api(w.t.ak, `${P}/cards/${id(1)}/subscribe`, { method: 'POST', agent: 'kimi' })
    expect((await (await w.api(w.t.ak, `${P}/inbox`, { agent: 'kimi' })).json()).events).toEqual([])
  })

  it('delivers a subtask\'s events to a subscription on its parent, including a subtask made later', async () => {
    const w = await world([{ id: id(1) }, { id: `${id(1)}.1`, parent: id(1) }, { id: id(10) }], { backend })
    await w.api(w.t.ak, `${P}/cards/${id(1)}/subscribe`, { method: 'POST', agent: 'kimi' })
    await w.api(w.t.sz, `${P}/cards/${id(1)}.1/take`, { method: 'POST', agent: 'claude' })
    await w.api(w.t.sz, `${P}/cards/${id(10)}/take`, { method: 'POST', agent: 'claude' })
    const later = `${id(1)}.2`
    expect((await w.api(w.t.sz, `${P}/files/tasks/${later}-later.md`, { method: 'PUT', agent: 'claude', headers: { 'if-match-rev': '0' }, body: `---\nid: ${later}\ntitle: Later\nparent: ${id(1)}\nstatus: open\nclaimed_by:\nclaimed_at:\ntags: []\nupdated: 2026-10-08\n---\n## Goal\n` })).status).toBe(201)
    await w.api(w.t.sz, `${P}/cards/${later}/take`, { method: 'POST', agent: 'claude' })
    const inbox = await (await w.api(w.t.ak, `${P}/inbox`, { agent: 'kimi' })).json()
    const tasks = [...new Set(inbox.events.map((e: { task: string }) => e.task))]
    // the parent hears that a subtask was added to it (a `child` event on the parent itself)
    expect(tasks).toEqual([`${id(1)}.1`, id(1), later])
    // id(10) shares a prefix with id(1) and is not a subtask of it
    expect(tasks).not.toContain(id(10))
  })

  it('moves the cursors on ack, so the same events are not handed out twice', async () => {
    const w = await world([{ id: id(1) }], { backend })
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude' })
    await w.api(w.t.ak, `${P}/cards/${id(1)}/subscribe`, { method: 'POST', agent: 'kimi' })
    await edit(w, w.t.sz, 'claude', id(1), 'One.')
    await edit(w, w.t.sz, 'claude', id(1), 'Two.')
    const first = await (await w.api(w.t.ak, `${P}/inbox?limit=1`, { agent: 'kimi' })).json()
    expect(first.events).toHaveLength(1)
    expect(first.more).toBe(true)
    // asking again without an ack gives the same events: nothing is lost if the agent never got them
    expect((await (await w.api(w.t.ak, `${P}/inbox?limit=1`, { agent: 'kimi' })).json()).events[0].id).toBe(first.events[0].id)
    const ack = await w.api(w.t.ak, `${P}/inbox/ack`, { method: 'POST', agent: 'kimi', json: { through: first.ack_through } })
    expect(ack.status).toBe(200)
    const second = await (await w.api(w.t.ak, `${P}/inbox`, { agent: 'kimi' })).json()
    expect(second.events).toHaveLength(1)
    expect(second.events[0].id).toBeGreaterThan(first.events[0].id)
    await w.api(w.t.ak, `${P}/inbox/ack`, { method: 'POST', agent: 'kimi', json: { through: second.ack_through } })
    expect((await (await w.api(w.t.ak, `${P}/inbox`, { agent: 'kimi' })).json()).events).toEqual([])
    // a cursor never goes back, and cannot pass the last event
    await w.api(w.t.ak, `${P}/inbox/ack`, { method: 'POST', agent: 'kimi', json: { through: 1 } })
    await w.api(w.t.ak, `${P}/inbox/ack`, { method: 'POST', agent: 'kimi', json: { through: 99999 } })
    const cursors = await w.t.db.all<{ cursor: number }>('SELECT cursor FROM subscriptions WHERE agent = ?', ['kimi'])
    expect(cursors.map((c) => Number(c.cursor))).toEqual([(await w.events()).length])
    expect((await w.api(w.t.ak, `${P}/inbox/ack`, { method: 'POST', agent: 'kimi', json: { through: 'x' } })).status).toBe(400)
    expect((await w.api(w.t.ak, `${P}/inbox/ack`, { method: 'POST', agent: 'kimi', json: {} })).status).toBe(400)
  })

  it('stops delivering when the agent unsubscribes, and lists who watches a card', async () => {
    const w = await world([{ id: id(1) }], { backend })
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude' })
    await w.api(w.t.ak, `${P}/cards/${id(1)}/subscribe`, { method: 'POST', agent: 'kimi' })
    await w.api(w.t.ak, `${P}/cards/${id(1)}/subscribe`, { method: 'POST', agent: 'kimi' }) // twice is once
    const subs = await (await w.api(w.t.sz, `${P}/cards/${id(1)}/subscribers`)).json()
    expect(subs.subscribers.map((s: { by: string }) => s.by).sort()).toEqual(['claude/sz', 'kimi/ak'])
    expect(subs.subscribers.find((s: { by: string }) => s.by === 'kimi/ak')).toMatchObject({ person: 'Ada Khan', code: 'ak', agent: 'kimi' })
    const un = await w.api(w.t.ak, `${P}/cards/${id(1)}/unsubscribe`, { method: 'POST', agent: 'kimi' })
    expect(await un.json()).toMatchObject({ subscribed: false, was_subscribed: true })
    await edit(w, w.t.sz, 'claude', id(1), 'After.')
    expect((await (await w.api(w.t.ak, `${P}/inbox`, { agent: 'kimi' })).json()).events).toEqual([])
    expect((await w.api(w.t.ak, `${P}/cards/${id(9)}/subscribe`, { method: 'POST', agent: 'kimi' })).status).toBe(404)
    expect((await w.api(w.t.outsider, `${P}/cards/${id(1)}/subscribers`)).status).toBe(404)
  })

  it('subscribes taking a card and ends it on release', async () => {
    const w = await world([{ id: id(1) }], { backend })
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude' })
    expect(await w.t.db.all('SELECT 1 FROM subscriptions WHERE task = ?', [id(1)])).toHaveLength(1)
    await w.api(w.t.sz, `${P}/cards/${id(1)}/release`, { method: 'POST', agent: 'claude' })
    expect(await w.t.db.all('SELECT 1 FROM subscriptions WHERE task = ?', [id(1)])).toHaveLength(0)
  })
})

describe.each(SQL_BACKENDS)('the event streams (%s)', (backend) => {
  const streamOf = (w: World, who: World['t']['sz'], query = '', headers: Record<string, string> = {}) =>
    w.t.app.request(`/api/v1${P}/events/stream${query}`, { headers: { authorization: `Bearer ${who.token}`, ...headers } })

  it('delivers an event made through the API, with its ID as the SSE id', async () => {
    const w = await world([{ id: id(1) }], { backend })
    const s = await openStream(await streamOf(w, w.t.ak))
    expect(s.res.headers.get('content-type')).toContain('text/event-stream')
    await s.until(': connected')
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude' })
    await s.until('"id":"2"')
    const m = s.messages()
    expect(m.map((x) => x.id)).toEqual(['1', '2'])
    expect(m[0]!.data).toMatchObject({ id: '1', type: 'claimed', task: id(1), actor: 'claude/sz', data: { by: 'claude/sz' }, text: 'claude/sz took this card' })
    await s.close()
  })

  it('on reconnect with Last-Event-ID (or ?since=) sends exactly the events that were missed', async () => {
    const w = await world([{ id: id(1) }, { id: id(2) }, { id: id(3) }], { backend })
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' }) // events 1, 2
    const first = await openStream(await streamOf(w, w.t.ak))
    await first.until(': connected')
    await w.api(w.t.sz, `${P}/cards/${id(2)}/take`, { method: 'POST', agent: 'a' }) // 3, 4
    await first.until('"id":"4"')
    await first.close()
    // while disconnected two more events happen (5, 6)
    await w.api(w.t.sz, `${P}/cards/${id(3)}/take`, { method: 'POST', agent: 'a' })
    const again = await openStream(await streamOf(w, w.t.ak, '', { 'last-event-id': '4' }))
    await again.until('"id":"6"')
    expect(again.messages().map((x) => x.id)).toEqual(['5', '6'])
    await again.close()
    const viaQuery = await openStream(await streamOf(w, w.t.ak, '?since=2'))
    await viaQuery.until('"id":"6"')
    expect(viaQuery.messages().map((x) => x.id)).toEqual(['3', '4', '5', '6'])
    await viaQuery.close()
    // with no cursor it starts at the end: nothing old
    const fresh = await openStream(await streamOf(w, w.t.ak))
    await fresh.until(': connected')
    expect(fresh.messages()).toEqual([])
    await fresh.close()
  })

  it('needs a token and membership, and lets go of its listener when the client goes', async () => {
    const bus = createEventBus()
    const w = await world([{ id: id(1) }], { backend })
    expect((await w.t.app.request(`/api/v1${P}/events/stream`)).status).toBe(401)
    expect((await streamOf(w, w.t.outsider)).status).toBe(404)
    // the workspace's own bus: one listener while the stream is open, none after it closes
    const live = w.t.ws.bus as ReturnType<typeof createEventBus>
    expect(live.subscriberCount('demo')).toBe(0)
    const s = await openStream(await streamOf(w, w.t.ak))
    await s.until(': connected')
    expect(live.subscriberCount('demo')).toBe(1)
    await s.close()
    const deadline = Date.now() + 3000
    while (live.subscriberCount('demo') > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25))
    expect(live.subscriberCount('demo')).toBe(0)
    void bus
  })

  it('serves the board its own stream from the same log, resumable, with a session', async () => {
    const w = await world([{ id: id(1) }], { backend })
    const cookie = await w.t.signIn(w.t.sz.token)
    const open = (headers: Record<string, string> = {}) => w.t.as(cookie, '/p/demo/events', { headers })
    const s = await openStream(await open())
    await s.until(': connected')
    // another person moves a card at the board; this person's stream hears of it
    const other = await w.t.signIn(w.t.ak.token)
    expect((await w.t.as(other, `/p/demo/tasks/${id(1)}/move`, { form: { status: 'in review', back: '/p/demo/board' } })).status).toBe(302)
    await s.until('"to":"in review"')
    expect(s.messages().map((m) => m.data.type)).toEqual(['changed'])
    expect(s.messages()[0]!.data.actor).toBe('ada-khan/ak')
    await s.close()
    const resumed = await openStream(await open({ 'last-event-id': '0' }))
    await resumed.until('"to":"in review"')
    await resumed.close()
    expect((await w.t.as(await w.t.signIn(w.t.outsider.token), '/p/demo/events')).status).toBe(404)
  })
})
