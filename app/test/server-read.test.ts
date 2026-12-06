import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import {
  CHILD_ID, HEADER, MISTAKE_FILE, MISTAKE_ID, SPRINT_FILE, TASK_FILE, TASK_ID, fixture, fixtureV2, fixtureV3, makeProject, scriptProblems, tempDir,
} from './helpers'

import { learningFile } from './cards-helpers'

let root: string
const get = async (url: string) => {
  const res = await createApp().request(url)
  return { status: res.status, html: await res.text(), res }
}

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  const made = makeProject(fixture())
  root = made.root
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: made.project }] })
})

describe('read pages', () => {
  it('shows the overview', async () => {
    const { status, html } = await get('/p/demo')
    expect(status).toBe(200)
    expect(html).toContain('Flaky e2e login test')
    expect(html).toContain('codex')
  })

  it('lists and filters tasks', async () => {
    fs.writeFileSync(path.join(root, 'tasks/T-20261002-sz-1-other.md'), '---\nid: T-20261002-sz-1\ntitle: Other work\nstatus: done\ntags: [api]\nupdated: 2026-10-02\n---\n')
    expect((await get('/p/demo/tasks')).html).toContain('Other work')
    const filtered = (await get('/p/demo/tasks?status=in+progress')).html
    expect(filtered).toContain('Flaky e2e login test')
    expect(filtered).not.toContain('Other work')
    expect((await get('/p/demo/tasks?tag=api')).html).not.toContain('Flaky e2e login test')
    expect((await get('/p/demo/tasks?claimed_by=codex')).html).not.toContain('Other work')
  })

  it('shows a task with links to its memory, artifacts and mistakes', async () => {
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toContain('<h2>Goal</h2>')
    expect(html).toContain(`href="/p/demo/memory/${TASK_ID}"`)
    expect(html).toContain(`href="/p/demo/artifacts/${TASK_ID}/retry-report.md"`)
    expect(html).toContain(`href="/p/demo/mistakes/${MISTAKE_ID}"`)
  })

  it('shows memory and mistakes linked back to the task', async () => {
    expect((await get('/p/demo/memory')).html).toContain(`href="/p/demo/memory/${TASK_ID}"`)
    expect((await get(`/p/demo/memory/${TASK_ID}`)).html).toContain(`href="/p/demo/tasks/${TASK_ID}"`)
    expect((await get('/p/demo/mistakes?status=superseded')).html).not.toContain(MISTAKE_ID)
    const mistake = (await get(`/p/demo/mistakes/${MISTAKE_ID}`)).html
    expect(mistake).toContain(`href="/p/demo/tasks/${TASK_ID}"`)
    expect(mistake).toContain('Refresh the token')
  })

  describe('learnings', () => {
    const [A, B] = ['L-20261206-sz-1', 'L-20261210-ak-1']
    const put = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      fs.writeFileSync(path.join(root, rel), text)
    }
    const seed = () => {
      put(`learnings/${A}-tokens.md`, learningFile(A, TASK_ID, ['auth', 'tokens'], 'Tokens rotate hourly.'))
      put(`learnings/${B}-tokens.md`, learningFile(B, TASK_ID, ['auth'], 'Tokens rotate every 15 minutes.', [A], '2026-12-10'))
      put('learnings/index', HEADER)
      put(TASK_FILE, fs.readFileSync(path.join(root, TASK_FILE), 'utf8').replace(/\n---\n/, `\nlearnings: [learnings/${A}-tokens.md, learnings/${B}-tokens.md]\n---\n`))
    }
    const row = (html: string, id: string) => html.slice(html.indexOf(`/learnings/${id}"`)).split('</tr>')[0]

    it('lists them with status worked out from the others, and filters by tag and status', async () => {
      seed()
      const { status, html } = await get('/p/demo/learnings')
      expect(status).toBe(200)
      expect(html).toContain('<h1>Learnings</h1>')
      expect(html).toContain('What is true')
      expect(row(html, A)).toContain('Tokens rotate hourly.')
      expect(row(html, A)).toContain('superseded')
      expect(row(html, B)).toContain('active')
      expect(row(html, B)).toContain(`href="/p/demo/tasks/${TASK_ID}"`)
      expect(row(html, B)).toContain('2026-12-10')
      const active = (await get('/p/demo/learnings?status=active')).html
      expect(active).toContain(`/learnings/${B}"`)
      expect(active).not.toContain(`/learnings/${A}"`)
      const tokens = (await get('/p/demo/learnings?tag=tokens')).html
      expect(tokens).toContain(`/learnings/${A}"`)
      expect(tokens).not.toContain(`/learnings/${B}"`)
      expect((await get('/p/demo/learnings?tag=nothing')).html).toContain('No learnings match.')
    })

    it('says so when there are none, and offers no way to add one', async () => {
      const html = (await get('/p/demo/learnings')).html
      expect(html).toContain('No learnings recorded.')
      expect(html).not.toContain('/learnings/new')
    })

    it('shows one learning with what it supersedes and what supersedes it', async () => {
      seed()
      const newer = (await get(`/p/demo/learnings/${B}`)).html
      expect(newer).toContain('Tokens rotate every 15 minutes.')
      expect(newer).toContain('How we know')
      expect(newer).toContain('<dt>Supersedes</dt>')
      expect(newer).toContain(`href="/p/demo/learnings/${A}"`)
      expect(newer).toContain(`href="/p/demo/tasks/${TASK_ID}"`)
      expect(newer).not.toContain('<dt>Superseded by</dt>')
      const older = (await get(`/p/demo/learnings/${A}`)).html
      expect(older).toContain('<dt>Superseded by</dt>')
      expect(older).toContain(`href="/p/demo/learnings/${B}"`)
      for (const html of [newer, older]) {
        expect(html).not.toContain('/edit"')
        expect(html).not.toMatch(/<form[^>]*method="post"/i)
      }
      expect((await get('/p/demo/learnings/L-nope')).status).toBe(404)
    })

    it('marks a learning that does not parse, and one that supersedes something that is not there', async () => {
      seed()
      put('learnings/L-20261211-sz-9-broken.md', '---\nid: L-20261211-sz-9\n---\n## What is true\nNo task.\n')
      put('learnings/L-20261212-sz-1-ghost.md', learningFile('L-20261212-sz-1', TASK_ID, ['auth'], 'Replaces a ghost.', ['L-20200101-zz-9']))
      expect(row((await get('/p/demo/learnings')).html, 'L-20261211-sz-9')).toContain('malformed')
      const ghost = (await get('/p/demo/learnings/L-20261212-sz-1')).html
      expect(ghost).toContain('L-20200101-zz-9')
      expect(ghost).toContain('not found')
    })

    it('is in the navigation with the count of active learnings, and on the task page', async () => {
      seed()
      const html = (await get('/p/demo/learnings')).html
      // The project switcher links here too; the navigation link is the one marked as the current page.
      const link = html.slice(html.indexOf('href="/p/demo/learnings" aria-current="page"')).split('</a>')[0]
      expect(link).toContain('Learnings')
      expect(link).toMatch(/>1</)
      const task = (await get(`/p/demo/tasks/${TASK_ID}`)).html
      expect(task).toContain('<dt>Learnings</dt>')
      expect(task).toContain(`href="/p/demo/learnings/${A}"`)
      expect(task).toContain(`href="/p/demo/learnings/${B}"`)
    })

    it('links a health warning about a learning to its page, and search finds its text', async () => {
      seed()
      const health = (await get('/p/demo/health')).html
      expect(health).toContain(`href="/p/demo/learnings/${A}"`)
      expect((await get('/p/demo/search?q=15+minutes')).html).toContain(`href="/p/demo/learnings/${B}"`)
    })
  })

  it('renders markdown artifacts, shows text, and serves images', async () => {
    expect((await get(`/p/demo/artifacts/${TASK_ID}/retry-report.md`)).html).toContain('<h1>Retry report</h1>')
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'page.html'), '<script>alert(1)</script>')
    const text = (await get(`/p/demo/artifacts/${TASK_ID}/page.html?view=source`)).html
    expect(text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'shot.png'), 'png-bytes')
    expect((await get(`/p/demo/artifacts/${TASK_ID}/shot.png`)).html).toContain(`src="/p/demo/raw/artifacts/${TASK_ID}/shot.png"`)
    const raw = await createApp().request(`/p/demo/raw/artifacts/${TASK_ID}/shot.png`)
    expect(raw.headers.get('content-type')).toBe('image/png')
    const other = await createApp().request(`/p/demo/raw/artifacts/${TASK_ID}/page.html`)
    expect(other.headers.get('content-type')).toBe('application/octet-stream')
    expect(other.headers.get('content-disposition')).toContain('attachment')
  })

  it('refuses paths outside the register', async () => {
    const { status } = await get('/p/demo/raw/..%2F..%2Fsecret.txt')
    expect(status).toBe(400)
  })

  it('searches', async () => {
    const { html } = await get('/p/demo/search?q=token')
    expect(html).toContain(`href="/p/demo/mistakes/${MISTAKE_ID}"`)
    expect(html).toContain('The token expired mid-test.')
  })

  it('shows health warnings and malformed files as raw text', async () => {
    fs.writeFileSync(path.join(root, 'tasks/T-bad.md'), 'broken <b>file</b>')
    fs.writeFileSync(path.join(root, 'tasks/index'), `${HEADER}- T-bad | bad | open | 2026-10-01 | tasks/T-bad.md\n`)
    const health = (await get('/p/demo/health')).html
    expect(health).toContain('malformed')
    expect(health).toContain('not-indexed')
    const bad = (await get('/p/demo/tasks/T-bad')).html
    expect(bad).toContain('no front matter')
    expect(bad).toContain('broken &lt;b&gt;file&lt;/b&gt;')
  })

  it('returns 404 for unknown entries', async () => {
    expect((await get('/p/demo/tasks/T-nope')).status).toBe(404)
    expect((await get('/p/demo/mistakes/M-nope')).status).toBe(404)
    expect((await get('/p/demo/artifacts/nope.md')).status).toBe(404)
  })

  it('returns 404 for an unknown project and for a project whose register is gone', async () => {
    expect((await get('/p/nope')).status).toBe(404)
    fs.rmSync(root, { recursive: true })
    const gone = await get('/p/demo/tasks')
    expect(gone.status).toBe(404)
    expect(gone.html).toContain('No .register/ folder')
  })
})

