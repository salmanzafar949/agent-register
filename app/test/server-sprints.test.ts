import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { readHistory } from '../src/core/history'
import { str } from '../src/core/parse'
import { loadRegister } from '../src/core/register'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { CHILD_FILE, CHILD_ID, SPRINT_FILE, SPRINT_ID, TASK_FILE, TASK_ID, fixtureV2, fixtureV3, makeProject, tempDir, disk } from './helpers'

let root: string
let project: string

const NOW = new Date(2026, 9, 2, 12, 0, 0)
const app = () => createApp({ now: () => NOW })
const get = async (url: string) => {
  const res = await app().request(url)
  return { status: res.status, html: await res.text() }
}
const post = (url: string, fields: Record<string, string>, origin = 'http://localhost') =>
  app().request(url, { method: 'POST', body: new URLSearchParams(fields), headers: { origin } })
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const write = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), text)
}
const hashIn = (html: string) => /name="hash" value="([0-9a-f]*)"/.exec(html)![1]
const sprint = async (id: string) => (await loadRegister(disk(root))).sprints.find((s) => s.id === id)!
const taskOf = async (id: string) => (await loadRegister(disk(root))).tasks.find((t) => t.id === id)!
const use = (files: Record<string, string>) => {
  ;({ root, project } = makeProject(files))
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
}
const SECOND = 'S-20261020-1'
const second = (status = 'planned') => `---\nid: ${SECOND}\nname: Sync client\nstart: 2026-10-20\nend: 2026-11-02\nstatus: ${status}\n---\n## Goal\nMirror the server.\n`
const cardIds = (html: string) => [...html.matchAll(/<article class="board-card[^>]*data-id="([^"]*)"/g)].map((m) => m[1])
/** The HTML for one sprint in the list. */
const row = (html: string, id: string) => html.split('<article class="sprint-card"').slice(1).find((p) => p.includes(`data-id="${id}"`))!.split('</article>')[0]

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  use(fixtureV3())
})

