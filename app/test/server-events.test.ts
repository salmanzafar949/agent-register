import type { AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createEventBus } from '../src/core/bus'
import type { HistoryEvent } from '../src/core/history'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { TASK_ID, fixtureV3, makeProject, tempDir } from './helpers'

let bus: ReturnType<typeof createEventBus>
const event = (id: string, task = TASK_ID): HistoryEvent =>
  ({ id, at: '2026-10-06T10:00:00Z', actor: 'kimi/ak', type: 'changed', task, data: { field: 'status', from: 'open', to: 'done' } })

async function openStream(url = '/p/demo/events', heartbeatMs?: number) {
  const res = await createApp({ now: () => new Date(), bus, heartbeatMs }).request(url)
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  /** Read until the text so far contains `want`, or fail after two seconds. */
  const until = async (want: string): Promise<string> => {
    const deadline = Date.now() + 2000
    while (!text.includes(want)) {
      const left = deadline - Date.now()
      if (left <= 0) throw new Error(`never saw ${JSON.stringify(want)} in ${JSON.stringify(text)}`)
      const chunk = await Promise.race([reader.read(), new Promise<undefined>((resolve) => setTimeout(resolve, left))])
      if (!chunk) continue
      if (chunk.done) throw new Error(`stream ended before ${JSON.stringify(want)}`)
      text += decoder.decode(chunk.value, { stream: true })
    }
    return text
  }
  return { res, reader, until, text: () => text }
}

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  const { project } = makeProject(fixtureV3())
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }, { id: 'other', name: 'Other', path: project }] })
  bus = createEventBus()
})

describe('the events stream', () => {
  it('is a server-sent events stream that opens with a comment line', async () => {
    const s = await openStream()
    expect(s.res.status).toBe(200)
    expect(s.res.headers.get('content-type')).toContain('text/event-stream')
    expect(s.res.headers.get('cache-control')).toContain('no-cache')
    expect(s.res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(await s.until('\n\n')).toMatch(/^: [^\n]*\n\n/)
    await s.reader.cancel()
  })

  it('sends each history event of the project as a data line of JSON with an id', async () => {
    const s = await openStream()
    await s.until('\n\n')
    bus.publish('other', event('7'))
    bus.publish('demo', event('1'))
    bus.publish('demo', event('2', `${TASK_ID}.1`))
    const text = await s.until(`id: ${TASK_ID}.1:2\n\n`)
    const messages = text.split('\n\n').filter((m) => m.includes('data: '))
    expect(messages).toHaveLength(2)
    expect(messages[0].split('\n').sort()).toEqual([`data: ${JSON.stringify(event('1'))}`, `id: ${TASK_ID}:1`])
    expect(JSON.parse(messages[1].split('\n').find((l) => l.startsWith('data: '))!.slice(6))).toEqual(event('2', `${TASK_ID}.1`))
    await s.reader.cancel()
  })

  it('keeps an event on one line whatever its text holds', async () => {
    const s = await openStream()
    await s.until('\n\n')
    const odd = { ...event('1'), actor: 'a\nb\r\nid: 99', data: { field: 'title', to: 'x\n\ndata: {"forged":true}' } }
    bus.publish('demo', odd)
    const text = await s.until(`id: ${TASK_ID}:1\n\n`)
    const lines = text.split('\n').filter((l) => l.startsWith('data: '))
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0].slice(6))).toEqual(odd)
    expect(text.match(/^id: /gm)).toHaveLength(1)
    await s.reader.cancel()
  })

  it('sends a comment line as a heartbeat', async () => {
    const s = await openStream('/p/demo/events', 20)
    const text = await s.until('\n\n: \n\n: \n\n'.replaceAll(': ', ': beat'))
    expect(text).not.toContain('data:')
    await s.reader.cancel()
  })

  it('ends its subscription when the client goes away', async () => {
    const one = await openStream()
    const two = await openStream()
    await one.until('\n\n')
    await two.until('\n\n')
    expect(bus.subscriberCount('demo')).toBe(2)
    await one.reader.cancel()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(bus.subscriberCount('demo')).toBe(1)
    bus.publish('demo', event('1'))
    await two.until('data: ')
    await two.reader.cancel()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(bus.subscriberCount('demo')).toBe(0)
    expect(() => bus.publish('demo', event('2'))).not.toThrow()
  })

  it('ends its subscription when a real connection is dropped', async () => {
    const app = createApp({ now: () => new Date(), bus })
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
    try {
      await new Promise((resolve) => server.once('listening', resolve))
      const { port } = server.address() as AddressInfo
      const abort = new AbortController()
      const res = await fetch(`http://127.0.0.1:${port}/p/demo/events`, { signal: abort.signal })
      const reader = res.body!.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(': connected\n\n')
      expect(bus.subscriberCount('demo')).toBe(1)
      bus.publish('demo', event('1'))
      expect(new TextDecoder().decode((await reader.read()).value)).toContain('data: ')
      abort.abort()
      await vi.waitFor(() => expect(bus.subscriberCount('demo')).toBe(0), { timeout: 2000, interval: 20 })
    } finally {
      server.close()
    }
  })

  it('answers 404 for a project that is not on the list, and subscribes nothing', async () => {
    const res = await createApp({ now: () => new Date(), bus }).request('/p/nope/events')
    expect(res.status).toBe(404)
    expect(bus.subscriberCount('nope')).toBe(0)
  })

  it('refuses a foreign host like every other page', async () => {
    const res = await createApp({ now: () => new Date(), bus }).request('/p/demo/events', { headers: { host: 'evil.example' } })
    expect(res.status).toBe(403)
  })
})
