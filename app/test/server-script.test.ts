import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { CHILD_ID, MISTAKE_ID, SPRINT_ID, TASK_FILE, TASK_ID, fixtureV3, makeProject, scriptProblems, tempDir } from './helpers'

let root: string
const request = (url: string, init?: RequestInit) => createApp().request(url, init)
const get = async (url: string) => {
  const res = await request(url)
  return { status: res.status, html: await res.text(), res }
}
const post = (url: string, fields: Record<string, string>) =>
  request(url, { method: 'POST', body: new URLSearchParams(fields), headers: { origin: 'http://localhost' } })

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  const made = makeProject(fixtureV3())
  root = made.root
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: made.project }] })
})

const READ_PAGES = ['', '/board', '/board?dropped=1&subtasks=0', '/sprints', `/sprints/${SPRINT_ID}`, '/tasks', `/tasks/${TASK_ID}`, `/tasks/${CHILD_ID}`,
  '/memory', `/memory/${TASK_ID}`, '/mistakes', `/mistakes/${MISTAKE_ID}`, '/artifacts', `/artifacts/${TASK_ID}/retry-report.md`,
  '/search?q=token', '/health']
const FORM_PAGES = ['/tasks/new', `/tasks/${TASK_ID}/edit`, '/sprints/new', `/sprints/${SPRINT_ID}/edit`, `/memory/${TASK_ID}/edit`,
  '/mistakes/new', `/mistakes/${MISTAKE_ID}/edit`]

describe('the one script', () => {
  it('is served by the app from its own origin as JavaScript', async () => {
    const res = await request('/static/board.js')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/javascript/)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    const js = await res.text()
    expect(js.length).toBeGreaterThan(500)
    expect(js).toBe(fs.readFileSync(path.join(__dirname, '../src/server/static/board.js'), 'utf8'))
  })

  it('asks for nothing outside the app and builds no code from text', async () => {
    const js = await (await request('/static/board.js')).text()
    expect(js).not.toMatch(/https?:\/\/|\/\/[a-z0-9-]+\.[a-z]/i)
    expect(js).not.toMatch(/\beval\s*\(|new Function|innerHTML|outerHTML|insertAdjacentHTML|document\.write|import\s*\(|importScripts|XMLHttpRequest|sendBeacon|WebSocket|localStorage|document\.cookie/)
    // The only requests: the events stream, and the page the reader is already on.
    expect(js.match(/\bfetch\(/g)).toHaveLength(1)
    expect(js).toContain('fetch(location.href')
    expect(js.match(/new EventSource\(/g)).toHaveLength(1)
  })

  it('is the only thing under /static', async () => {
    expect((await request('/static/other.js')).status).toBe(404)
    expect((await request('/static/')).status).toBe(404)
    expect((await request('/static/..%2Fapp.tsx')).status).toBe(404)
    expect((await request('/static/board.js', { headers: { host: 'evil.example' } })).status).toBe(403)
  })
})

describe('the content security policy', () => {
  it('allows scripts from the app\'s own origin only, and nothing inline', async () => {
    for (const url of ['/', '/p/demo/board', '/static/board.js', '/nope', '/p/demo/events-not']) {
      const csp = (await request(url)).headers.get('content-security-policy')!
      const directives = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values]))
      expect(directives['default-src'], url).toEqual(["'none'"])
      expect(directives['script-src'], url).toEqual(["'self'"])
      expect(directives['connect-src'], url).toEqual(["'self'"])
      expect(directives['img-src'], url).toEqual(["'self'"])
      expect(directives['frame-src'], url).toEqual(["'self'"])
      expect(directives['form-action'], url).toEqual(["'self'"])
      expect(directives['base-uri'], url).toEqual(["'none'"])
      expect(directives['frame-ancestors'], url).toEqual(["'none'"])
      expect(csp, url).not.toMatch(/unsafe-eval|\*|https?:|data:|blob:/)
      // Styles are the page's own <style> block; that is the one place 'unsafe-inline' appears.
      expect(Object.entries(directives).filter(([, v]) => v.includes("'unsafe-inline'")).map(([k]) => k), url).toEqual(['style-src'])
    }
  })
})

