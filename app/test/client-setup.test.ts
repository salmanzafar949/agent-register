// login, link, status and the files the client keeps; what is never printed; offline.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { T1, listen, makeFolder, serveTeam } from './client-helpers'
import { tempDir } from './helpers'

const t1 = `tasks/${T1}-fix-login-redirect.md`

describe('login, link and unlink', () => {
  it('login reads the token from standard input or the environment, checks it, and stores it with mode 0600 keyed by server', async () => {
    const { team, http } = await serveTeam()
    const f = await makeFolder(http, team.sz, { login: false })
    const bad = await f.run(['login', http.url], { stdin: 'agr_not_a_token\n' })
    expect(bad.code).toBe(1)
    expect(bad.err).toContain('does not accept')
    expect(fs.existsSync(path.join(f.home, 'credentials.json'))).toBe(false)
    const ok = await f.run(['login', http.url], { stdin: `${team.sz.token}\n` })
    expect(ok.code, ok.err).toBe(0)
    expect(ok.out).toContain('Salman Zafar')
    const file = path.join(f.home, 'credentials.json')
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).servers)).toEqual([http.url])
    const viaEnv = await f.run(['login', `${http.url}/`], { env: { AGENT_REGISTER_TOKEN: team.ak.token } })
    expect(viaEnv.out).toContain('Ada Khan')
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).servers[http.url].token).toBe(team.ak.token)
    // never from an argument
    const arg = await f.run(['login', http.url, team.sz.token])
    expect(arg.code).toBe(2)
    expect(arg.err + arg.out).not.toContain(team.sz.token)
    expect((await f.run(['whoami'])).out).toContain('Ada Khan')
    expect((await f.run(['logout'])).out).toContain('Logged out')
    expect((await f.run(['whoami'])).code).toBe(2)
  })

  it('link records only the server and project in a dot file inside .register, and keeps sync state in the home folder', async () => {
    const { team, http } = await serveTeam()
    const f = await makeFolder(http, team.sz, { link: false })
    const r = await f.run(['link', 'demo', '--agent', 'claude-code'])
    expect(r.code, r.err).toBe(0)
    expect(r.out).toContain('Initials: sz')
    expect(JSON.parse(f.read('.link.json'))).toEqual({ server: http.url, project: 'demo' })
    expect(f.read('.link.json')).not.toContain(team.sz.token)
    await f.run(['sync'])
    const stateDir = path.join(f.home, 'client')
    expect(fs.readdirSync(stateDir).some((n) => n.endsWith('.json'))).toBe(true)
    expect(fs.readdirSync(f.reg).filter((n) => n.startsWith('.'))).toEqual(['.link.json'])
    // the folder's default agent name is used when nothing else says
    await f.run(['take', T1])
    expect(f.read(t1)).toContain('claimed_by: claude-code/sz')
    // a project you are not in is refused, and says which you are in
    const bad = await f.run(['link', 'nosuch'])
    expect(bad.code).toBe(2)
    expect(bad.err).toContain('demo')
    // unlink removes the link and the state, and leaves the files
    expect((await f.run(['unlink'])).code).toBe(0)
    expect(f.has('.link.json')).toBe(false)
    expect(f.has(t1)).toBe(true)
    expect((await f.run(['sync'])).code).toBe(5)
  })

  it('names the agent from --agent, then the environment, then the folder default, then "agent"', async () => {
    const { team, http } = await serveTeam()
    const f = await makeFolder(http, team.sz, { link: false })
    await f.run(['link', 'demo'])
    expect((await f.run(['whoami'])).out).toContain('agent/sz')
    expect((await f.run(['whoami'], { env: { AGENT_REGISTER_AGENT: 'from-env' } })).out).toContain('from-env/sz')
    expect((await f.run(['whoami', '--agent', 'Flag'], { env: { AGENT_REGISTER_AGENT: 'from-env' } })).out).toContain('flag/sz')
    await f.run(['link', 'demo', '--agent', 'folder-default'])
    expect((await f.run(['whoami'])).out).toContain('folder-default/sz')
    expect((await f.run(['whoami'], { env: { AGENT_REGISTER_AGENT: 'from-env' } })).out).toContain('from-env/sz')
    expect((await f.run(['whoami', '--agent', 'bad name!'])).code).toBe(2)
  })

  it('status says the server, project, who you are, what you hold, what differs and what is queued', async () => {
    const { team, http } = await serveTeam()
    const f = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await f.run(['sync'])
    await f.run(['take', T1])
    f.edit(t1, '## Goal', '## Goal\nChanged.')
    f.write('artifacts/new.txt', 'x')
    const r = await f.run(['status'])
    expect(r.code, r.err).toBe(0)
    expect(r.out).toContain(http.url)
    expect(r.out).toContain('Salman Zafar (sz), as claude-code/sz')
    expect(r.out).toContain(`Holding:  ${T1}`)
    expect(r.out).toContain(`${t1} (changed)`)
    expect(r.out).toContain('artifacts/new.txt (new)')
    const j = JSON.parse((await f.run(['status', '--json'])).out)
    expect(j.holding).toEqual([T1])
    expect(j.local_changes.modified).toEqual([t1])
    await http.close()
    expect((await f.run(['status'])).out).toContain('cannot be reached')
  })
})

