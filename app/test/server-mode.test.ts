import { describe, expect, it } from 'vitest'
import { loadRegister } from '../src/core/register'
import { SESSION_IDLE_MS } from '../src/sql/people'
import { SqlFiles } from '../src/sql/sql-files'
import { SESSION_COOKIE } from '../src/team/web-auth'
import { scriptProblems, TASK_ID, TASK_FILE } from './helpers'
import { makeTeam } from './team-helpers'

const FORM = { 'content-type': 'application/x-www-form-urlencoded' }

describe('server mode: signing in', () => {
  it('sends an unsigned page request to the sign-in page, and refuses an unsigned POST', async () => {
    const { app } = await makeTeam()
    for (const url of ['/', '/p/demo/board', '/p/demo/tasks/new', '/nothing-here']) {
      const res = await app.request(url)
      expect(res.status, url).toBe(303)
      expect(res.headers.get('location')).toBe(`/sign-in?next=${encodeURIComponent(url)}`)
    }
    const filtered = await app.request('/p/demo/board?sprint=S-1')
    expect(filtered.headers.get('location')).toBe(`/sign-in?next=${encodeURIComponent('/p/demo/board?sprint=S-1')}`)
    const post = await app.request('/p/demo/tasks', { method: 'POST', body: new URLSearchParams({ title: 'x' }), headers: { origin: 'http://localhost' } })
    expect(post.status).toBe(401)
    expect((await app.request('/p/demo/events')).status).toBe(401)
  })

  it('serves the sign-in page and the script to anyone, with no project or person in it', async () => {
    const { app } = await makeTeam()
    const res = await app.request('/sign-in')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('name="token"')
    expect(html).not.toContain('Demo')
    expect(scriptProblems(html)).toEqual([])
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'")
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect((await app.request('/static/board.js')).status).toBe(200)
  })

  it('signs in with a token: a session cookie that is HttpOnly, SameSite=Strict, Path=/ and, on http, not Secure', async () => {
    const t = await makeTeam()
    const res = await t.app.request('/sign-in', { method: 'POST', body: new URLSearchParams({ token: t.sz.token, next: '/p/demo/board' }), headers: { origin: 'http://localhost' } })
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/p/demo/board')
    const cookie = res.headers.get('set-cookie')!
    expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{43};`))
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Strict')
    expect(cookie).toContain('Path=/')
    expect(cookie).not.toMatch(/Secure/i)
    expect(Number(/Max-Age=(\d+)/.exec(cookie)![1])).toBeGreaterThanOrEqual(SESSION_IDLE_MS / 1000 - 2)
    // the token is not what is stored or sent back
    expect(cookie).not.toContain(t.sz.token)
    expect(JSON.stringify(await t.db.all('SELECT * FROM sessions'))).not.toContain(cookie.split(';')[0]!.split('=')[1]!)
  })

  it('marks the cookie Secure when the public address is https, and accepts that origin', async () => {
    const t = await makeTeam({ allowedHosts: ['board.example.com'], publicUrl: new URL('https://board.example.com') })
    const res = await t.app.request('https://board.example.com/sign-in', {
      method: 'POST', body: new URLSearchParams({ token: t.sz.token }), headers: { origin: 'https://board.example.com', host: 'board.example.com' },
    })
    expect(res.status).toBe(303)
    expect(res.headers.get('set-cookie')).toMatch(/; Secure/i)
  })

  it('refuses a bad token the same way whatever is wrong with it, and sets no cookie', async () => {
    const t = await makeTeam()
    const { revokeToken, disablePerson, addToken } = await import('../src/sql/people')
    const revoked = await addToken(t.db, 'sz', 'old')
    await revokeToken(t.db, revoked.id)
    const gone = await addToken(t.db, 'ak', 'gone')
    await disablePerson(t.db, 'ak')
    const bodies = new Set<string>()
    for (const token of ['', 'nonsense', `agr_${'A'.repeat(43)}`, revoked.token, gone.token]) {
      const res = await t.app.request('/sign-in', { method: 'POST', body: new URLSearchParams({ token }), headers: { origin: 'http://localhost' } })
      expect(res.status).toBe(401)
      expect(res.headers.get('set-cookie')).toBeNull()
      bodies.add((await res.text()).replace(/value="[^"]*"/g, ''))
    }
    expect(bodies.size).toBe(1)
  })

  it('never echoes the token it was given', async () => {
    const t = await makeTeam()
    const bad = `agr_${'Z'.repeat(43)}`
    const res = await t.app.request('/sign-in', { method: 'POST', body: new URLSearchParams({ token: bad }), headers: { origin: 'http://localhost' } })
    expect(await res.text()).not.toContain(bad)
  })

  it('goes only to a path on this server after signing in', async () => {
    const t = await makeTeam()
    for (const next of ['https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      const res = await t.app.request('/sign-in', { method: 'POST', body: new URLSearchParams({ token: t.sz.token, next }), headers: { origin: 'http://localhost' } })
      expect(res.headers.get('location'), next).toBe('/')
    }
  })

  it('lets a signed-in person use the pages, and ends the session at sign-out', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.sz.token)
    expect((await t.as(cookie, '/p/demo/board')).status).toBe(200)
    const out = await t.as(cookie, '/sign-out', { method: 'POST' })
    expect(out.status).toBe(303)
    expect(out.headers.get('set-cookie')).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i)
    expect((await t.as(cookie, '/p/demo/board')).status).toBe(303)
  })

  it('refuses the session of a person who has been disabled', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.sz.token)
    const { disablePerson } = await import('../src/sql/people')
    await disablePerson(t.db, 'sz')
    expect((await t.as(cookie, '/p/demo/board')).status).toBe(303)
  })

  it('slows down a client that keeps failing', async () => {
    const t = await makeTeam()
    const attempt = () => t.app.request('/sign-in', { method: 'POST', body: new URLSearchParams({ token: 'agr_nope' }), headers: { origin: 'http://localhost' } })
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401)
    const blocked = await attempt()
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    // even a good token waits its turn from that address
    const good = await t.app.request('/sign-in', { method: 'POST', body: new URLSearchParams({ token: t.sz.token }), headers: { origin: 'http://localhost' } })
    expect(good.status).toBe(429)
  })
})

describe('server mode: protections', () => {
  it('refuses a foreign Host, and answers to a host it was told about', async () => {
    const t = await makeTeam({ allowedHosts: ['board.example.com'] })
    const cookie = await t.signIn(t.sz.token)
    const foreign = await t.app.request('/p/demo/board', { headers: { host: 'evil.example', cookie } })
    expect(foreign.status).toBe(403)
    const named = await t.app.request('http://board.example.com/p/demo/board', { headers: { host: 'board.example.com', cookie } })
    expect(named.status).toBe(200)
    const other = await makeTeam()
    expect((await other.app.request('http://board.example.com/', { headers: { host: 'board.example.com' } })).status).toBe(403)
  })

  it('still needs a same-origin Origin on every POST', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.sz.token)
    const form = new URLSearchParams({ title: 'New card' })
    const none = await t.app.request('/p/demo/tasks', { method: 'POST', body: form, headers: { cookie } })
    expect(none.status).toBe(403)
    const foreign = await t.app.request('/p/demo/tasks', { method: 'POST', body: form, headers: { cookie, origin: 'http://evil.example' } })
    expect(foreign.status).toBe(403)
    const https = await t.app.request('/p/demo/tasks', { method: 'POST', body: form, headers: { cookie, origin: 'https://localhost' } })
    expect(https.status).toBe(403)
    const sameOrigin = await t.app.request('/p/demo/tasks', { method: 'POST', body: form, headers: { cookie, origin: 'http://localhost' } })
    expect(sameOrigin.status).toBe(302)
    const signIn = await t.app.request('/sign-in', { method: 'POST', body: new URLSearchParams({ token: t.sz.token }) })
    expect(signIn.status).toBe(403)
  })

  it('sets the content security policy and loads one script, with no inline script', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.sz.token)
    for (const url of ['/', '/p/demo/board', `/p/demo/tasks/${TASK_ID}`, '/p/demo/sprints', '/p/demo/artifacts', '/p/demo/health']) {
      const res = await t.as(cookie, url)
      expect(res.status, url).toBe(200)
      expect(res.headers.get('content-security-policy')).toContain("script-src 'self'")
      expect(scriptProblems(await res.text()), url).toEqual([])
    }
  })

  it('refuses a form post that is too large', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.sz.token)
    const res = await t.app.request('/p/demo/tasks', {
      method: 'POST', headers: { cookie, origin: 'http://localhost', ...FORM, 'content-length': String(5 * 1024 * 1024) }, body: `title=${'x'.repeat(5 * 1024 * 1024)}`,
    })
    expect(res.status).toBe(413)
  })
})

describe('server mode: what a person sees', () => {
  it('lists the projects the person is a member of and nothing else', async () => {
    const t = await makeTeam()
    const { createProject } = await import('../src/sql/projects')
    await createProject(t.db, 'secret', 'Secret Project')
    const mine = await (await t.as(await t.signIn(t.sz.token), '/')).text()
    expect(mine).toContain('href="/p/demo/board"')
    expect(mine).not.toContain('Secret Project')
    const theirs = await (await t.as(await t.signIn(t.outsider.token), '/')).text()
    expect(theirs).not.toContain('Demo')
    expect(theirs).not.toContain('Secret Project')
    expect(theirs).toContain('not a member of any project')
  })

  it('says a project the person is not in, and one that does not exist, in the same way', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.outsider.token)
    const pages = ['', '/board', '/sprints', '/tasks', '/tasks/new', `/tasks/${TASK_ID}`, '/memory', '/mistakes', '/artifacts', '/health', '/events']
    for (const page of pages) {
      const real = await t.as(cookie, `/p/demo${page}`)
      const fake = await t.as(cookie, `/p/nosuch${page}`)
      expect(real.status, page).toBe(404)
      expect(fake.status, page).toBe(404)
      expect((await real.text()).replace(/demo|nosuch/g, 'X'), page).toBe((await fake.text()).replace(/demo|nosuch/g, 'X'))
    }
    const post = await t.as(cookie, '/p/demo/tasks', { form: { title: 'sneaky' } })
    expect(post.status).toBe(404)
    const files = new SqlFiles(t.db, 'demo')
    expect((await loadRegister(files)).tasks.map((x) => x.title)).not.toContain('sneaky')
  })

  it('shows a member the board, a task, the sprints, the artifacts and the health page', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.ak.token)
    const board = await (await t.as(cookie, '/p/demo/board')).text()
    expect(board).toContain('Flaky e2e login test')
    expect(board).toContain('Signed in as')
    expect(board).toContain('Ada Khan')
    expect(board).toContain('action="/sign-out"')
    expect(board).not.toContain('Add a project')
    expect(board).not.toContain('href="/#you"')
    expect(await (await t.as(cookie, `/p/demo/tasks/${TASK_ID}`)).text()).toContain('Flaky e2e login test')
    expect(await (await t.as(cookie, '/p/demo/sprints')).text()).toContain('Board foundations')
    expect(await (await t.as(cookie, '/p/demo/artifacts')).text()).toContain('retry-report.md')
    expect((await t.as(cookie, '/p/demo/health')).status).toBe(200)
    expect((await t.as(cookie, '/p/demo/memory')).status).toBe(200)
    expect((await t.as(cookie, '/p/demo/mistakes')).status).toBe(200)
    expect((await t.as(cookie, `/p/demo/tasks/${TASK_ID}/edit`)).status).toBe(200)
    expect((await t.as(cookie, '/p/demo/search?q=flaky')).status).toBe(200)
  })

  it('does not have the pages that only make sense on one machine', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.sz.token)
    expect((await t.as(cookie, '/browse')).status).toBe(404)
    expect((await t.as(cookie, '/p/demo/import-memory')).status).toBe(404)
    for (const url of ['/projects', '/projects/demo/remove', '/settings']) {
      const res = await t.as(cookie, url, { form: { name: 'x', path: '/tmp' } })
      expect(res.status, url).toBe(404)
    }
    const home = await (await t.as(cookie, '/')).text()
    for (const gone of ['/browse', 'Add a project', 'id="you"', 'action="/settings"', '/remove', '.memory']) expect(home, gone).not.toContain(gone)
    const overview = await (await t.as(cookie, '/p/demo')).text()
    expect(overview).not.toContain('import-memory')
    expect(overview).not.toContain('.memory/')
  })
})

describe('server mode: working on the board', () => {
  it('makes a task whose ID has the person code, and records who in the history and the file', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.sz.token)
    const res = await t.as(cookie, '/p/demo/tasks', { form: { title: 'Write the thing', tags: 'docs', goal: 'It is written' } })
    expect(res.status).toBe(302)
    const id = decodeURIComponent(res.headers.get('location')!.split('/').pop()!)
    expect(id).toMatch(/^T-\d{8}-sz-\d+$/)
    const files = new SqlFiles(t.db, 'demo')
    const reg = await loadRegister(files)
    expect(reg.tasks.some((x) => x.id === id)).toBe(true)
    const row = await t.db.get<{ changed_by: string }>("SELECT changed_by FROM files WHERE project = 'demo' AND path LIKE ?", [`tasks/${id}-%`])
    expect(row?.changed_by).toBe('salman-zafar/sz')
    const history = await files.readText(`history/${id}.ndjson`)
    expect(history).toContain('"actor":"salman-zafar/sz"')
  })

  it('writes claimed_by as <name>/<code> when the person claims', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.ak.token)
    const made = await t.as(cookie, '/p/demo/tasks', { form: { title: 'Claim me' } })
    const id = decodeURIComponent(made.headers.get('location')!.split('/').pop()!)
    expect(id).toMatch(/-ak-/)
    const claim = await t.as(cookie, `/p/demo/tasks/${encodeURIComponent(id)}/claim`, { method: 'POST' })
    expect(claim.status).toBe(302)
    const reg = await loadRegister(new SqlFiles(t.db, 'demo'))
    const task = reg.tasks.find((x) => x.id === id)!
    expect(task.data.claimed_by).toBe('ada-khan/ak')
    expect(task.data.status).toBe('in progress')
  })

  it('moves a card, and the other person sees it after a reload', async () => {
    const t = await makeTeam()
    const a = await t.signIn(t.sz.token)
    const b = await t.signIn(t.ak.token)
    const moved = await t.as(a, `/p/demo/tasks/${TASK_ID}/move`, { form: { status: 'in review', confirm: '1', back: '/p/demo/board' } })
    expect(moved.status).toBe(302)
    const board = await (await t.as(b, '/p/demo/board')).text()
    const col = board.split('<section class="board-column" data-stage="in review"')[1]?.split('</section>')[0] ?? ''
    expect(col).toContain(TASK_ID)
    const files = new SqlFiles(t.db, 'demo')
    expect(await files.readText(TASK_FILE)).toContain('status: in review')
  })

  it('stamps the writer on the file rows', async () => {
    const t = await makeTeam()
    const cookie = await t.signIn(t.sz.token)
    await t.as(cookie, `/p/demo/tasks/${TASK_ID}/release`, { method: 'POST', form: { confirm: '1' } })
    const row = await t.db.get<{ changed_by: string }>('SELECT changed_by FROM files WHERE project = ? AND path = ?', ['demo', TASK_FILE])
    expect(row?.changed_by).toBe('salman-zafar/sz')
  })

  it('does not start a file watcher or check Git', async () => {
    const t = await makeTeam()
    expect(t.ws.caps.watcher).toBe(false)
    expect(t.ws.caps.gitCheck).toBe(false)
    expect((t.ws as { commitsBehind?: unknown }).commitsBehind).toBeUndefined()
  })
})
