// The real server: `register-server serve` started as a process on a spare port over a temp SQLite file, and driven
// over HTTP. People, the project and its members are made with the command line, as an operator would.
import { type ChildProcess, spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { seedDemo } from '../scripts/seed-demo'
import { runCli } from '../src/team/cli'
import { tempDir } from './helpers'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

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

let child: ChildProcess
let base = ''
let env: Record<string, string>
const logs: string[] = []
const tokens: Record<string, string> = {}

async function cli(...args: string[]): Promise<string> {
  const out: string[] = []
  const code = await runCli(args, env, { out: (l) => out.push(l), err: (l) => out.push(l) })
  if (code !== 0) throw new Error(`register-server ${args.join(' ')} -> ${code}: ${out.join('\n')}`)
  return out.join('\n')
}

beforeAll(async () => {
  const dir = tempDir()
  env = { AGENT_REGISTER_DB: path.join(dir, 'e2e.db') }
  const a = await cli('user', 'add', 'Salman Zafar')
  tokens.sz = /token:\s+(agr_\S+)/.exec(a)![1]!
  const b = await cli('user', 'add', 'Ada Khan')
  tokens.ak = /token:\s+(agr_\S+)/.exec(b)![1]!
  const c = await cli('user', 'add', 'Olive Stranger')
  tokens.os = /token:\s+(agr_\S+)/.exec(c)![1]!
  await cli('project', 'add', 'demo', 'Demo')
  await cli('project', 'member', 'add', 'demo', 'sz')
  await cli('project', 'member', 'add', 'demo', 'ak')
  const folder = path.join(dir, 'demo-project')
  await cli('project', 'import', 'demo', await seedDemo(folder))

  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  child = spawn(process.execPath, ['--import', 'tsx', 'src/server-main.ts', 'serve'], {
    cwd: APP, env: { ...process.env, ...env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout!.on('data', (d) => logs.push(String(d)))
  child.stderr!.on('data', (d) => logs.push(String(d)))
  const deadline = Date.now() + 30_000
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
})

afterAll(async () => {
  child?.kill('SIGTERM')
  await new Promise((r) => (child?.exitCode !== null ? r(undefined) : child.once('exit', r)))
})

const api = (who: string, url: string, init: RequestInit & { agent?: string } = {}) => {
  const { agent, ...rest } = init
  return fetch(`${base}/api/v1${url}`, { ...rest, headers: { authorization: `Bearer ${tokens[who]}`, ...(agent ? { 'x-agent': agent } : {}), ...(rest.headers as Record<string, string>) } })
}

async function signIn(who: string): Promise<string> {
  const res = await fetch(`${base}/sign-in`, { method: 'POST', redirect: 'manual', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: tokens[who]! }) })
  expect(res.status).toBe(303)
  return res.headers.get('set-cookie')!.split(';')[0]!
}

const page = (cookie: string, url: string, init: RequestInit = {}) =>
  fetch(`${base}${url}`, { redirect: 'manual', ...init, headers: { cookie, ...(init.method && init.method !== 'GET' ? { origin: base, 'content-type': 'application/x-www-form-urlencoded' } : {}), ...(init.headers as Record<string, string>) } })

describe('the real server', () => {
  it('starts, and said where it listens without printing a token', () => {
    const out = logs.join('')
    expect(out).toContain(`http://127.0.0.1:${new URL(base).port}`)
    for (const t of Object.values(tokens)) expect(out).not.toContain(t)
  })

  it('needs a session for every page and POST, and sets the cookie with the right attributes', async () => {
    const page1 = await fetch(`${base}/p/demo/board`, { redirect: 'manual' })
    expect(page1.status).toBe(303)
    expect(page1.headers.get('location')).toContain('/sign-in?next=')
    expect((await fetch(`${base}/p/demo/tasks`, { method: 'POST', headers: { origin: base }, body: new URLSearchParams({ title: 'x' }) })).status).toBe(401)
    const res = await fetch(`${base}/sign-in`, { method: 'POST', redirect: 'manual', headers: { origin: base }, body: new URLSearchParams({ token: tokens.sz! }) })
    const cookie = res.headers.get('set-cookie')!
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Strict/)
    expect(cookie).toMatch(/Path=\//)
    expect(cookie).not.toMatch(/Secure/)
  })

  it('refuses a foreign Host and a POST without a same-origin Origin', async () => {
    const cookie = await signIn('sz')
    // fetch will not let a script set Host, so use a raw request.
    const status = await new Promise<number>((resolve, reject) => {
      const s = net.connect(Number(new URL(base).port), '127.0.0.1', () => s.write('GET /sign-in HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n'))
      let data = ''
      s.on('data', (d) => { data += d })
      s.on('end', () => resolve(Number(/^HTTP\/1\.1 (\d+)/.exec(data)![1])))
      s.on('error', reject)
    })
    expect(status).toBe(403)
    expect((await fetch(`${base}/p/demo/tasks`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ title: 'x' }) })).status).toBe(403)
    expect((await fetch(`${base}/p/demo/tasks`, { method: 'POST', headers: { cookie, origin: 'http://evil.example' }, body: new URLSearchParams({ title: 'x' }) })).status).toBe(403)
  })

  it('shows a member the imported board, a task, the sprints, the artifacts and the health page', async () => {
    const cookie = await signIn('ak')
    for (const url of ['/', '/p/demo/board', '/p/demo/sprints', '/p/demo/tasks', '/p/demo/artifacts', '/p/demo/health', '/p/demo/memory', '/p/demo/mistakes', '/p/demo']) {
      const res = await page(cookie, url)
      expect(res.status, url).toBe(200)
      expect(res.headers.get('content-security-policy')).toContain("script-src 'self'")
    }
    const board = await (await page(cookie, '/p/demo/board')).text()
    expect(board).toContain('Signed in as')
    const first = /href="(\/p\/demo\/tasks\/[^"]+)"/.exec(board)![1]!
    expect((await page(cookie, first)).status).toBe(200)
  })

  it('hides the project from a person who is not a member', async () => {
    const cookie = await signIn('os')
    expect(await (await page(cookie, '/')).text()).toContain('not a member of any project')
    expect((await page(cookie, '/p/demo/board')).status).toBe(404)
    expect((await api('os', '/p/demo/rev')).status).toBe(404)
    expect((await (await api('os', '/projects')).json()).projects).toEqual([])
  })

  it('makes a task through the form with the person code in its ID, and claims it as <name>/<code>', async () => {
    const cookie = await signIn('sz')
    const made = await page(cookie, '/p/demo/tasks', { method: 'POST', body: new URLSearchParams({ title: 'End to end card', goal: 'Works' }) })
    expect(made.status).toBe(302)
    const location = made.headers.get('location')!
    expect(decodeURIComponent(location)).toMatch(/\/tasks\/T-\d{8}-sz-\d+$/)
    const claim = await page(cookie, `${location}/claim`, { method: 'POST', body: new URLSearchParams({}) })
    expect(claim.status).toBe(302)
    const html = await (await page(cookie, location)).text()
    expect(html).toContain('salman-zafar/sz')
    const move = await page(cookie, `${location}/move`, { method: 'POST', body: new URLSearchParams({ status: 'in review', confirm: '1', back: '/p/demo/board' }) })
    expect(move.status).toBe(302)
    // the other person, after a reload
    const other = await signIn('ak')
    const board = await (await page(other, '/p/demo/board')).text()
    const col = board.split('<section class="board-column" data-stage="in review"')[1]!.split('</section>')[0]!
    expect(col).toContain('End to end card')
  })

  it('shows a move made by one signed-in person in the other person\'s event stream, and the stream resumes from an event ID', async () => {
    const a = await signIn('sz')
    const b = await signIn('ak')
    expect(a).not.toBe(b) // two sessions, two cookie jars
    const made = await page(a, '/p/demo/tasks', { method: 'POST', body: new URLSearchParams({ title: 'Live card', goal: 'Moves' }) })
    const card = made.headers.get('location')!

    const listen = async (headers: Record<string, string>) => {
      const abort = new AbortController()
      const res = await fetch(`${base}/p/demo/events`, { headers: { cookie: b, ...headers }, signal: abort.signal })
      expect(res.headers.get('content-type')).toContain('text/event-stream')
      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      let text = ''
      const until = async (want: string) => {
        const deadline = Date.now() + 5000
        while (!text.includes(want)) {
          if (Date.now() > deadline) throw new Error(`never saw ${want} in ${text}`)
          const chunk = await Promise.race([reader.read(), new Promise<undefined>((r) => setTimeout(r, 200))])
          if (chunk && !chunk.done) text += decoder.decode(chunk.value, { stream: true })
        }
        return text
      }
      return { until, text: () => text, close: () => abort.abort() }
    }

    const live = await listen({})
    await live.until(': connected')
    const move = await page(a, `${card}/move`, { method: 'POST', body: new URLSearchParams({ status: 'in review', confirm: '1', back: '/p/demo/board' }) })
    expect(move.status).toBe(302)
    await live.until('"to":"in review"')
    const id = Number(/"to":"in review"[^\n]*\nid: (\d+)/.exec(live.text())![1])
    expect(JSON.parse(/data: (.*"to":"in review".*)/.exec(live.text())![1]!).actor).toBe('salman-zafar/sz')
    live.close()

    // a client that was away asks again from the event before, and gets that one move and nothing older
    const back = await listen({ 'last-event-id': String(id - 1) })
    await back.until('"to":"in review"')
    expect(back.text()).not.toContain('"type":"created"')
    back.close()
  })

  it('round-trips a file over the API with revisions and conflicts, and a batch is all or nothing', async () => {
    const created = await api('sz', '/p/demo/files/artifacts/e2e/note.md', { method: 'PUT', body: 'one', headers: { 'if-match-rev': '0' }, agent: 'claude-code' })
    expect(created.status).toBe(201)
    const { rev } = await created.json()
    const read = await api('ak', '/p/demo/files/artifacts/e2e/note.md')
    expect(await read.text()).toBe('one')
    expect(read.headers.get('x-register-rev')).toBe(String(rev))
    expect((await api('ak', '/p/demo/files/artifacts/e2e/note.md', { method: 'PUT', body: 'two', headers: { 'if-match-rev': String(rev) }, agent: 'cursor' })).status).toBe(200)
    const stale = await api('sz', '/p/demo/files/artifacts/e2e/note.md', { method: 'PUT', body: 'three', headers: { 'if-match-rev': String(rev) } })
    expect(stale.status).toBe(409)
    expect((await stale.json()).error.code).toBe('conflict')
    const changes = (await (await api('sz', `/p/demo/changes?since=${rev - 1}`)).json()).changes
    expect(changes.find((c: { path: string }) => c.path === 'artifacts/e2e/note.md')).toMatchObject({ by: 'cursor/ak' })

    const before = (await (await api('sz', '/p/demo/rev')).json()).rev
    const bad = await api('sz', '/p/demo/batch', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ops: [{ op: 'put', path: 'artifacts/e2e/b1.md', content: 'x', if_rev: 0 }, { op: 'put', path: 'artifacts/e2e/note.md', content: 'y', if_rev: 1 }] }),
    })
    expect(bad.status).toBe(409)
    expect((await api('sz', '/p/demo/rev').then((r) => r.json())).rev).toBe(before)
    expect((await api('sz', '/p/demo/files/artifacts/e2e/b1.md')).status).toBe(404)
  })

  it('refuses a revoked token and a disabled person over HTTP', async () => {
    const extra = await cli('token', 'add', 'ak', 'temp')
    tokens.temp = /token:\s+(agr_\S+)/.exec(extra)![1]!
    const id = /token id:\s+(\S+)/.exec(extra)![1]!
    expect((await api('temp', '/me')).status).toBe(200)
    await cli('token', 'revoke', id)
    expect((await api('temp', '/me')).status).toBe(401)

    await cli('user', 'add', 'Temp Person')
    const out = await cli('token', 'add', 'tp', 'x')
    tokens.tp = /token:\s+(agr_\S+)/.exec(out)![1]!
    const cookie = await signIn('tp')
    expect((await api('tp', '/me')).status).toBe(200)
    await cli('user', 'disable', 'tp')
    expect((await api('tp', '/me')).status).toBe(401)
    expect((await page(cookie, '/')).status).toBe(303)
  })
})
