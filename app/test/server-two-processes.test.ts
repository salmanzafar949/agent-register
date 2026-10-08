// Two real `register-server serve` processes on one database (a SQLite file, and a PostgreSQL database when
// TEST_POSTGRES_URL is set): a change through one reaches streams on the other and a webhook receiver, once and in order.
import { type ChildProcess, spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { seedDemo } from '../scripts/seed-demo'
import { openDb } from '../src/sql/open'
import { runCli } from '../src/team/cli'
import { verifySignature } from '../src/team/webhook-send'
import { POSTGRES_URL, tempDir } from './helpers'
import { readSse, startReceiver } from './team-helpers'

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 })
const APP = path.join(import.meta.dirname, '..')

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo
      s.close(() => resolve(port))
    })
    s.on('error', reject)
  })

interface Proc { child: ChildProcess; base: string; logs: string[]; cookie: string }

async function spawnServer(env: Record<string, string>): Promise<Omit<Proc, 'cookie'>> {
  const port = await freePort()
  const logs: string[] = []
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server-main.ts', 'serve'], {
    cwd: APP, env: { ...process.env, ...env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout!.on('data', (d) => logs.push(String(d)))
  child.stderr!.on('data', (d) => logs.push(String(d)))
  const base = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 40_000
  for (;;) {
    try {
      if ((await fetch(`${base}/sign-in`)).status === 200) break
    } catch {
      // not listening yet
    }
    if (child.exitCode !== null) throw new Error(`the server exited: ${logs.join('')}`)
    if (Date.now() > deadline) throw new Error(`the server did not start: ${logs.join('')}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  return { child, base, logs }
}

const stop = async (p?: Proc) => {
  if (!p || p.child.exitCode !== null) return
  p.child.kill('SIGTERM')
  await new Promise((r) => p.child.once('exit', r))
}

describe.each(['sqlite', ...(POSTGRES_URL ? ['postgres'] : [])] as const)('two server processes on %s', (backend) => {
  let env: Record<string, string>
  let a: Proc
  let b: Proc
  let token = ''
  let secret = ''
  let dropDatabase: (() => Promise<void>) | undefined
  const receiverReady = startReceiver()

  async function cli(...args: string[]): Promise<string> {
    const out: string[] = []
    const code = await runCli(args, env, { out: (l) => out.push(l), err: (l) => out.push(l) })
    if (code !== 0) throw new Error(`register-server ${args.join(' ')} -> ${code}: ${out.join('\n')}`)
    return out.join('\n')
  }

  const signIn = async (p: Omit<Proc, 'cookie'>): Promise<string> => {
    const res = await fetch(`${p.base}/sign-in`, { method: 'POST', redirect: 'manual', headers: { origin: p.base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }) })
    expect(res.status).toBe(303)
    return res.headers.get('set-cookie')!.split(';')[0]!
  }
  const stream = async (p: Proc, url: string, headers: Record<string, string> = {}) => readSse(await fetch(`${p.base}${url}`, { headers: { cookie: p.cookie, authorization: `Bearer ${token}`, ...headers } }))
  const make = (p: Proc, title: string) => fetch(`${p.base}/p/demo/tasks`, {
    method: 'POST', redirect: 'manual', headers: { cookie: p.cookie, origin: p.base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ title, goal: 'across processes' }),
  })
  const tail = async (p: Proc): Promise<number> => (await (await fetch(`${p.base}/api/v1/p/demo/events?since=0&limit=1`, { headers: { authorization: `Bearer ${token}` } })).json()).last_event_id
  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)

  beforeAll(async () => {
    const dir = tempDir()
    let spec: string
    if (backend === 'postgres') {
      const name = `ar_p4_${Math.random().toString(36).slice(2, 8)}`
      const admin = await openDb(POSTGRES_URL!, { migrate: false, pool: 1 })
      await admin.run(`CREATE DATABASE ${name}`)
      await admin.close()
      const url = new URL(POSTGRES_URL!)
      url.pathname = `/${name}`
      spec = url.toString()
      dropDatabase = async () => {
        const d = await openDb(POSTGRES_URL!, { migrate: false, pool: 1 })
        await d.run(`DROP DATABASE ${name} WITH (FORCE)`)
        await d.close()
      }
    } else {
      spec = path.join(dir, 'two.db')
    }
    env = { AGENT_REGISTER_DB: spec, AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE: '1', AGENT_REGISTER_POLL_MS: '250' }
    token = /token:\s+(agr_\S+)/.exec(await cli('user', 'add', 'Salman Zafar'))![1]!
    await cli('project', 'add', 'demo', 'Demo')
    await cli('project', 'member', 'add', 'demo', 'sz')
    await cli('project', 'import', 'demo', await seedDemo(path.join(dir, 'demo-project')))
    const r = await receiverReady
    secret = /secret:\s+(whsec_\S+)/.exec(await cli('webhook', 'add', 'demo', r.url))![1]!
    const [pa, pb] = await Promise.all([spawnServer(env), spawnServer(env)])
    a = { ...pa, cookie: await signIn(pa) }
    b = { ...pb, cookie: '' }
    // a session made by one process works on the other: sessions live in the database
    b.cookie = a.cookie
    expect((await fetch(`${b.base}/p/demo/board`, { headers: { cookie: b.cookie }, redirect: 'manual' })).status).toBe(200)
  })

  afterAll(async () => {
    await stop(a)
    await stop(b)
    await dropDatabase?.()
  })

  it('says how it hears the other process', () => {
    const line = a.logs.join('')
    expect(line).toContain(backend === 'postgres' ? 'PostgreSQL LISTEN/NOTIFY' : 'by looking every 250 ms')
  })

  it('shows a change made through one process in a stream on the other within about a second', async () => {
    for (const [from, to] of [[a, b], [b, a]] as const) {
      const board = await stream(to, '/p/demo/events')
      const api = await stream(to, '/api/v1/p/demo/events/stream')
      await board.until(() => true)
      await api.until(() => true)
      await new Promise((r) => setTimeout(r, 150))
      const before = await tail(from)
      const started = Date.now()
      expect((await make(from, `via ${from.base}`)).status).toBe(302)
      const made = (await tail(from)) - before
      expect(made).toBeGreaterThan(0)
      for (const s of [board, api]) {
        const got = await s.until((ev) => ev.length >= made, 2000)
        expect(got.map((e) => e.id)).toEqual(range(before + 1, before + made))
      }
      expect(Date.now() - started).toBeLessThan(1800)
      // nothing arrives twice
      expect((await board.quiet(600)).map((e) => e.id)).toEqual(range(before + 1, before + made))
      await board.close()
      await api.close()
    }
  })

  it('shows a process its own change once, and only once', async () => {
    const s = await stream(a, '/p/demo/events')
    await s.until(() => true)
    await new Promise((r) => setTimeout(r, 150))
    const before = await tail(a)
    await make(a, 'own change')
    const made = (await tail(a)) - before
    await s.until((ev) => ev.length >= made, 2000)
    expect((await s.quiet(1200)).map((e) => e.id)).toEqual(range(before + 1, before + made))
    await s.close()
  })

  it('resumes from a cursor on the other process: exactly the events missed while away, in order', async () => {
    const live = await stream(a, '/p/demo/events')
    await live.until(() => true)
    await new Promise((r) => setTimeout(r, 150))
    const start = await tail(a)
    await make(b, 'before leaving')
    const seen = await tail(a)
    await live.until((ev) => ev.length >= seen - start, 2000)
    const cursor = live.events().at(-1)!.id
    expect(cursor).toBe(seen)
    await live.close()

    await make(a, 'missed one')
    await make(b, 'missed two')
    const missed = range(cursor + 1, await tail(b))
    expect(missed.length).toBeGreaterThan(1)

    const board = await stream(b, '/p/demo/events', { 'last-event-id': String(cursor) })
    expect((await board.until((ev) => ev.length >= missed.length, 2500)).map((e) => e.id)).toEqual(missed)
    expect((await board.quiet(400)).map((e) => e.id)).toEqual(missed)
    await board.close()
    const api = await stream(a, '/api/v1/p/demo/events/stream', { 'last-event-id': String(cursor) })
    expect((await api.until((ev) => ev.length >= missed.length, 2500)).map((e) => e.id)).toEqual(missed)
    await api.close()
  })

  it('sends every event to the webhook receiver once, in order, signed, whichever process made it', async () => {
    const r = await receiverReady
    const last = await tail(a)
    await r.waitFor(last, 6000)
    await new Promise((res) => setTimeout(res, 600))
    expect(r.hits.map((h) => h.json.id)).toEqual(range(1, last))
    for (const h of r.hits) {
      expect(verifySignature({ secret, timestamp: h.headers['x-register-timestamp'] as string, signature: h.headers['x-register-signature'] as string, body: h.body })).toBe(true)
    }
    expect(new Set(r.hits.map((h) => h.headers['x-register-delivery'])).size).toBe(last)
  })
})