describe('read pages over a spec v0.2 register', () => {
  beforeEach(() => {
    const made = makeProject(fixtureV2())
    root = made.root
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: made.project }] })
  })

  it('filters on a claimed_by with initials and shows the claim state', async () => {
    fs.writeFileSync(path.join(root, 'tasks/T-20261002-sz-1-other.md'), '---\nid: T-20261002-sz-1\ntitle: Other work\nstatus: open\nupdated: 2026-10-02\n---\n')
    const { html } = await get('/p/demo/tasks?claimed_by=codex%2Fsz')
    expect(html).toContain('Flaky e2e login test')
    expect(html).not.toContain('Other work')
    expect(html).toContain('codex/sz')
    expect(html).toContain('<span class="chip live badge-lock">live</span>')
  })

  it('marks a claim with no activity for four hours as expired', async () => {
    const later = () => new Date(Date.now() + 5 * 60 * 60 * 1000)
    const html = await (await createApp({ now: later }).request('/p/demo')).text()
    expect(html).toContain('<span class="chip warn badge-lock">expired</span>')
    expect(html).toContain('Expired claim')
  })

  it('links a mistake listed by path, and shows a listed mistake that does not exist', async () => {
    expect((await get(`/p/demo/tasks/${TASK_ID}`)).html).toContain(`href="/p/demo/mistakes/${MISTAKE_ID}"`)
    const file = path.join(root, TASK_FILE)
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(`[${MISTAKE_FILE}]`, `[${MISTAKE_FILE}, mistakes/M-gone.md]`))
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toContain('mistakes/M-gone.md')
    expect(html).toContain('Broken link')
  })

  it('shows the rule of a mistake as its title, and rules whose tags match a task', async () => {
    expect((await get('/p/demo/mistakes')).html).toContain('Refresh the token before each login step.')
    expect((await get('/p/demo/mistakes?tag=auth')).html).toContain(MISTAKE_ID)
    expect((await get('/p/demo/mistakes?tag=api')).html).not.toContain(MISTAKE_ID)
    fs.writeFileSync(path.join(root, 'tasks/T-20261002-sz-1-other.md'), '---\nid: T-20261002-sz-1\ntitle: Other work\nstatus: open\ntags: [auth]\nupdated: 2026-10-02\n---\n')
    const { html } = await get('/p/demo/tasks/T-20261002-sz-1')
    expect(html).toContain('Rules that apply')
    expect(html).toContain(`href="/p/demo/mistakes/${MISTAKE_ID}"`)
  })

  it('shows the phase of a memory file on the list and the detail page', async () => {
    expect((await get('/p/demo/memory')).html).toContain('<span class="chip live">build</span>')
    const { html } = await get(`/p/demo/memory/${TASK_ID}`)
    expect(html).toContain('<span class="chip live">build</span>')
    expect(html).toContain('claude-code')
    expect(html).toContain('Run it 50 times on CI.')
  })

  it('has no warnings and no notes for a healthy v0.2 register', async () => {
    const { html } = await get('/p/demo/health')
    expect(html).toContain('No warnings')
    expect(html).not.toContain('older format')
  })
})

