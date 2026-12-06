// Helpers for the tests of the sync client: a real HTTP server over a team database, and folders of people who run `register` in them.
import fs from 'node:fs'
import path from 'node:path'
import { serve } from '@hono/node-server'
import { afterAll } from 'vitest'
import { runClient } from '../src/client/cli'
import { type Host } from '../src/client/session'
import { allFiles } from '../src/sql/transfer'
import { createMistake, createTask, saveMemory } from '../src/core/write'
import { type Who, type Team, makeTeam, type TeamOptions } from './team-helpers'
import { makeProject, tempDir } from './helpers'

const closers: (() => Promise<void>)[] = []
afterAll(async () => {
  for (const close of closers.splice(0).reverse()) await close().catch(() => undefined)
})

export const TODAY = '2026-10-08'
export const T1 = 'T-20261008-sz-1'
export const T2 = 'T-20261008-sz-2'
export const T3 = 'T-20261008-sz-3'

/** A small, healthy register: three open cards, one mistake rule for cards tagged auth. */
export async function smallRegister(): Promise<Record<string, string>> {
  const { files, root } = makeProject()
  const actor = 'seed/sz'
  await createTask(files, { title: 'Fix login redirect', tags: ['auth'], goal: 'After login the user lands on the page they asked for.', initials: 'sz', today: TODAY, actor })
  await createTask(files, { title: 'Add search endpoint', tags: ['api'], goal: 'GET /search returns matching invoices.', initials: 'sz', today: TODAY, actor })
  await createTask(files, { title: 'Update the docs', tags: ['docs'], goal: 'Describe the new login flow.', initials: 'sz', today: TODAY, actor })
  await createMistake(files, { taskId: T3, summary: 'refresh the token', tags: ['auth'], body: '## What happened\nLogin failed on a stale token.\n\n## Rule for next time\nRefresh the token before each login step.\n', initials: 'sz', today: TODAY, actor })
  void saveMemory
  const out: Record<string, string> = {}
  for (const rel of await allFiles(files)) out[rel] = fs.readFileSync(path.join(root, rel), 'utf8')
  return out
}

export interface Http { url: string; close(): Promise<void> }

export async function listen(team: Team, port = 0): Promise<Http> {
  const server = await new Promise<ReturnType<typeof serve>>((resolve, reject) => {
    const s = serve({ fetch: team.app.fetch, port, hostname: '127.0.0.1' }, () => resolve(s))
    s.on('error', reject)
  })
  const actual = (server.address() as import('node:net').AddressInfo).port
  const close = () => new Promise<void>((resolve) => { server.close(() => resolve()); (server as { closeAllConnections?: () => void }).closeAllConnections?.() })
  closers.push(close)
  return { url: `http://127.0.0.1:${actual}`, close }
}

export interface Served { team: Team; http: Http }

export async function serveTeam(opts: TeamOptions = {}): Promise<Served> {
  const backend = process.env.TEST_CLIENT_BACKEND === 'postgres' ? ('postgres' as const) : undefined
  const team = await makeTeam({ files: await smallRegister(), now: () => Date.now(), heartbeatMs: 1000, ...(backend ? { backend } : {}), ...opts })
  return { team, http: await listen(team) }
}

export interface Run { code: number; out: string; err: string }

export interface Folder {
  home: string
  root: string
  reg: string
  who: Who
  run(args: string[], extra?: { env?: Record<string, string>; stdin?: string; cwd?: string }): Promise<Run>
  read(rel: string): string
  write(rel: string, text: string): void
  has(rel: string): boolean
  remove(rel: string): void
  /** Replace text in a file of the mirror. */
  edit(rel: string, from: string | RegExp, to: string): void
}

/** A project folder for a person: logged in with their token and linked to `demo`. */
export async function makeFolder(http: Http, who: Who, o: { agent?: string; link?: boolean; login?: boolean; project?: string; home?: string; root?: string } = {}): Promise<Folder> {
  const home = o.home ?? tempDir()
  const root = o.root ?? tempDir()
  const reg = path.join(root, '.register')
  const f: Folder = {
    home, root, reg, who,
    async run(args, extra = {}) {
      const out: string[] = []
      const err: string[] = []
      const host: Host = {
        env: { AGENT_REGISTER_HOME: home, ...(o.agent ? { AGENT_REGISTER_AGENT: o.agent } : {}), ...extra.env },
        cwd: extra.cwd ?? root,
        io: { out: (l) => out.push(l), err: (l) => err.push(l) },
        ...(extra.stdin !== undefined ? { stdin: (await import('node:stream')).Readable.from([extra.stdin]) } : {}),
      }
      const code = await runClient(args, host)
      return { code, out: out.join('\n'), err: err.join('\n') }
    },
    read: (rel) => fs.readFileSync(path.join(reg, rel), 'utf8'),
    write(rel, text) {
      fs.mkdirSync(path.dirname(path.join(reg, rel)), { recursive: true })
      fs.writeFileSync(path.join(reg, rel), text)
    },
    has: (rel) => fs.existsSync(path.join(reg, rel)),
    remove: (rel) => fs.rmSync(path.join(reg, rel), { recursive: true, force: true }),
    edit(rel, from, to) {
      const before = f.read(rel)
      const after = before.replace(from, to)
      if (after === before) throw new Error(`edit of ${rel} changed nothing (${String(from)})`)
      f.write(rel, after)
    },
  }
  if (o.login !== false) {
    const r = await f.run(['login', http.url], { stdin: `${who.token}\n` })
    if (r.code !== 0) throw new Error(`login failed: ${r.err}${r.out}`)
    if (o.link !== false) {
      const l = await f.run(['link', o.project ?? 'demo'])
      if (l.code !== 0) throw new Error(`link failed: ${l.err}${l.out}`)
    }
  }
  return f
}

export const waitFor = async (what: string, ok: () => boolean | Promise<boolean>, ms = 4000): Promise<number> => {
  const start = Date.now()
  while (!(await ok())) {
    if (Date.now() - start > ms) throw new Error(`gave up waiting for: ${what}`)
    await new Promise((r) => setTimeout(r, 25))
  }
  return Date.now() - start
}

export interface Watching { out: string[]; stop(): Promise<number> }

/** `register sync --watch` in a folder, in this process, until `stop()`. */
export async function startWatch(f: Folder, args: string[] = [], o: { agent?: string } = {}): Promise<Watching> {
  const out: string[] = []
  const stop = new AbortController()
  const host: Host = {
    env: { AGENT_REGISTER_HOME: f.home, ...(o.agent ? { AGENT_REGISTER_AGENT: o.agent } : {}) },
    cwd: f.root,
    io: { out: (l) => out.push(l), err: (l) => out.push(l) },
  }
  const done = runClient(['sync', '--watch', ...args], host, stop.signal)
  await waitFor('the watch to start', () => out.some((l) => l.startsWith('Watching')), 10_000)
  return { out, stop: async () => { stop.abort(); return done } }
}
