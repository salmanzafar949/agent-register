// The board's Claim, Release, Take over and Watch buttons in server mode: the same operations the API calls.
import { describe, expect, it, vi } from 'vitest'
import { P, SQL_BACKENDS, taskPath, world } from './cards-helpers'

vi.setConfig({ testTimeout: 60_000 })
const id = (n: number | string) => `T-20261001-sz-${n}`
const HOURS = 3_600_000

describe.each(SQL_BACKENDS)('the card buttons in server mode (%s)', (backend) => {
  it('claim takes the lock through the server and watches the card; a second person is told who holds it', async () => {
    const w = await world([{ id: id(1) }], { backend })
    const a = await w.t.signIn(w.t.sz.token)
    const b = await w.t.signIn(w.t.ak.token)
    expect((await w.t.as(a, `/p/demo/tasks/${id(1)}/claim`, { method: 'POST' })).status).toBe(302)
    const file = await w.read(taskPath(id(1)))
    expect(file).toContain('claimed_by: salman-zafar/sz')
    expect(file).toContain('status: in progress')
    expect(await w.t.db.all('SELECT agent FROM subscriptions WHERE task = ?', [id(1)])).toEqual([{ agent: 'board' }])
    const refused = await w.t.as(b, `/p/demo/tasks/${id(1)}/claim`, { method: 'POST' })
    expect(refused.status).toBe(409)
    expect(await refused.text()).toContain('salman-zafar/sz')
    // and the API sees the same lock
    expect((await w.api(w.t.ak, `${P}/cards/${id(1)}/take`, { method: 'POST' })).status).toBe(409)
  })

  it('offers "Take over expired claim" once the lock has run out, and leaves the takeover note', async () => {
    const w = await world([{ id: id(1) }], { backend })
    const a = await w.t.signIn(w.t.sz.token)
    const b = await w.t.signIn(w.t.ak.token)
    await w.t.as(a, `/p/demo/tasks/${id(1)}/claim`, { method: 'POST' })
    expect(await (await w.t.as(b, `/p/demo/tasks/${id(1)}`)).text()).not.toContain('Take over expired claim')
    w.clock.t += 5 * HOURS
    expect(await (await w.t.as(b, `/p/demo/tasks/${id(1)}`)).text()).toContain('Take over expired claim')
    expect((await w.t.as(b, `/p/demo/tasks/${id(1)}/claim`, { method: 'POST' })).status).toBe(302)
    expect(await w.read(taskPath(id(1)))).toContain('claimed_by: ada-khan/ak')
    expect(await w.read(`memory/${id(1)}.md`)).toMatch(/Took over from salman-zafar\/sz/)
  })

  it('does not claim a subtask whose parent is blocked', async () => {
    const w = await world([{ id: id(1), status: 'blocked' }, { id: `${id(1)}.1`, parent: id(1) }], { backend })
    const a = await w.t.signIn(w.t.sz.token)
    const r = await w.t.as(a, `/p/demo/tasks/${id(1)}.1/claim`, { method: 'POST' })
    expect(r.status).toBe(409)
    expect(await r.text()).toContain('blocked')
  })

  it('releases a lock someone else holds only with the confirmation, and records it', async () => {
    const w = await world([{ id: id(1) }], { backend })
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude' })
    const b = await w.t.signIn(w.t.ak.token)
    expect((await w.t.as(b, `/p/demo/tasks/${id(1)}/release`, { method: 'POST', form: {} })).status).toBe(409)
    expect(await w.read(taskPath(id(1)))).toContain('claimed_by: claude/sz')
    expect((await w.t.as(b, `/p/demo/tasks/${id(1)}/release`, { method: 'POST', form: { confirm: '1' } })).status).toBe(302)
    expect(await w.read(taskPath(id(1)))).toMatch(/claimed_by:\s*\n/)
    const released = (await w.events()).filter((e) => e.type === 'released')
    expect(released).toEqual([expect.objectContaining({ actor: 'ada-khan/ak', data: { by: 'claude/sz', override: 'claude/sz' } })])
  })

  it('lists who watches a card and lets the viewer watch and stop watching', async () => {
    const w = await world([{ id: id(1) }], { backend })
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude' })
    const b = await w.t.signIn(w.t.ak.token)
    let html = await (await w.t.as(b, `/p/demo/tasks/${id(1)}`)).text()
    expect(html).toContain('claude/sz')
    expect(html).toContain('>Watch<')
    expect((await w.t.as(b, `/p/demo/tasks/${id(1)}/watch`, { method: 'POST' })).status).toBe(302)
    html = await (await w.t.as(b, `/p/demo/tasks/${id(1)}`)).text()
    expect(html).toContain('Ada Khan')
    expect(html).toContain('>Stop watching<')
    // an edit by the holder is in the watcher's inbox
    const p = taskPath(id(1))
    await w.api(w.t.sz, `${P}/files/${p}`, { method: 'PUT', agent: 'claude', body: (await w.read(p)).replace('tags: []', 'tags: [x]'), headers: { 'if-match-rev': String((await w.files.stat(p))!.rev) } })
    const inbox = await (await w.api(w.t.ak, `${P}/inbox`, { agent: 'board' })).json()
    expect(inbox.events.map((e: { type: string }) => e.type)).toEqual(['changed'])
    expect((await w.t.as(b, `/p/demo/tasks/${id(1)}/unwatch`, { method: 'POST' })).status).toBe(302)
    expect(await (await w.t.as(b, `/p/demo/tasks/${id(1)}`)).text()).toContain('>Watch<')
    expect((await w.t.as(b, `/p/demo/tasks/${id(99)}/watch`, { method: 'POST' })).status).toBe(404)
  })
})