describe('health page', () => {
  it('names every kind of warning in words, and lists old-format notes apart from them', async () => {
    fs.writeFileSync(path.join(root, 'mistakes/M-20261001-sz-1-x.md'), '---\nid: M-20261001-sz-1\ntask: T-nope\nstatus: active\ndate: 2026-10-01\n---\n## Rule for next time\n')
    const { html } = await get('/p/demo/health')
    for (const label of ['Broken link', 'Empty rule', 'Not indexed']) expect(html).toContain(label)
    expect(html).toContain('href="/p/demo/mistakes/M-20261001-sz-1"')
    expect(html).toContain('href="/p/demo/health?kind=empty-rule"')
    expect(html).toContain('older format')
    expect(html).toContain('claimed_by without initials')
    const only = (await get('/p/demo/health?kind=empty-rule')).html
    expect(only).toContain('Active, with nothing under')
    expect(only).not.toContain('No line in mistakes/index')
  })

  it('puts a memory index that is out of date on the memory file, not on its task', async () => {
    const index = path.join(root, 'memory/index')
    fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace('2026-10-01', '2026-09-30'))
    const health = (await get('/p/demo/health')).html
    expect(health).toContain(`<a href="/p/demo/memory/${TASK_ID}">${TASK_ID}</a>`)
    expect((await get(`/p/demo/memory/${TASK_ID}`)).html).toContain('Index says updated 2026-09-30')
    expect((await get(`/p/demo/tasks/${TASK_ID}`)).html).not.toContain('Index says')
    fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace('2026-09-30', '2026-10-01'))
    const tasks = path.join(root, 'tasks/index')
    fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace('2026-10-01', '2026-09-30'))
    expect((await get('/p/demo/health')).html).toContain(`<a href="/p/demo/tasks/${TASK_ID}">${TASK_ID}</a>`)
    expect((await get(`/p/demo/tasks/${TASK_ID}`)).html).toContain('Index says updated 2026-09-30')
    expect((await get(`/p/demo/memory/${TASK_ID}`)).html).not.toContain('Index says')
  })

  it('counts warnings in the navigation and beside the entry in lists', async () => {
    fs.writeFileSync(path.join(root, 'tasks/index'), HEADER)
    const { html } = await get('/p/demo/tasks')
    expect(html).toContain('<span class="nav-label">Health</span><span class="nav-count warn">1</span>')
    expect(html).toContain('1 warning')
  })
})

