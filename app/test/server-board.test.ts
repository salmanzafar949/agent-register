import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { readHistory } from '../src/core/history'
import { str } from '../src/core/parse'
import { loadRegister } from '../src/core/register'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { CHILD_FILE, CHILD_ID, HEADER, SPRINT_ID, TASK_FILE, TASK_ID, fixtureV3, makeProject, tempDir, disk } from './helpers'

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
const write = (rel: string, text: string) => fs.writeFileSync(path.join(root, rel), text)
const swap = (rel: string, from: string, to: string) => write(rel, read(rel).replace(from, to))
const statusOf = async (id: string) => str((await loadRegister(disk(root))).tasks.find((t) => t.id === id)!.data.status)
const task = (id: string, fields: string) => `---\nid: ${id}\ntitle: ${id} title\n${fields}\n---\n## Goal\n`

/** The HTML of one column. */
function column(html: string, stage: string): string {
  const parts = html.split('<section class="board-column"').slice(1)
  const part = parts.find((p) => p.startsWith(` data-stage="${stage}"`))
  if (part === undefined) throw new Error(`no ${stage} column`)
  return part.split('</section>')[0]
}
/** The HTML of one card. */
function card(html: string, id: string): string {
  const part = html.split('<article class="board-card').slice(1).find((p) => p.includes(`data-id="${id}"`))
  if (part === undefined) throw new Error(`no card for ${id}`)
  return part.split('</article>')[0]
}
const cardIds = (html: string) => [...html.matchAll(/<article class="board-card[^>]*data-id="([^"]*)"/g)].map((m) => m[1])

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  ;({ root, project } = makeProject(fixtureV3()))
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
})