describe('what is never printed', () => {
  it('keeps the token out of output, errors, the link file and --json, whatever happens', async () => {
    const { team, http } = await serveTeam()
    const f = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const token = team.sz.token
    const seen: string[] = []
    const run = async (...args: string[]) => { const r = await f.run(args); seen.push(r.out, r.err); return r }
    await run('sync')
    await run('sync', '--json')
    await run('status', '--json')
    await run('whoami', '--json')
    await run('next', '--json')
    await run('take', 'T-nope')
    await run('inbox', '--json')
    await run('conflicts', '--json')
    f.edit(t1, '## Goal', '## Goal\nx')
    await run('sync')
    await http.close()
    await run('sync', '--json')
    await run('status')
    await run('hook')
    // a wrong token
    const g = await makeFolder(http, team.ak, { login: false })
    const wrong = await g.run(['login', http.url], { stdin: 'agr_wrongwrongwrong\n' })
    seen.push(wrong.out, wrong.err)
    for (const text of seen) expect(text).not.toContain(token)
    expect(seen.join('')).not.toContain('agr_wrongwrongwrong')
    expect(f.read('.link.json')).not.toContain(token)
    const stateDir = path.join(f.home, 'client')
    for (const n of fs.readdirSync(stateDir)) expect(fs.readFileSync(path.join(stateDir, n), 'utf8')).not.toContain(token)
    for (const rel of fs.readdirSync(f.reg, { recursive: true }).map(String)) {
      const abs = path.join(f.reg, rel)
      if (fs.statSync(abs).isFile()) expect(fs.readFileSync(abs, 'utf8'), rel).not.toContain(token)
    }
  })
})

describe('offline', () => {
  it('keeps every local edit, exits 4, and sends them with the next sync', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    await a.run(['take', T1])
    const port = Number(new URL(http.url).port)
    await http.close()
    a.edit(t1, '## Goal', '## Goal\nWritten while the server was down.')
    a.write(`memory/${T1}.md`, `---\ntask: ${T1}\nagent: claude-code\nupdated: 2026-10-08\ncommit:\n---\n## Done\nOffline notes.\n`)
    a.write('artifacts/offline.txt', 'kept')
    const edited = a.read(t1)
    const r = await a.run(['sync'])
    expect(r.code).toBe(4)
    expect(r.out).toContain('Offline')
    expect(a.read(t1)).toBe(edited)
    expect(a.has('artifacts/offline.txt')).toBe(true)
    expect((await a.run(['sync', '--json'])).code).toBe(4)
    // back again, on the same address
    await listen(team, port)
    const back = await a.run(['sync'])
    expect(back.code, back.err + back.out).toBe(0)
    const files = team.ws.sqlFiles('demo')
    expect(await files.readText(t1)).toContain('Written while the server was down.')
    expect(await files.readText(`memory/${T1}.md`)).toContain('Offline notes.')
    expect(await files.readText('artifacts/offline.txt')).toBe('kept')
  })

  it('does not undo a claim made by hand while offline, and takes it when the server is back', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    await a.run(['sync'])
    const port = Number(new URL(http.url).port)
    await http.close()
    a.edit(t1, /claimed_by:.*/, 'claimed_by: me/sz')
    a.edit(t1, 'status: open', 'status: in progress')
    expect((await a.run(['sync'])).code).toBe(4)
    expect(a.read(t1)).toContain('claimed_by: me/sz')
    await listen(team, port)
    expect((await a.run(['sync'])).code).toBe(0)
    expect(a.read(t1)).toContain('claimed_by: claude-code/sz')
  })

  it('a folder that was never synced is offline too, and the unlinked folder gives code 5', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz)
    await http.close()
    expect((await a.run(['sync'])).code).toBe(4)
    const elsewhere = tempDir()
    const r = await a.run(['sync'], { cwd: elsewhere })
    expect(r.code).toBe(5)
    expect(r.err).toContain('register link')
  })
})
