// A server over a temp SQLite database, for the tests of server mode: people, a project with the V3 fixture, members.
import path from 'node:path'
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

export async function makeTeam(opts: ServerWorkspaceOptions & { files?: Record<string, string>; project?: boolean; backend?: 'sqlite' | 'postgres' } = {}): Promise<Team> {
  const { backend, files: given, project: withProject, ...wsOpts } = opts
  let db: Db
  if (backend === 'postgres') {
    db = await freshDb('postgres')
  } else {
    db = await openDb(path.join(tempDir(), 'team.db'))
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
  const ws = new ServerWorkspace(db, wsOpts)
  const app = createApp({ now: () => (wsOpts.now ? new Date(wsOpts.now()) : NOW), workspace: ws })
  const team: Team = {
    db, ws, app, sz, ak, outsider,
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
  return team
}
