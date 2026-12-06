// A server over a temp SQLite database, for the tests of server mode: people, a project with the V3 fixture, members.
import path from 'node:path'
import type { EventBus } from '../src/core/bus'
import { createApp } from '../src/server/app'
import type { Db } from '../src/sql/db'
import { openDb } from '../src/sql/open'
import { addMember, addToken, createPerson, type Person } from '../src/sql/people'
import { createProject } from '../src/sql/projects'
import { SqlFiles } from '../src/sql/sql-files'
import { ServerWorkspace, type ServerWorkspaceOptions } from '../src/team/server-workspace'
import { afterAll } from 'vitest'
import { fixtureV3, freshDb, tempDir } from './helpers'

export const NOW = new Date(2026, 9, 2, 12, 0, 0)

const closers: (() => Promise<void>)[] = []
afterAll(async () => {
  for (const close of closers.splice(0)) await close().catch(() => undefined)
})

export interface Who { person: Person; token: string; tokenId: string }

export interface Team {
  db: Db
  /** The SQLite file, when the database is one ('' on PostgreSQL). */
  dbPath: string
  ws: ServerWorkspace
  app: ReturnType<typeof createApp>
  /** Two people who are members of `demo`, and one who is not. */
  sz: Who
  ak: Who
  outsider: Who
  /** Sign in with a token; resolves to the Cookie header value. */
  signIn(token: string): Promise<string>
  /** A request as a signed-in person; same-origin for anything but GET. */
  as(cookie: string, url: string, init?: RequestInit & { form?: Record<string, string> }): Promise<Response>
}

async function person(db: Db, name: string): Promise<Who> {
  const p = await createPerson(db, name)
  const { token, id } = await addToken(db, p.code, 'test')
  return { person: p, token, tokenId: id }
}

/** Add a person who is a member of `demo`, with a token. */
export async function addPersonTo(t: Pick<Team, 'db'>, name: string, project = 'demo'): Promise<Who> {
  const who = await person(t.db, name)
  await addMember(t.db, project, who.person.code)
  return who
}

export interface TeamOptions extends ServerWorkspaceOptions {
  files?: Record<string, string>
  project?: boolean
  backend?: 'sqlite' | 'postgres'
  /** Use this (migrated) database instead of making one. */
  db?: Db
  /** Makes the bus once the database is open (a cluster bus needs it). */
  makeBus?: (db: Db) => EventBus
}

/** Another server over the same database as `team`: its own connection, workspace and app, the same people and project. */
export async function joinTeam(team: Team, db: Db, wsOpts: ServerWorkspaceOptions & { makeBus?: (db: Db) => EventBus } = {}): Promise<Team> {
  const { makeBus, ...rest } = wsOpts
  const ws = new ServerWorkspace(db, { ...rest, ...(makeBus ? { bus: makeBus(db) } : {}) })
  const app = createApp({ now: () => (rest.now ? new Date(rest.now()) : NOW), workspace: ws })
  return { ...team, db, ws, app, ...methods(app, ws) }
}

/** `signIn` and `as` for an app. */
function methods(app: ReturnType<typeof createApp>, _ws: ServerWorkspace): Pick<Team, 'signIn' | 'as'> {
  return {
    async signIn(token) {
      const res = await app.request('/sign-in', { method: 'POST', body: new URLSearchParams({ token }), headers: { origin: 'http://localhost' } })
      if (res.status !== 303) throw new Error(`sign-in gave ${res.status}`)
      return res.headers.get('set-cookie')!.split(';')[0]!
    },
    async as(cookie, url, init = {}) {
      const { form, ...rest } = init
      const method = rest.method ?? (form ? 'POST' : 'GET')
      return await app.request(url, {
        ...rest, method, ...(form ? { body: new URLSearchParams(form) } : {}),
        headers: { cookie, ...(method === 'GET' ? {} : { origin: 'http://localhost' }), ...(rest.headers as Record<string, string> | undefined) },
      })
    },
  }
}