describe('safety of the read pages', () => {
  it('sends only the app\'s own script and has nothing that deletes', async () => {
    const pages = ['', '/tasks', `/tasks/${TASK_ID}`, '/memory', `/memory/${TASK_ID}`, '/mistakes', `/mistakes/${MISTAKE_ID}`,
      '/artifacts', `/artifacts/${TASK_ID}/retry-report.md`, '/search?q=token', '/health']
    for (const p of pages) {
      const { status, html } = await get(`/p/demo${p}`)
      expect(status, p).toBe(200)
      expect(scriptProblems(html), p).toEqual([])
      expect(html, p).not.toMatch(/\/delete"|\/remove"/)
    }
  })

  it('escapes register text in pages and sanitises rendered markdown', async () => {
    fs.writeFileSync(path.join(root, 'tasks/T-20261003-sz-1-x.md'), '---\nid: T-20261003-sz-1\ntitle: "<img src=x onerror=alert(1)>"\nstatus: open\ntags: ["<b>t</b>"]\nupdated: 2026-10-03\n---\n<script>alert(2)</script>\n\n[x](javascript:alert(3))\n')
    for (const p of ['/p/demo', '/p/demo/tasks', '/p/demo/tasks/T-20261003-sz-1', '/p/demo/health']) {
      const { html } = await get(p)
      expect(html, p).not.toMatch(/<img src=x|<b>t<\/b>|<script>|javascript:/)
      expect(scriptProblems(html), p).toEqual([])
    }
    expect((await get('/p/demo/search?q=%3Cscript%3E')).html).toContain('&lt;script&gt;')
  })

  it('refuses a link out of the register, a path that cannot be decoded, and register files that are not artifacts', async () => {
    const outside = path.join(tempDir(), 'secret.txt')
    fs.writeFileSync(outside, 'secret')
    fs.symlinkSync(outside, path.join(root, 'artifacts', TASK_ID, 'link.txt'))
    for (const p of [`/p/demo/raw/artifacts/${TASK_ID}/link.txt`, `/p/demo/artifacts/${TASK_ID}/link.txt`]) {
      const res = await get(p)
      expect(res.status, p).toBe(400)
      expect(res.html).not.toContain('secret')
    }
    expect((await get('/p/demo/raw/artifacts/%E0%A4%A')).status).toBe(400)
    expect((await get(`/p/demo/raw/${TASK_FILE}`)).status).toBe(404)
    expect((await get(`/p/demo/raw/artifacts/..%2F${TASK_FILE}`)).status).toBe(404)
    expect((await get(`/p/demo/raw/artifacts/${TASK_ID}`)).status).toBe(404)
  })
})

