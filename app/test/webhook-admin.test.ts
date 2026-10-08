// Webhooks from the operator's side: the command line, the board page, the configuration, and that nothing leaves by default.
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import path from 'node:path'
import tls from 'node:tls'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MIGRATIONS } from '../src/sql/migrate'
import { openDb } from '../src/sql/open'
import { createProject } from '../src/sql/projects'
import { runCli, startServer } from '../src/team/cli'
import { loadServerConfig } from '../src/team/config'
import { PollBus } from '../src/team/cluster-bus'
import { createSender, verifySignature } from '../src/team/webhook-send'
import { WebhookWorker } from '../src/team/webhook-worker'
import { addWebhook, deliveriesOf, listWebhooks } from '../src/team/webhooks'
import { tempDir } from './helpers'
import { makeTeam, readSse, startReceiver } from './team-helpers'

function cliSetup(extra: Record<string, string> = {}) {
  const env: Record<string, string> = { AGENT_REGISTER_DB: path.join(tempDir(), 'cli.db'), ...extra }
  const run = async (...args: string[]) => {
    const out: string[] = []
    const err: string[] = []
    const code = await runCli(args, env, { out: (l) => out.push(l), err: (l) => err.push(l) })
    return { code, out: out.join('\n'), err: err.join('\n') }
  }
  return { env, run }
}

describe('register-server webhook', () => {
  it('adds a webhook, prints the secret once, and keeps it so the server can sign with it', async () => {
    const r = await startReceiver()
    const { env, run } = cliSetup({ AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE: '1' })
    await run('project', 'add', 'demo', 'Demo')
    const added = await run('webhook', 'add', 'demo', r.url, '--types', 'created,changed', '--card', 'T-1')
    expect(added.code).toBe(0)
    const secret = /secret:\s+(whsec_\S+)/.exec(added.out)![1]!
    expect(added.out).toContain('created, changed')
    expect(added.out).toContain('card T-1')
    expect(added.out).toContain('not shown again')
    const list = await run('webhook', 'list', 'demo')
    expect(list.out).toContain(r.url)
    expect(list.out).toContain('created,changed')
    expect(list.out).not.toContain(secret)
    expect((await run('webhook', 'list', 'nothing')).out).toContain('no webhooks')
    const db = await openDb(env.AGENT_REGISTER_DB)
    expect((await listWebhooks(db, 'demo'))[0]).toMatchObject({ secret, types: ['created', 'changed'], card: 'T-1', enabled: true, createdBy: 'register-server' })
    await db.close()
  })

  it('refuses a bad address, an unknown project, an unknown event type and a bad flag, with a message that says what to do', async () => {
    const { run } = cliSetup()
    await run('project', 'add', 'demo', 'Demo')
    const priv = await run('webhook', 'add', 'demo', 'http://127.0.0.1:9/hook')
    expect(priv.code).toBe(1)
    expect(priv.err).toContain('AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE=1')
    expect((await run('webhook', 'add', 'demo', 'http://169.254.169.254/')).code).toBe(1)
    expect((await run('webhook', 'add', 'demo', 'ftp://example.com/x')).err).toContain('http://')
    expect((await run('webhook', 'add', 'demo', 'https://example.com/x', '--types', 'exploded')).err).toContain('not an event type')
    expect((await run('webhook', 'add', 'nope', 'https://example.com/x')).err).toContain('no project nope')
    expect((await run('webhook', 'add', 'demo', 'https://example.com/x', '--bogus', 'x')).code).toBe(2)
    expect((await run('webhook', 'add', 'demo')).code).toBe(2)
    expect((await run('webhook', 'add', 'demo', 'https://example.com/x')).code).toBe(0) // a public address needs no override
    expect((await run('webhook', 'add', 'demo', 'https://example.com/y', '--types=created')).code).toBe(0)
    expect((await run('webhook', 'bogus')).code).toBe(2)
  })

  it('turns a webhook off and on, removes it, and says when there is none', async () => {
    const { run } = cliSetup()
    await run('project', 'add', 'demo', 'Demo')
    const id = /Added webhook (wh_\w+)/.exec((await run('webhook', 'add', 'demo', 'https://example.com/x')).out)![1]!
    expect((await run('webhook', 'disable', id)).out).toContain('Turned off')
    expect((await run('webhook', 'list', 'demo')).out).toMatch(/off/)
    expect((await run('webhook', 'list', 'demo')).out).toContain('turned off by a person')
    expect((await run('webhook', 'enable', id)).out).toContain('Turned on')
    expect((await run('webhook', 'remove', id)).out).toContain('Removed')
    for (const sub of ['disable', 'enable', 'remove', 'test', 'deliveries']) {
      const gone = await run('webhook', sub, id)
      expect(gone.code, sub).toBe(1)
      expect(gone.err).toContain('no webhook')
    }
  })

  it('sends a signed ping with "test" and lists it under "deliveries"', async () => {
    const r = await startReceiver()
    const { run } = cliSetup({ AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE: '1' })
    await run('project', 'add', 'demo', 'Demo')
    const added = (await run('webhook', 'add', 'demo', r.url)).out
    const id = /Added webhook (wh_\w+)/.exec(added)![1]!
    const secret = /secret:\s+(whsec_\S+)/.exec(added)![1]!
    expect((await run('webhook', 'deliveries', id)).out).toContain('Nothing has been queued')
    const tested = await run('webhook', 'test', id)
    expect(tested).toMatchObject({ code: 0 })
    expect(tested.out).toContain('Delivered: the receiver answered 200')
    const hit = r.hits[0]!
    expect(hit.headers['x-register-event']).toBe('ping')
    expect(hit.json.type).toBe('ping')
    expect(verifySignature({ secret, timestamp: hit.headers['x-register-timestamp'] as string, signature: hit.headers['x-register-signature'] as string, body: hit.body })).toBe(true)
    const deliveries = await run('webhook', 'deliveries', id)
    expect(deliveries.out).toMatch(/ping\s+delivered\s+1\s+200/)
    await r.close()
    const failed = await run('webhook', 'test', id)
    expect(failed.code).toBe(1)
    expect(failed.out).toContain('Failed:')
  })

  it('calls a private address from "test" only with the override', async () => {
    const r = await startReceiver()
    const { env } = cliSetup()
    const db = await openDb(env.AGENT_REGISTER_DB)
    await createProject(db, 'demo', 'Demo')
    const w = await addWebhook(db, { project: 'demo', url: r.url, createdBy: 't', now: Date.now(), allowPrivate: true })
    await db.close()
    const out: string[] = []
    const code = await runCli(['webhook', 'test', w.id], env, { out: (l) => out.push(l), err: (l) => out.push(l) })
    expect(code).toBe(1)
    expect(out.join()).toContain('AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE')
    expect(r.hits).toEqual([])
  })
})