export async function makeTeam(opts: TeamOptions = {}): Promise<Team> {
  const { backend, files: given, project: withProject, makeBus, db: givenDb, ...wsOpts } = opts
  let db: Db
  let dbPath = ''
  if (givenDb) {
    db = givenDb
  } else if (backend === 'postgres') {
    db = await freshDb('postgres')
  } else {
    dbPath = path.join(tempDir(), 'team.db')
    db = await openDb(dbPath)
    closers.push(() => db.close())
  }
  const sz = await person(db, 'Salman Zafar')
  const ak = await person(db, 'Ada Khan')
  const outsider = await person(db, 'Olive Stranger')
  if (withProject !== false) {
    await createProject(db, 'demo', 'Demo')
    const files = new SqlFiles(db, 'demo')
    for (const [rel, text] of Object.entries(given ?? fixtureV3())) await files.write(rel, text)
    await addMember(db, 'demo', sz.person.code)
    await addMember(db, 'demo', ak.person.code)
  }
  const ws = new ServerWorkspace(db, { ...wsOpts, ...(makeBus ? { bus: makeBus(db) } : {}) })
  const app = createApp({ now: () => (wsOpts.now ? new Date(wsOpts.now()) : NOW), workspace: ws })
  return { db, dbPath, ws, app, sz, ak, outsider, ...methods(app, ws) }
}

export interface SseEvent { id: number; type: string; task: string; text: string; data: Record<string, unknown> }

/** A server-sent events response, read as it arrives. */
export function readSse(res: Response) {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const events = (): SseEvent[] =>
    text.split('\n\n').filter((m) => m.includes('data: ')).map((m) => {
      const data = JSON.parse(m.split('\n').find((l) => l.startsWith('data: '))!.slice(6)) as SseEvent
      return { ...data, id: Number(m.split('\n').find((l) => l.startsWith('id: '))!.slice(4)) }
    })
  /** Read until `done(events)` holds, or fail after `ms`. */
  const until = async (done: (events: SseEvent[]) => boolean, ms = 3000): Promise<SseEvent[]> => {
    const deadline = Date.now() + ms
    while (!done(events())) {
      const left = deadline - Date.now()
      if (left <= 0) throw new Error(`the stream never got there; it holds ${JSON.stringify(events().map((e) => e.id))} and ${JSON.stringify(text.slice(-200))}`)
      const chunk = await Promise.race([reader.read(), new Promise<undefined>((r) => setTimeout(r, left))])
      if (!chunk) continue
      if (chunk.done) throw new Error('the stream ended')
      text += decoder.decode(chunk.value, { stream: true })
    }
    return events()
  }
  /** Read for `ms` and return what arrived. */
  const quiet = async (ms: number): Promise<SseEvent[]> => {
    await until(() => false, ms).catch(() => undefined)
    return events()
  }
  return { until, quiet, events, close: () => reader.cancel().catch(() => undefined) }
}

export interface Hit { headers: Record<string, string | string[] | undefined>; body: string; at: number; json: Record<string, any> }

/** A webhook receiver on a spare loopback port. `respond` decides each answer (default 200); it may be slow, or never answer. */
export async function startReceiver(respond?: (hit: Hit, n: number, res: import('node:http').ServerResponse) => void) {
  const http = await import('node:http')
  const hits: Hit[] = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString()
      let json: Record<string, any> = {}
      try { json = JSON.parse(body) } catch { /* not JSON */ }
      const hit = { headers: req.headers, body, at: Date.now(), json }
      hits.push(hit)
      if (respond) respond(hit, hits.length, res)
      else res.end('ok')
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const close = () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections() })
  closers.push(close)
  const port = (server.address() as import('node:net').AddressInfo).port
  return {
    hits, port, url: `http://127.0.0.1:${port}/hook`, close,
    /** Wait until `n` requests have come, or fail after `ms`. */
    async waitFor(n: number, ms = 3000) {
      const deadline = Date.now() + ms
      while (hits.length < n) {
        if (Date.now() > deadline) throw new Error(`the receiver got ${hits.length} requests, not ${n}`)
        await new Promise((r) => setTimeout(r, 15))
      }
    },
  }
}