describe('the board page', () => {
  it('has a column per stage, in order, without dropped', async () => {
    const { status, html } = await get('/p/demo/board')
    expect(status).toBe(200)
    expect([...html.matchAll(/<section class="board-column" data-stage="([^"]*)"/g)].map((m) => m[1]))
      .toEqual(['open', 'in progress', 'in review', 'blocked', 'done'])
    expect(cardIds(column(html, 'in progress'))).toEqual([TASK_ID])
    expect(cardIds(column(html, 'open'))).toEqual([CHILD_ID])
    expect(column(html, 'done')).toContain('No cards')
  })

  it('shows on a card its ID, title, holder, tags, priority, sprint and subtask progress', async () => {
    const c = card((await get('/p/demo/board')).html, TASK_ID)
    expect(c).toContain(`href="/p/demo/tasks/${TASK_ID}"`)
    expect(c).toContain('Flaky e2e login test')
    expect(c).toMatch(/codex\/sz<\/span> <span class="chip live badge-lock">live/)
    expect(c).toContain('badge-tag">e2e<')
    expect(c).toContain('badge-priority">high<')
    expect(c).toContain(`href="/p/demo/sprints/${SPRINT_ID}"`)
    expect(c).toContain('Board foundations')
    expect(c).toContain('0/1<span class="sr-only"> done</span>')
    expect(c).not.toContain('badge-blocked')
  })

  it('shows an expired lock as expired, and leaves out a normal priority', async () => {
    const res = await createApp({ now: () => new Date(Date.now() + 5 * 3_600_000) }).request('/p/demo/board')
    const html = await res.text()
    expect(card(html, TASK_ID)).toMatch(/badge-lock">expired/)
    expect(card(html, CHILD_ID)).not.toContain('badge-priority')
    expect(card(html, CHILD_ID)).toContain('unclaimed')
  })

  it('shows a subtask as a card with its parent\'s ID and sprint, and hides subtasks on request', async () => {
    const c = card((await get('/p/demo/board')).html, CHILD_ID)
    expect(c).toContain(`<span class="sr-only">subtask of </span>${TASK_ID}</a>`)
    expect(c).toContain(`<a href="/p/demo/tasks/${TASK_ID}" class="mono">`)
    expect(c).toContain('Board foundations')
    const without = (await get('/p/demo/board?subtasks=0')).html
    expect(cardIds(without)).toEqual([TASK_ID])
    expect(without).toContain('<option value="0" selected')
  })

  it('puts the subtasks of a blocked parent in the blocked column, marked, with their own status', async () => {
    swap(TASK_FILE, 'status: in progress', 'status: blocked')
    const { html } = await get('/p/demo/board')
    expect(cardIds(column(html, 'blocked'))).toEqual([TASK_ID, CHILD_ID])
    const c = card(html, CHILD_ID)
    expect(c).toContain('blocked by parent')
    expect(c).toContain('own status: open')
    expect(c).toContain('<option value="open" selected')
    expect(card(html, TASK_ID)).toContain('1 blocked')
    expect(read(CHILD_FILE)).toBe(fixtureV3()[CHILD_FILE])
  })

  it('hides dropped cards unless asked', async () => {
    write('tasks/T-20261002-sz-2-gone.md', task('T-20261002-sz-2', 'status: dropped\nupdated: 2026-10-02'))
    expect((await get('/p/demo/board')).html).not.toContain('T-20261002-sz-2')
    const { html } = await get('/p/demo/board?dropped=1')
    expect(cardIds(column(html, 'dropped'))).toEqual(['T-20261002-sz-2'])
  })

  it('orders a column by priority and then by the latest update', async () => {
    write('tasks/T-a.md', task('T-a', 'status: open\npriority: low\nupdated: 2026-10-09'))
    write('tasks/T-b.md', task('T-b', 'status: open\npriority: high\nupdated: 2026-10-01'))
    write('tasks/T-c.md', task('T-c', 'status: open\nupdated: 2026-10-05'))
    expect(cardIds(column((await get('/p/demo/board')).html, 'open'))).toEqual(['T-b', 'T-c', CHILD_ID, 'T-a'])
  })

  it('filters by sprint, backlog, tag and holder with GET fields, and keeps them in the form', async () => {
    write('tasks/T-b.md', task('T-b', 'status: open\ntags: [api]\nupdated: 2026-10-01'))
    expect(cardIds((await get(`/p/demo/board?sprint=${SPRINT_ID}`)).html).sort()).toEqual([TASK_ID, CHILD_ID])
    expect(cardIds((await get('/p/demo/board?sprint=backlog')).html)).toEqual(['T-b'])
    expect(cardIds((await get('/p/demo/board?tag=api')).html)).toEqual(['T-b'])
    expect(cardIds((await get('/p/demo/board?holder=codex%2Fsz')).html)).toEqual([TASK_ID])
    const { html } = await get(`/p/demo/board?sprint=${SPRINT_ID}&tag=e2e`)
    expect(html).toContain('<form method="get" action="/p/demo/board"')
    expect(html).toContain(`<option value="${SPRINT_ID}" selected`)
    expect(html).toContain('<option value="e2e" selected')
    expect(html).toContain('<option value="backlog">')
    expect(html).toContain('href="/p/demo/board">Clear')
    const none = await get('/p/demo/board?sprint=S-nope')
    expect(none.status).toBe(200)
    expect(cardIds(none.html)).toEqual([])
    expect(none.html).toContain('<option value="S-nope" selected')
  })

  it('works with no cards, with a malformed file, and with a very long title', async () => {
    const empty = makeProject()
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: empty.project }] })
    const blank = await get('/p/demo/board')
    expect(blank.status).toBe(200)
    expect(cardIds(blank.html)).toEqual([])
    expect(blank.html).toContain('href="/p/demo/tasks/new"')

    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
    const long = `${'A very long title '.repeat(40)}<b>&"x"`
    write('tasks/T-long.md', `---\nid: T-long\ntitle: '${long}'\nstatus: open\nupdated: 2026-10-01\n---\n`)
    write('tasks/T-bad.md', 'not a task')
    write('tasks/T-odd.md', task('T-odd', 'status: waiting'))
    for (let i = 0; i < 60; i++) write(`tasks/T-many-${i}.md`, task(`T-many-${i}`, 'status: done\nupdated: 2026-10-01'))
    const { status, html } = await get('/p/demo/board')
    expect(status).toBe(200)
    expect(card(html, 'T-long')).toContain('&lt;b&gt;&amp;')
    expect(html).not.toContain('<b>&')
    expect(cardIds(column(html, 'done'))).toHaveLength(60)
    expect(cardIds(html)).not.toContain('T-bad')
    const off = html.split('<p class="board-off">')[1].split('</p>')[0]
    expect(off).toContain('Not on the board')
    expect(off).toContain('href="/p/demo/tasks/T-bad"')
    expect(off).toContain('href="/p/demo/tasks/T-odd"')
  })

  it('is the project\'s main page in the navigation, with the overview still reachable', async () => {
    const { html } = await get('/p/demo/board')
    expect(html).toMatch(/<a href="\/p\/demo\/board" aria-current="page"><svg[^>]*>.*?<\/svg><span class="nav-label">Board<\/span>/)
    expect(html).toMatch(/<a href="\/p\/demo"><svg[^>]*>.*?<\/svg><span class="nav-label">Overview<\/span><\/a>/)
    expect((await get('/p/demo')).html).toMatch(/<a href="\/p\/demo" aria-current="page"><svg[^>]*>.*?<\/svg><span class="nav-label">Overview/)
    expect((await get('/')).html).toContain('<a href="/p/demo/board">Demo</a>')
  })

  it('answers 404 for a project that is not on the list', async () => {
    expect((await get('/p/nope/board')).status).toBe(404)
    expect((await post(`/p/nope/tasks/${TASK_ID}/move`, { status: 'done' })).status).toBe(404)
  })
})