describe('the webhooks page', () => {
  const setup = async () => {
    const r = await startReceiver()
    const t = await makeTeam({ sender: createSender({ allowPrivate: true }) })
    const w = await addWebhook(t.db, { project: 'demo', url: r.url, createdBy: 't', now: Date.now(), allowPrivate: true })
    const sz = await t.signIn(t.sz.token)
    return { t, r, w, sz }
  }

  it('lists a project\'s webhooks for a member, without the secret, with a link in the navigation', async () => {
    const { t, w, sz, r } = await setup()
    const res = await t.as(sz, '/p/demo/webhooks')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain(r.url)
    expect(html).toContain('nothing has been sent yet')
    expect(html).not.toContain(w.secret)
    expect(html).toContain('href="/p/demo/webhooks"')
    expect(html).toContain('register-server webhook add demo')
    expect(await (await t.as(sz, '/p/demo/board')).text()).toContain('href="/p/demo/webhooks"')
  })

  it('has no webhooks to show, and says nothing is sent', async () => {
    const t = await makeTeam()
    const html = await (await t.as(await t.signIn(t.sz.token), '/p/demo/webhooks')).text()
    expect(html).toContain('No webhooks. Nothing is sent anywhere.')
  })

  it('turns a webhook off and on, and sends a test whose result shows as the last result', async () => {
    const { t, w, sz, r } = await setup()
    const post = (what: string) => t.as(sz, `/p/demo/webhooks/${w.id}/${what}`, { form: {} })
    const off = await post('disable')
    expect([off.status, off.headers.get('location')]).toEqual([303, '/p/demo/webhooks'])
    expect((await listWebhooks(t.db, 'demo'))[0]!.enabled).toBe(false)
    const html = await (await t.as(sz, '/p/demo/webhooks')).text()
    expect(html).toContain('turned off by a person')
    expect(html).toContain('Turn on')
    expect((await post('enable')).status).toBe(303)
    expect((await listWebhooks(t.db, 'demo'))[0]!.enabled).toBe(true)
    expect((await post('test')).status).toBe(303)
    expect(r.hits[0]!.json.type).toBe('ping')
    expect(await (await t.as(sz, '/p/demo/webhooks')).text()).toMatch(/test ping: delivered, answered 200/)
  })

  it('shows failures and a webhook the server turned off', async () => {
    const { t, w, sz } = await setup()
    const put = (id: string, state: string, status: number | null, error: string | null, at: number) => t.db.run(
      'INSERT INTO webhook_deliveries (id, webhook, event_id, attempts, next_attempt, state, last_status, last_error, created_at, updated_at) VALUES (?, ?, ?, 9, 0, ?, ?, ?, ?, ?)',
      [id, w.id, Number(id.slice(2)), state, status, error, at, at],
    )
    await put('dl7', 'failed', 503, 'the receiver answered 503', 1_790_000_000_000)
    await put('dl8', 'failed', null, 'ECONNREFUSED', 1_790_000_100_000)
    await t.db.run("UPDATE webhooks SET enabled = 0, disabled_reason = 'turned off after 10 deliveries in a row were given up on' WHERE id = ?", [w.id])
    const html = await (await t.as(sz, '/p/demo/webhooks')).text()
    expect(html).toContain('Recent failures')
    expect(html).toContain('event 7: failed, answered 503')
    expect(html).toContain('event 8: failed, ECONNREFUSED')
    expect(html).toContain('turned off after 10 deliveries in a row')
    expect(html).toContain('(9 tries)')
  })

  it('is for members only, needs a session, and only accepts same-origin forms', async () => {
    const { t, w, sz } = await setup()
    const outsider = await t.signIn(t.outsider.token)
    expect((await t.as(outsider, '/p/demo/webhooks')).status).toBe(404)
    expect((await t.as(outsider, `/p/demo/webhooks/${w.id}/disable`, { form: {} })).status).toBe(404)
    expect((await t.app.request('/p/demo/webhooks', { redirect: 'manual' })).status).toBe(303)
    expect((await t.app.request(`/p/demo/webhooks/${w.id}/disable`, { method: 'POST', headers: { origin: 'http://localhost' } })).status).toBe(401)
    expect((await t.app.request(`/p/demo/webhooks/${w.id}/disable`, { method: 'POST', headers: { cookie: sz, origin: 'http://evil.example' } })).status).toBe(403)
    expect((await t.app.request(`/p/demo/webhooks/${w.id}/disable`, { method: 'POST', headers: { cookie: sz } })).status).toBe(403)
    expect((await listWebhooks(t.db, 'demo'))[0]!.enabled).toBe(true)
  })

  it('cannot reach another project\'s webhook, and has no way to add or remove one', async () => {
    const { t, sz } = await setup()
    await createProject(t.db, 'secret', 'Secret')
    const foreign = await addWebhook(t.db, { project: 'secret', url: 'https://example.com/x', createdBy: 't', now: Date.now() })
    for (const what of ['disable', 'enable', 'test']) expect((await t.as(sz, `/p/demo/webhooks/${foreign.id}/${what}`, { form: {} })).status).toBe(404)
    expect((await t.as(sz, '/p/demo/webhooks/nope/disable', { form: {} })).status).toBe(404)
    expect((await listWebhooks(t.db, 'secret'))[0]!.enabled).toBe(true)
    expect((await deliveriesOf(t.db, foreign.id, 5))).toEqual([])
    for (const [url, form] of [['/p/demo/webhooks', { url: 'https://example.com/new' }], [`/p/demo/webhooks/${foreign.id}/remove`, {}], [`/p/demo/webhooks/${foreign.id}/delete`, {}], ['/p/demo/webhooks/add', { url: 'https://example.com/new' }]] as const) {
      expect([404, 405], url).toContain((await t.as(sz, url, { form })).status)
    }
    expect(await listWebhooks(t.db, 'demo')).toHaveLength(1)
    expect(await listWebhooks(t.db, 'secret')).toHaveLength(1)
  })
})