describe('a register in the v0.3 shape', () => {
  it('shows every existing page, a subtask as a task, and a new health warning by name', async () => {
    const files = fixtureV3()
    const second = 'sprints/S-20261020-1-next.md'
    files[second] = files[SPRINT_FILE].replace('id: S-20261006-1', 'id: S-20261020-1')
    files['sprints/index'] += `- S-20261020-1 | Board foundations | active | 2026-10-06 | ${second}\n`
    files[`history/${TASK_ID}.ndjson`] = '{"id":"1","at":"2026-10-06T09:00:00Z","actor":"unknown","type":"created","task":"x","data":{}}\n'
    const made = makeProject(files)
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'v3', name: 'V3', path: made.project }] })
    for (const url of ['/', '/p/v3', '/p/v3/tasks', '/p/v3/memory', '/p/v3/mistakes', '/p/v3/artifacts', '/p/v3/health', '/p/v3/search?q=retry', `/p/v3/tasks/${TASK_ID}`]) {
      expect((await get(url)).status, url).toBe(200)
    }
    const child = await get(`/p/v3/tasks/${CHILD_ID}`)
    expect(child.status).toBe(200)
    expect(child.html).toContain('retry wrapper')
    expect((await get('/p/v3/tasks')).html).toContain(CHILD_ID)
    const health = (await get('/p/v3/health')).html
    expect(health).toContain('Two active sprints')
  })
})
