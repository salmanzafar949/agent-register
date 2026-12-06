import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDb } from '../src/sql/open'
import { authenticateToken, listTokens } from '../src/sql/people'
import { runCli } from '../src/team/cli'
import { fixtureV3, makeProject, tempDir } from './helpers'

function setup() {
  const dir = tempDir()
  const env = { AGENT_REGISTER_DB: path.join(dir, 'cli.db') }
  const run = async (...args: string[]) => {
    const out: string[] = []
    const err: string[] = []
    const code = await runCli(args, env, { out: (l) => out.push(l), err: (l) => err.push(l) })
    return { code, out: out.join('\n'), err: err.join('\n') }
  }
  return { dir, env, run }
}

describe('register-server commands', () => {
  it('prints help, and a usage error for an unknown command', async () => {
    const { run } = setup()
    const help = await run('help')
    expect(help.code).toBe(0)
    expect(help.out).toContain('AGENT_REGISTER_ALLOWED_HOSTS')
    const bad = await run('frobnicate')
    expect(bad.code).toBe(2)
    expect(bad.err).toContain('Unknown command')
  })

  it('says clearly when the database is not configured', async () => {
    const out: string[] = []
    const code = await runCli(['user', 'list'], {}, { out: () => undefined, err: (l) => out.push(l) })
    expect(code).toBe(1)
    expect(out.join()).toContain('AGENT_REGISTER_DB is not set')
  })

  it('migrates, and says so when there is nothing to do', async () => {
    const { run } = setup()
    expect((await run('migrate')).out).toContain('Applied migrations: 1, 2')
    expect((await run('migrate')).out).toContain('up to date')
  })

  it('adds a person and prints the code and a token once; only the hash is kept', async () => {
    const { run, env } = setup()
    const r = await run('user', 'add', 'Salman', 'Zafar')
    expect(r.code).toBe(0)
    expect(r.out).toMatch(/code:\s+sz/)
    const token = /token:\s+(agr_\S+)/.exec(r.out)![1]!
    const db = await openDb(env.AGENT_REGISTER_DB)
    expect((await authenticateToken(db, token))?.person.code).toBe('sz')
    expect(JSON.stringify(await db.all('SELECT * FROM tokens'))).not.toContain(token)
    await db.close()
    const list = await run('user', 'list')
    expect(list.out).toContain('Salman Zafar')
    expect(list.out).not.toContain(token)
    expect((await run('token', 'list')).out).not.toContain(token)
    expect((await run('user', 'add', '')).code).toBe(2)
  })

  it('makes and revokes tokens, and disables a person', async () => {
    const { run, env } = setup()
    await run('user', 'add', 'Ada Khan')
    const added = await run('token', 'add', 'ak', 'ci', 'runner')
    expect(added.code).toBe(0)
    const token = /token:\s+(agr_\S+)/.exec(added.out)![1]!
    const id = /token id:\s+(\S+)/.exec(added.out)![1]!
    const db = await openDb(env.AGENT_REGISTER_DB)
    expect((await listTokens(db, 'ak')).find((t) => t.id === id)?.label).toBe('ci runner')
    expect(await authenticateToken(db, token)).toBeDefined()
    expect((await run('token', 'revoke', id)).code).toBe(0)
    expect(await authenticateToken(db, token)).toBeUndefined()
    expect((await run('token', 'revoke', 'tk_nope')).code).toBe(1)
    const first = /token:\s+(agr_\S+)/.exec((await run('token', 'add', 'ak')).out)![1]!
    expect((await run('user', 'disable', 'ak')).code).toBe(0)
    expect(await authenticateToken(db, first)).toBeUndefined()
    expect((await run('user', 'list')).out).toContain('disabled')
    expect((await run('token', 'add', 'ak')).code).toBe(1)
    expect((await run('user', 'disable', 'zz')).err).toContain('No person has the code zz')
    await db.close()
  })

  it('adds a project and members, refuses a bad or repeated ID, and lists them', async () => {
    const { run } = setup()
    await run('user', 'add', 'Salman Zafar')
    await run('user', 'add', 'Ada Khan')
    expect((await run('project', 'add', 'web-app', 'The', 'Web', 'App')).code).toBe(0)
    expect((await run('project', 'add', 'web-app', 'again')).code).toBe(1)
    expect((await run('project', 'add', 'Bad/ID', 'x')).code).toBe(2)
    expect((await run('project', 'member', 'add', 'web-app', 'sz')).out).toContain('Added sz')
    expect((await run('project', 'member', 'add', 'web-app', 'sz')).out).toContain('already')
    await run('project', 'member', 'add', 'web-app', 'ak')
    expect((await run('project', 'list')).out).toMatch(/web-app\s+The Web App\s+0\s+ak,sz/)
    expect((await run('project', 'member', 'remove', 'web-app', 'ak')).out).toContain('Removed ak')
    expect((await run('project', 'member', 'remove', 'web-app', 'ak')).out).toContain('was not a member')
    expect((await run('project', 'member', 'add', 'nope', 'sz')).code).toBe(1)
    expect((await run('project', 'member', 'add', 'web-app', 'zz')).code).toBe(1)
    expect((await run('project', 'member', 'add', 'web-app')).code).toBe(2)
  })

  it('imports a register folder (or a project root) and exports it back', async () => {
    const { run, dir } = setup()
    const { root, project } = makeProject(fixtureV3())
    const imported = await run('project', 'import', 'demo', root)
    expect(imported.code).toBe(0)
    expect(imported.out).toMatch(/Imported \d+ files/)
    expect((await run('project', 'import', 'demo', root)).code).toBe(1)
    const viaRoot = await run('project', 'import', 'second', project)
    expect(viaRoot.out).toContain(root)
    const out = path.join(dir, 'exported')
    expect((await run('project', 'export', 'demo', out)).code).toBe(0)
    for (const rel of ['tasks/index', 'sprints/index']) expect(fs.readFileSync(path.join(out, rel), 'utf8')).toBe(fs.readFileSync(path.join(root, rel), 'utf8'))
    expect((await run('project', 'export', 'demo', out)).code).toBe(1)
    expect((await run('project', 'export', 'nope', path.join(dir, 'x'))).code).toBe(1)
    expect((await run('project', 'import', 'x', path.join(dir, 'missing'))).code).toBe(1)
  })
})