describe('configuration', () => {
  const base = { AGENT_REGISTER_DB: './x.db' }
  it('defaults to a one second poll and no private addresses, and checks both', () => {
    expect(loadServerConfig(base)).toMatchObject({ pollMs: 1000, webhookAllowPrivate: false })
    expect(loadServerConfig({ ...base, AGENT_REGISTER_POLL_MS: '250', AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE: '1' })).toMatchObject({ pollMs: 250, webhookAllowPrivate: true })
    expect(loadServerConfig({ ...base, AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE: '0' }).webhookAllowPrivate).toBe(false)
    for (const v of ['0', '199', '60001', 'fast', '1.5', '-5']) expect(() => loadServerConfig({ ...base, AGENT_REGISTER_POLL_MS: v }), v).toThrow(/AGENT_REGISTER_POLL_MS/)
    expect(() => loadServerConfig({ ...base, AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE: 'yes' })).toThrow(/ALLOW_PRIVATE/)
  })
})

describe('the schema', () => {
  it('has the webhook migration, numbered 4, after the event log', () => {
    expect(MIGRATIONS.map((m) => [m.id, m.name])).toContainEqual([4, 'webhooks'])
  })
})

describe('a server with no webhook', () => {
  const calls: string[] = []
  const spies: { mockRestore(): void }[] = []
  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore()
    calls.length = 0
  })

  it('makes no outbound connection, lookup or request while it runs: serves a stream, takes changes and runs its worker', async () => {
    const dir = tempDir()
    const file = path.join(dir, 'quiet.db')
    const free = await new Promise<number>((resolve) => {
      const s = net.createServer()
      s.listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)) })
    })
    const server = await startServer(loadServerConfig({ AGENT_REGISTER_DB: file, PORT: String(free), AGENT_REGISTER_POLL_MS: '200' }), { out: () => undefined, err: () => undefined })
    // from here on, everything that could open a connection or look a name up is watched (listening itself looks up its own address)
    const watch = (obj: object, name: string, label: string) => {
      const spy = vi.spyOn(obj as any, name as any) as any
      spy.mockImplementation((..._a: unknown[]) => { calls.push(label); throw new Error(`outbound call: ${label}`) })
      spies.push(spy)
    }
    watch(net.Socket.prototype, 'connect', 'net.Socket.connect')
    watch(net, 'connect', 'net.connect')
    watch(tls, 'connect', 'tls.connect')
    watch(dns, 'lookup', 'dns.lookup')
    watch(dns.promises, 'lookup', 'dns.promises.lookup')
    watch(dns, 'resolve', 'dns.resolve')
    watch(http, 'request', 'http.request')
    watch(https, 'request', 'https.request')
    watch(globalThis, 'fetch', 'fetch')

    try {
      // a second server over the same database, driven in this process: unit of work, event log, stream, bus, worker
      const db = await openDb(file)
      const bus = new PollBus(db, { intervalMs: 200 })
      const sender = createSender()
      const t = await makeTeam({ db, bus, sender })
      const worker = new WebhookWorker(db, { sender, bus })
      worker.start()
      const cookie = await t.signIn(t.sz.token)
      const stream = readSse(await t.as(cookie, '/p/demo/events'))
      await stream.until(() => true)
      await t.as(cookie, '/p/demo/tasks', { form: { title: 'Quiet card', goal: 'Nothing leaves' } })
      await stream.until((ev) => ev.length > 0, 2000)
      await new Promise((r) => setTimeout(r, 700))
      expect(await db.all('SELECT * FROM webhook_deliveries')).toEqual([])
      await stream.close()
      await new Promise((r) => setTimeout(r, 100))
      expect(bus.polling).toBe(false)
      expect((worker as unknown as { timer: unknown }).timer).toBeUndefined()
      await worker.stop()
      await bus.close()
      await db.close()
      expect(calls).toEqual([])
    } finally {
      await server.close()
    }
  })
})