describe('moving a card', () => {
  const move = (id: string, fields: Record<string, string>) => post(`/p/demo/tasks/${id}/move`, fields)

  it('has a plain form on every card', async () => {
    const c = card((await get('/p/demo/board?tag=e2e')).html, CHILD_ID)
    expect(c).toContain(`<form method="post" action="/p/demo/tasks/${CHILD_ID}/move" class="board-card-move">`)
    expect(c).toContain('<input type="hidden" name="back" value="/p/demo/board?tag=e2e"/>')
    expect(c).toContain('<select name="status"')
    expect(c).toContain('<option value="in review">')
    expect(c).toContain('<button type="submit"')
  })

  it('writes the new status through the task write, with its index line and one history event', async () => {
    const res = await move(CHILD_ID, { status: 'in review' })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/p/demo/board')
    expect(await statusOf(CHILD_ID)).toBe('in review')
    expect(read(CHILD_FILE)).toContain('updated: 2026-10-02')
    expect(read(CHILD_FILE)).toContain('## Goal\nRetries are wrapped.\n')
    expect(read('tasks/index')).toContain(`- ${CHILD_ID} | retry wrapper | in review | 2026-10-02 | ${CHILD_FILE}`)
    expect((await readHistory(disk(root), CHILD_ID)).map((e) => [e.type, e.actor, e.data])).toEqual([
      ['changed', 'salman/sz', { field: 'status', from: 'open', to: 'in review' }],
    ])
    expect(cardIds(column((await get('/p/demo/board')).html, 'in review'))).toEqual([CHILD_ID])
  })

  it('goes back to the page the form was on, and never to another site or project', async () => {
    const back = async (value: string) => (await move(CHILD_ID, { status: 'open', back: value })).headers.get('location')
    expect(await back('/p/demo/board?sprint=backlog&tag=a%2Fb')).toBe('/p/demo/board?sprint=backlog&tag=a%2Fb')
    expect(await back(`/p/demo/sprints/${SPRINT_ID}`)).toBe(`/p/demo/sprints/${SPRINT_ID}`)
    for (const bad of ['https://evil.example/p/demo/board', '//evil.example/p/demo/board', '/p/other/board', '/p/demo/../other', '/\\evil.example', 'board', '/p/demo/board\nx', '']) {
      expect(await back(bad), bad).toBe('/p/demo/board')
    }
  })

  it('shows a refusal on the board whatever page the form said it was on', async () => {
    for (const back of ['/p/demo/sprints/%E0%A4%A', `/p/demo/sprints/${SPRINT_ID}`, '/p/demo/tasks', '/p/demo/board?sprint=%E0%A4%A&x=%']) {
      const res = await move(CHILD_ID, { status: 'flying', back })
      expect(res.status, back).toBe(400)
      expect(await res.text(), back).toContain('role="alert"')
    }
    const sprint = await (await move(CHILD_ID, { status: 'flying', back: `/p/demo/sprints/${SPRINT_ID}` })).text()
    expect(sprint).toContain(`<option value="${SPRINT_ID}" selected`)
  })

  it('writes nothing when the card is already in that stage', async () => {
    const before = read(CHILD_FILE)
    expect((await move(CHILD_ID, { status: 'open' })).status).toBe(302)
    expect(read(CHILD_FILE)).toBe(before)
    expect(await readHistory(disk(root), CHILD_ID)).toEqual([])
  })

  it('refuses done while a subtask is unfinished, and says so on the board', async () => {
    swap(TASK_FILE, 'claimed_by: codex/sz', 'claimed_by:')
    const before = read(TASK_FILE)
    const res = await move(TASK_ID, { status: 'done', back: '/p/demo/board?tag=e2e' })
    expect(res.status).toBe(400)
    const html = await res.text()
    expect(html).toContain('role="alert"')
    expect(html).toContain(`${TASK_ID} cannot be done while a subtask is unfinished: ${CHILD_ID} is open`)
    expect(cardIds(column(html, 'in progress'))).toEqual([TASK_ID])
    expect(html).toContain('<option value="e2e" selected')
    expect(read(TASK_FILE)).toBe(before)
    expect(await readHistory(disk(root), TASK_ID)).toEqual([])
    // Once the subtask is finished the same move goes through.
    await move(CHILD_ID, { status: 'done' })
    expect((await move(TASK_ID, { status: 'done' })).status).toBe(302)
    expect(await statusOf(TASK_ID)).toBe('done')
  })

  it('asks before moving a card someone else holds a live lock on', async () => {
    const before = read(TASK_FILE)
    const res = await move(TASK_ID, { status: 'in review', back: '/p/demo/board?tag=e2e' })
    expect(res.status).toBe(409)
    const html = await res.text()
    expect(html).toContain('codex/sz')
    expect(html).toContain('the lock is live')
    expect(html).toMatch(/<form method="post" action="\/p\/demo\/tasks\/T-20261001-sz-1\/move" class="board-confirm[\s\S]*name="confirm" value="1"[\s\S]*name="status" value="in review"[\s\S]*name="back" value="\/p\/demo\/board\?tag=e2e"/)
    expect(read(TASK_FILE)).toBe(before)
    const yes = await move(TASK_ID, { status: 'in review', confirm: '1' })
    expect(yes.status).toBe(302)
    expect(await statusOf(TASK_ID)).toBe('in review')
    expect(read(TASK_FILE)).toContain('claimed_by: codex/sz')
  })

  it('does not ask for my own lock or an expired one', async () => {
    swap(TASK_FILE, 'claimed_by: codex/sz', 'claimed_by: salman/sz')
    expect((await move(TASK_ID, { status: 'in review' })).status).toBe(302)
    swap(TASK_FILE, 'claimed_by: salman/sz', 'claimed_by: codex/sz')
    const late = await createApp({ now: () => new Date(Date.now() + 5 * 3_600_000) }).request(`/p/demo/tasks/${TASK_ID}/move`, {
      method: 'POST', body: new URLSearchParams({ status: 'blocked' }), headers: { origin: 'http://localhost' },
    })
    expect(late.status).toBe(302)
    expect(await statusOf(TASK_ID)).toBe('blocked')
  })

  it('answers with the board and a message for a status that does not exist or is missing', async () => {
    for (const fields of [{ status: 'flying' }, {}] as Record<string, string>[]) {
      const res = await move(CHILD_ID, fields)
      expect(res.status).toBe(400)
      expect(await res.text()).toMatch(/role="alert"[^<]*>[^<]*(unknown status|Choose a stage)/)
    }
    expect(await statusOf(CHILD_ID)).toBe('open')
  })

  it('answers 404 for a card that does not exist, 400 for a malformed one and 403 from another origin', async () => {
    expect((await move('T-nope', { status: 'done' })).status).toBe(404)
    write('tasks/T-bad.md', 'not a task')
    write('tasks/index', `${HEADER}`)
    expect((await move('T-bad', { status: 'done' })).status).toBe(400)
    expect((await post(`/p/demo/tasks/${CHILD_ID}/move`, { status: 'done' }, 'http://evil.example')).status).toBe(403)
    expect(await statusOf(CHILD_ID)).toBe('open')
  })

  it('changes only the status and the date: what an agent wrote a moment before survives', async () => {
    // The agent edits the file after the page has read it and before the move is written:
    // the clock is asked in between.
    let asked = 0
    const racing = createApp({
      now: () => {
        if (++asked === 2) {
          swap(CHILD_FILE, 'title: retry wrapper', 'title: retry wrapper, now with jitter')
          swap(CHILD_FILE, 'tags: [e2e, auth]', 'tags: [e2e, auth, flaky]')
          swap(CHILD_FILE, 'Retries are wrapped.', 'Retries are wrapped.\nAnd jittered.')
        }
        return NOW
      },
    })
    const res = await racing.request(`/p/demo/tasks/${CHILD_ID}/move`, {
      method: 'POST', body: new URLSearchParams({ status: 'in review' }), headers: { origin: 'http://localhost' },
    })
    expect(res.status).toBe(302)
    const raw = read(CHILD_FILE)
    expect(raw).toContain('title: retry wrapper, now with jitter')
    expect(raw).toContain('tags: [e2e, auth, flaky]')
    expect(raw).toContain('Retries are wrapped.\nAnd jittered.')
    expect(await statusOf(CHILD_ID)).toBe('in review')
  })

  it('leaves a title with a pipe, and a body with CRLF line ends, exactly as they were', async () => {
    swap(CHILD_FILE, 'title: retry wrapper', 'title: "retry | wrapper"')
    swap(CHILD_FILE, '## Goal\nRetries are wrapped.\n', '## Goal\r\nRetries are wrapped.\r\n')
    await move(CHILD_ID, { status: 'in review' })
    const raw = read(CHILD_FILE)
    expect(raw).toContain('title: "retry | wrapper"')
    expect(raw.endsWith('## Goal\r\nRetries are wrapped.\r\n')).toBe(true)
  })

  it('moves a card with no initials saved, recorded as unknown', async () => {
    saveConfig({ initials: '', name: '', projects: [{ id: 'demo', name: 'Demo', path: project }] })
    expect((await move(CHILD_ID, { status: 'done' })).status).toBe(302)
    expect((await readHistory(disk(root), CHILD_ID))[0].actor).toBe('unknown')
  })
})
