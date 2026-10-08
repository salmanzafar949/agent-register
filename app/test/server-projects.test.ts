import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { configFile, loadConfig, saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { renderMarkdown } from '../src/server/markdown'
import { fixture, makeProject, scriptProblems, tempDir } from './helpers'

const post = (url: string, fields: Record<string, string>, origin = 'http://localhost') =>
  createApp().request(url, { method: 'POST', body: new URLSearchParams(fields), headers: { origin } })

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
})

describe('project pages', () => {
  it('lists projects with task and warning counts', async () => {
    const { project } = makeProject(fixture())
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
    const res = await createApp().request('/')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toMatch(/^<!doctype html>/)
    expect(html).toContain('href="/p/demo/board"')
    expect(html).toContain('1 task')
    expect(html).toContain('no warnings')
  })

  it('shows a project whose folder is gone, and can remove it', async () => {
    saveConfig({ initials: '', name: '', projects: [{ id: 'gone', name: 'Gone', path: path.join(tempDir(), 'nope') }] })
    const html = await (await createApp().request('/')).text()
    expect(html).toContain('.register/ not found')
    const res = await post('/projects/gone/remove', {})
    expect(res.status).toBe(302)
    expect(loadConfig().projects).toEqual([])
  })

  it('adds a project that already has a register', async () => {
    const { project } = makeProject()
    const res = await post('/projects', { name: 'Demo', path: project })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/p/demo/board')
  })

  it('asks before creating a register, then creates it', async () => {
    const dir = tempDir()
    const ask = await post('/projects', { name: 'Fresh', path: dir })
    expect(ask.status).toBe(200)
    expect(await ask.text()).toContain('Create .register/')
    expect(loadConfig().projects).toEqual([])
    const res = await post('/projects', { name: 'Fresh', path: dir, init: '1' })
    expect(res.status).toBe(302)
    expect(fs.existsSync(path.join(dir, '.register', 'tasks', 'index'))).toBe(true)
  })

  it('checks the name before it creates a register', async () => {
    const { project } = makeProject()
    await post('/projects', { name: 'Demo', path: project })
    const dir = tempDir()
    const res = await post('/projects', { name: 'demo', path: dir, init: '1' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('already exists')
    expect(fs.existsSync(path.join(dir, '.register'))).toBe(false)
  })

  it('shows the error for a bad path', async () => {
    const res = await post('/projects', { name: 'X', path: '/definitely/not/here' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('is not a folder')
  })

  it('saves identity', async () => {
    expect((await post('/settings', { initials: 'SZ', name: 'Salman' })).status).toBe(302)
    expect(loadConfig().initials).toBe('sz')
  })

  it('asks only for a name and works the initials out from it', async () => {
    const html = await (await createApp().request('/')).text()
    expect(html).not.toContain('name="initials"')
    expect(html).not.toMatch(/Initials/i)
    expect(html).toMatch(/<input[^>]*name="name"[^>]*required/)
    expect((await post('/settings', { name: 'Salman Zafar' })).status).toBe(302)
    expect(loadConfig()).toMatchObject({ initials: 'sz', name: 'Salman Zafar' })
  })

  it('keeps the initials already in use when the name is changed, so new IDs match old ones', async () => {
    await post('/settings', { name: 'Salman' })
    expect(loadConfig().initials).toBe('sa')
    await post('/settings', { name: 'Salman Zafar' })
    expect(loadConfig()).toMatchObject({ initials: 'sa', name: 'Salman Zafar' })
  })

  it('needs a name, and copes with one that has no letters an ID can use', async () => {
    const res = await post('/settings', { name: '   ' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('Enter your name')
    expect((await post('/settings', { name: 'سلمان' })).status).toBe(302)
    expect(loadConfig()).toMatchObject({ initials: 'me', name: 'سلمان' })
  })

  it('explains a corrupted project list instead of crashing', async () => {
    fs.writeFileSync(configFile(), '{ nope')
    const res = await createApp().request('/')
    expect(res.status).toBe(500)
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(await res.text()).toContain('is not valid JSON')
  })
})

describe('request safety', () => {
  it('rejects cross-origin and origin-less posts', async () => {
    expect((await post('/settings', { initials: 'sz', name: '' }, 'http://evil.example')).status).toBe(403)
    const bare = await createApp().request('/settings', { method: 'POST', body: new URLSearchParams({ initials: 'sz' }) })
    expect(bare.status).toBe(403)
  })

  it('rejects requests for a non-local host name', async () => {
    expect((await createApp().request('http://evil.example/')).status).toBe(403)
  })

  it('rejects a request whose Host header is not local, whatever the URL says', async () => {
    const res = await createApp().request('/', { headers: { host: 'evil.example' } })
    expect(res.status).toBe(403)
    const ok = await createApp().request('http://127.0.0.1:4747/', { headers: { host: '127.0.0.1:4747' } })
    expect(ok.status).toBe(200)
  })

  it('sends only the app\'s own script and no link to a page that does not exist yet', async () => {
    const html = await (await createApp().request('/')).text()
    expect(scriptProblems(html)).toEqual([])
    expect(html).not.toMatch(/\/new"|\/edit"/)
  })

  it('lets a browser name the app as the origin of its own forms, and tells other sites nothing', async () => {
    // Under `no-referrer` a browser sends `Origin: null` with a form post, even to the page's
    // own origin, and the post would be refused as cross-origin. `same-origin` keeps the
    // Origin on the app's own forms and still sends no referrer to any other site.
    const res = await createApp().request('/')
    expect(res.headers.get('referrer-policy')).toBe('same-origin')
    const refused = await createApp().request('/settings', {
      method: 'POST', body: new URLSearchParams({ initials: 'zz', name: '' }), headers: { origin: 'null' },
    })
    expect(refused.status).toBe(403)
    expect(loadConfig().initials).toBe('')
  })

  it('sends a content security policy and a 404 page', async () => {
    const res = await createApp().request('/nope')
    expect(res.status).toBe(404)
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(await res.text()).toContain('Page not found')
  })
})

describe('renderMarkdown', () => {
  it('renders markdown and strips scripts and handlers', () => {
    const html = renderMarkdown('## Goal\n\n<script>alert(1)</script><img src=x onerror=alert(1)>[x](javascript:alert(1))')
    expect(html).toContain('<h2>Goal</h2>')
    expect(html).not.toMatch(/script|onerror|javascript:/)
  })

  it('keeps the text of a raw HTML block and drops an empty one', () => {
    expect(renderMarkdown('<div>\nkept **text**\n</div>')).toContain('kept <strong>text</strong>')
    expect(renderMarkdown('<!-- a hint -->\n\nBody')).toBe('<p>Body</p>\n')
    expect(renderMarkdown('[ok](https://example.com) [no](//evil.example)')).toBe('<p><a href="https://example.com">ok</a> <a>no</a></p>\n')
  })
})