describe('the sprints page', () => {
  it('lists sprints by status with counts per stage, and the backlog', async () => {
    write(`sprints/${SECOND}-sync-client.md`, second())
    write('sprints/S-20260901-1-old.md', `---\nid: S-20260901-1\nname: Old one\nstart: 2026-09-01\nend: 2026-09-14\nstatus: closed\n---\n`)
    write('tasks/T-b.md', '---\nid: T-b\ntitle: Backlog work\nstatus: open\nupdated: 2026-10-01\n---\n')
    const { status, html } = await get('/p/demo/sprints')
    expect(status).toBe(200)
    expect([...html.matchAll(/<section class="sprint-group" data-status="([^"]*)"/g)].map((m) => m[1])).toEqual(['active', 'planned', 'closed'])
    const active = row(html, SPRINT_ID)
    expect(active).toContain(`href="/p/demo/sprints/${SPRINT_ID}"`)
    expect(active).toContain('Board foundations')
    expect(active).toContain('2026-10-06')
    expect(active).toContain('2026-10-19')
    // The subtask has no sprint of its own and is counted with its parent's.
    expect(active).toMatch(/badge-stage" data-stage="open">open 1</)
    expect(active).toMatch(/badge-stage" data-stage="in progress">in progress 1</)
    expect(active).toMatch(/badge-stage">done 0</)
    expect(active).toContain('2 cards')
    expect(row(html, SECOND)).toContain('0 cards')
    const backlog = html.split('<section class="sprint-backlog"')[1].split('</section>')[0]
    expect(backlog).toContain('href="/p/demo/board?sprint=backlog"')
    expect(backlog).toContain('1 card')
    expect(backlog).toMatch(/badge-stage" data-stage="open">open 1</)
    expect(html).toContain('href="/p/demo/sprints/new"')
    expect(html).toMatch(/<a href="\/p\/demo\/sprints" aria-current="page"><svg[^>]*>.*?<\/svg><span class="nav-label">Sprints<\/span>/)
  })

  it('works in a register with no sprints folder', async () => {
    use(fixtureV2())
    const { status, html } = await get('/p/demo/sprints')
    expect(status).toBe(200)
    expect(html).toContain('No sprints yet')
    expect(html).toContain('1 card')
  })

  it('shows a malformed sprint without falling over', async () => {
    write('sprints/S-bad.md', 'not a sprint')
    const { status, html } = await get('/p/demo/sprints')
    expect(status).toBe(200)
    expect(html).toContain('S-bad')
    expect(html).toContain('malformed')
    const one = await get('/p/demo/sprints/S-bad')
    expect(one.status).toBe(200)
    expect(one.html).toContain('not a sprint')
    expect((await get('/p/demo/sprints/S-bad/edit')).status).toBe(400)
  })
})

describe('a sprint page', () => {
  it('shows the sprint, its goal, its counts and its cards grouped by stage', async () => {
    const { status, html } = await get(`/p/demo/sprints/${SPRINT_ID}`)
    expect(status).toBe(200)
    expect(html).toContain('<h1>Board foundations</h1>')
    expect(html).toContain('A board on files.')
    expect(html).toContain('2026-10-06')
    expect(html).toContain(`href="/p/demo/sprints/${SPRINT_ID}/edit"`)
    expect([...html.matchAll(/<section class="board-column" data-stage="([^"]*)"/g)].map((m) => m[1]))
      .toEqual(['open', 'in progress', 'in review', 'blocked', 'done'])
    expect(cardIds(html).sort()).toEqual([TASK_ID, CHILD_ID])
    expect(html).toContain(`<input type="hidden" name="back" value="/p/demo/sprints/${SPRINT_ID}"/>`)
  })

  it('leaves out cards of other sprints and of the backlog', async () => {
    write('tasks/T-b.md', '---\nid: T-b\ntitle: Backlog work\nstatus: open\nupdated: 2026-10-01\n---\n')
    expect(cardIds((await get(`/p/demo/sprints/${SPRINT_ID}`)).html)).not.toContain('T-b')
  })

  it('answers 404 for a sprint that does not exist', async () => {
    expect((await get('/p/demo/sprints/S-nope')).status).toBe(404)
    expect((await get('/p/demo/sprints/S-nope/edit')).status).toBe(404)
    expect((await post('/p/demo/sprints/S-nope/edit', { name: 'x' })).status).toBe(404)
  })
})

describe('creating a sprint', () => {
  const fields = { name: 'Sync client', start: '2026-10-20', end: '2026-11-02', goal: 'Mirror the server.' }

  it('shows the form at /sprints/new, not a sprint page for the ID "new"', async () => {
    const { status, html } = await get('/p/demo/sprints/new')
    expect(status).toBe(200)
    expect(html).toContain('<h1>New sprint</h1>')
    expect(html).toContain('<form method="post" action="/p/demo/sprints"')
    expect(html).toContain('type="date" name="start"')
  })

  it('writes the file and its index line, planned, and goes to the sprint', async () => {
    const res = await post('/p/demo/sprints', fields)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`/p/demo/sprints/${SECOND}`)
    expect((await sprint(SECOND)).data).toMatchObject({ name: 'Sync client', start: '2026-10-20', end: '2026-11-02', status: 'planned' })
    expect((await sprint(SECOND)).body).toBe('## Goal\nMirror the server.\n')
    expect(read('sprints/index')).toContain(`- ${SECOND} | Sync client | planned | 2026-10-02 | sprints/${SECOND}-sync-client.md`)
  })

  it('creates the sprints folder in a register that has none', async () => {
    use(fixtureV2())
    expect((await post('/p/demo/sprints', fields)).status).toBe(302)
    expect((await sprint(SECOND)).title).toBe('Sync client')
  })

  it('comes back to the form with what was typed when a field is wrong', async () => {
    for (const [bad, message] of [
      [{ name: ' ' }, 'A sprint needs a name'],
      [{ start: 'tomorrow' }, 'YYYY-MM-DD'],
      [{ end: '2026-10-01' }, 'cannot end before it starts'],
      [{ start: '', end: '' }, 'YYYY-MM-DD'],
    ] as [Record<string, string>, string][]) {
      const res = await post('/p/demo/sprints', { ...fields, ...bad })
      expect(res.status, message).toBe(400)
      const html = await res.text()
      expect(html).toContain('role="alert"')
      expect(html).toContain(message)
      expect(html).toContain('Mirror the server.')
    }
    expect((await loadRegister(disk(root))).sprints).toHaveLength(1)
    expect((await post('/p/demo/sprints', fields, 'http://evil.example')).status).toBe(403)
  })
})

describe('editing a sprint', () => {
  const edit = async (id: string, change: Record<string, string>) => {
    const html = (await get(`/p/demo/sprints/${id}/edit`)).html
    const s = await sprint(id)
    return post(`/p/demo/sprints/${id}/edit`, {
      name: str(s.data.name), start: str(s.data.start), end: str(s.data.end), status: str(s.data.status), body: s.body,
      hash: hashIn(html), ...change,
    })
  }

  it('shows the form with the sprint\'s values', async () => {
    const { status, html } = await get(`/p/demo/sprints/${SPRINT_ID}/edit`)
    expect(status).toBe(200)
    expect(html).toContain('value="Board foundations"')
    expect(html).toContain('value="2026-10-06"')
    expect(html).toContain('<option value="active" selected')
    expect(html).toContain('A board on files.')
  })

  it('saves the name, dates, status and goal, keeping the comment in the file', async () => {
    const res = await edit(SPRINT_ID, { name: 'Board on files', end: '2026-10-20', status: 'closed', body: '## Goal\nDone.\n' })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`/p/demo/sprints/${SPRINT_ID}`)
    expect((await sprint(SPRINT_ID)).data).toMatchObject({ name: 'Board on files', end: '2026-10-20', status: 'closed' })
    expect(read(SPRINT_FILE)).toContain('# planned | active | closed')
    expect(read(SPRINT_FILE)).toContain('## Goal\nDone.\n')
    expect(read('sprints/index')).toContain(`- ${SPRINT_ID} | Board on files | closed | 2026-10-02 | ${SPRINT_FILE}`)
  })

  it('shows the reason on the form when a second sprint is made active', async () => {
    write(`sprints/${SECOND}-sync-client.md`, second())
    const res = await edit(SECOND, { status: 'active', name: 'Sync client two' })
    expect(res.status).toBe(400)
    const html = await res.text()
    expect(html).toContain('role="alert"')
    expect(html).toContain(`${SPRINT_ID} is already active. Close it before starting ${SECOND}.`)
    expect(html).toContain('value="Sync client two"')
    expect(str((await sprint(SECOND)).data.status)).toBe('planned')
    // Close the first and the second can start.
    expect((await edit(SPRINT_ID, { status: 'closed' })).status).toBe(302)
    expect((await edit(SECOND, { status: 'active' })).status).toBe(302)
    expect(str((await sprint(SECOND)).data.status)).toBe('active')
  })

  it('refuses a wrong field, an unknown status and a save over a file that changed', async () => {
    expect((await edit(SPRINT_ID, { name: '' })).status).toBe(400)
    expect((await edit(SPRINT_ID, { status: 'paused' })).status).toBe(400)
    expect((await edit(SPRINT_ID, { end: '2026-01-01' })).status).toBe(400)
    const html = (await get(`/p/demo/sprints/${SPRINT_ID}/edit`)).html
    write(SPRINT_FILE, read(SPRINT_FILE).replace('A board on files.', 'Changed by an agent.'))
    const res = await post(`/p/demo/sprints/${SPRINT_ID}/edit`, {
      name: 'Mine', start: '2026-10-06', end: '2026-10-19', status: 'active', body: '## Goal\nMy text.\n', hash: hashIn(html),
    })
    expect(res.status).toBe(409)
    const again = await res.text()
    expect(again).toContain('changed on disk')
    expect(again).toContain('Changed by an agent.')
    expect(again).toContain('My text.')
    expect(read(SPRINT_FILE)).toContain('Changed by an agent.')
    expect(str((await sprint(SPRINT_ID)).data.name)).toBe('Board foundations')
  })
})

describe('sprint and priority on the task forms', () => {
  it('offers both on the new-task form and writes them', async () => {
    const { html } = await get('/p/demo/tasks/new')
    expect(html).toContain('<select name="sprint"')
    expect(html).toContain(`<option value="${SPRINT_ID}">`)
    expect(html).toContain('<select name="priority"')
    const res = await post('/p/demo/tasks', { title: 'Planned work', tags: '', goal: '', sprint: SPRINT_ID, priority: 'high' })
    expect(res.status).toBe(302)
    const t = await taskOf('T-20261002-sz-1')
    expect(t.data).toMatchObject({ sprint: SPRINT_ID, priority: 'high' })
    expect((await readHistory(disk(root), t.id)).map((e) => e.type)).toEqual(['created', 'sprint'])
  })

  it('refuses a new task in a sprint that does not exist, on the form', async () => {
    const res = await post('/p/demo/tasks', { title: 'Planned work', tags: '', goal: '', sprint: 'S-nope', priority: '' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('Sprint S-nope not found')
    expect((await loadRegister(disk(root))).tasks).toHaveLength(2)
  })

  it('shows both on the edit form and saves a change', async () => {
    write(`sprints/${SECOND}-sync-client.md`, second())
    const { html } = await get(`/p/demo/tasks/${TASK_ID}/edit`)
    expect(html).toContain(`<option value="${SPRINT_ID}" selected`)
    expect(html).toContain('<option value="high" selected')
    const t = await taskOf(TASK_ID)
    const res = await post(`/p/demo/tasks/${TASK_ID}/edit`, {
      title: t.title, status: 'in progress', tags: 'e2e, auth', body: t.body, hash: hashIn(html), confirm: '1', sprint: SECOND, priority: 'low',
    })
    expect(res.status).toBe(302)
    expect((await taskOf(TASK_ID)).data).toMatchObject({ sprint: SECOND, priority: 'low' })
    expect((await readHistory(disk(root), TASK_ID)).map((e) => [e.type, e.data])).toEqual([
      ['changed', { field: 'priority', from: 'high', to: 'low' }],
      ['sprint', { from: SPRINT_ID, to: SECOND }],
    ])
  })

  it('moves a task to the backlog and clears its priority with empty values', async () => {
    const { html } = await get(`/p/demo/tasks/${TASK_ID}/edit`)
    const t = await taskOf(TASK_ID)
    await post(`/p/demo/tasks/${TASK_ID}/edit`, {
      title: t.title, status: 'in progress', tags: 'e2e, auth', body: t.body, hash: hashIn(html), confirm: '1', sprint: '', priority: '',
    })
    expect(str((await taskOf(TASK_ID)).data.sprint)).toBe('')
    expect(str((await taskOf(TASK_ID)).data.priority)).toBe('')
  })

  it('keeps the sprint and priority when the form posts neither field', async () => {
    const { html } = await get(`/p/demo/tasks/${TASK_ID}/edit`)
    const t = await taskOf(TASK_ID)
    await post(`/p/demo/tasks/${TASK_ID}/edit`, { title: 'Renamed', status: 'in progress', tags: 'e2e', body: t.body, hash: hashIn(html), confirm: '1' })
    expect((await taskOf(TASK_ID)).data).toMatchObject({ title: 'Renamed', sprint: SPRINT_ID, priority: 'high' })
  })

  it('says on a subtask\'s form that no sprint means its parent\'s', async () => {
    const { html } = await get(`/p/demo/tasks/${CHILD_ID}/edit`)
    expect(html).toContain('same as its parent')
    expect(read(CHILD_FILE)).not.toContain('sprint')
  })

  it('keeps a closed sprint in the list only for a task that is in it', async () => {
    write(SPRINT_FILE, read(SPRINT_FILE).replace('status: active', 'status: closed'))
    expect((await get(`/p/demo/tasks/${TASK_ID}/edit`)).html).toContain(`<option value="${SPRINT_ID}" selected`)
    expect((await get('/p/demo/tasks/new')).html).not.toContain(`<option value="${SPRINT_ID}"`)
    expect(read(TASK_FILE)).toContain(`sprint: ${SPRINT_ID}`)
  })
})

describe('sprints in health and search', () => {
  it('links a sprint warning and a search hit to the sprint page', async () => {
    write(`sprints/${SECOND}-sync-client.md`, second('active'))
    const health = (await get('/p/demo/health')).html
    expect(health).toContain('Two active sprints')
    expect(health).toContain(`<a href="/p/demo/sprints/${SECOND}">${SECOND}</a>`)
    expect((await get(`/p/demo/sprints/${SECOND}`)).html).toContain('Two active sprints')
    expect((await get('/p/demo/search?q=mirror+the+server')).html).toContain(`href="/p/demo/sprints/${SECOND}"`)
  })

  it('counts sprints among what a clean health check looked at', async () => {
    expect((await get('/p/demo/health')).html).toContain('1 sprint')
  })
})