describe('every page', () => {
  it('has exactly one script tag, the app\'s own, and no inline handlers', async () => {
    for (const p of [...READ_PAGES, ...FORM_PAGES]) {
      const { status, html } = await get(`/p/demo${p}`)
      expect(status, p).toBe(200)
      expect(scriptProblems(html), p).toEqual([])
    }
    for (const url of ['/', '/nope', '/p/nope/board', `/p/demo/tasks/T-nope`]) expect(scriptProblems((await get(url)).html), url).toEqual([])
  })

  it('keeps the rule on pages that answer a refused post', async () => {
    const refused = await post(`/p/demo/tasks/${TASK_ID}/move`, { status: 'done' })
    expect(refused.status).toBe(409)
    expect(scriptProblems(await refused.text())).toEqual([])
    const bad = await post('/p/demo/sprints', { name: '' })
    expect(scriptProblems(await bad.text())).toEqual([])
  })

  it('keeps the rule when register text tries to add a script or a handler', async () => {
    fs.writeFileSync(path.join(root, TASK_FILE), fs.readFileSync(path.join(root, TASK_FILE), 'utf8')
      .replace('title: Flaky e2e login test', 'title: "\\"><script>alert(1)</script><b onclick=alert(2)>"')
      .replace('tags: [e2e, auth]', 'tags: ["<script src=//evil.example/x.js></script>"]')
      .replace('## Goal', '<script>alert(3)</script>\n\n<a href="javascript:alert(4)" onmouseover="alert(5)">x</a>\n\n## Goal'))
    for (const p of ['/board', '/tasks', `/tasks/${TASK_ID}`, `/tasks/${TASK_ID}/edit`, `/sprints/${SPRINT_ID}`, '']) {
      const { status, html } = await get(`/p/demo${p}`)
      expect(status, p).toBe(200)
      expect(scriptProblems(html), p).toEqual([])
      expect(html, p).not.toMatch(/<script>alert|<b onclick/)
    }
  })

  it('loads nothing from anywhere else: no stylesheet link, font, frame or outside address', async () => {
    for (const p of [...READ_PAGES, ...FORM_PAGES]) {
      const { html } = await get(`/p/demo${p}`)
      expect(html, p).not.toMatch(/<link\b|<iframe|<object|<embed|@import|@font-face|url\(|\ssrc="(?!\/)/)
    }
  })

  it('tells the script where the project\'s events are, and which pages may be refreshed in place', async () => {
    const live = ['', '/board', '/sprints', `/sprints/${SPRINT_ID}`, '/tasks', `/tasks/${TASK_ID}`]
    for (const p of live) {
      const { html } = await get(`/p/demo${p}`)
      expect(html, p).toContain('<body data-events="/p/demo/events">')
      expect(html, p).toMatch(/<main[^>]* data-live=""/)
    }
    for (const p of FORM_PAGES) expect((await get(`/p/demo${p}`)).html, p).not.toContain('data-live')
    const home = (await get('/')).html
    expect(home).not.toContain('data-events')
    expect(home).not.toContain('data-live')
    // The answer to a post is not at an address that can be fetched again.
    expect(await (await post(`/p/demo/tasks/${TASK_ID}/move`, { status: 'done' })).text()).not.toContain('data-live')
  })

  it('works without the script: every action is a link or a plain form', async () => {
    const { html } = await get('/p/demo/board')
    expect(html).toContain('<form method="get" action="/p/demo/board"')
    expect(html).toContain(`<form method="post" action="/p/demo/tasks/${CHILD_ID}/move"`)
    expect(html).not.toMatch(/<[^>]*\sdraggable/)
    expect(html).not.toMatch(/<button(?![^>]*type="submit")/)
  })
})
