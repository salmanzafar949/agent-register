import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { appendEvent } from '../src/core/history'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { CHILD_FILE, CHILD_ID, MISTAKE_ID, SPRINT_ID, TASK_FILE, TASK_ID, fixtureV2, fixtureV3, makeProject, tempDir, disk } from './helpers'

let root: string
let project: string

const NOW = new Date(2026, 9, 2, 12, 0, 0)
const get = async (url: string) => {
  const res = await createApp({ now: () => NOW }).request(url)
  return { status: res.status, html: await res.text() }
}
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const write = (rel: string, text: string) => fs.writeFileSync(path.join(root, rel), text)
const swap = (rel: string, from: string, to: string) => write(rel, read(rel).replace(from, to))
const subtask = (html: string, id: string) =>
  html.split('<li class="subtask-card').slice(1).find((p) => p.includes(`data-id="${id}"`))!.split('</li>')[0]
const events = (html: string) => [...html.matchAll(/<li class="timeline-event" data-type="([^"]*)">([\s\S]*?)<\/li>/g)].map((m) => [m[1], m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()])

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  ;({ root, project } = makeProject(fixtureV3()))
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
})

describe('the card page', () => {
  it('shows the subtasks once: as cards, not also as the Children section of the body', async () => {
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toContain('<li class="subtask-card')
    const body = html.split('<div class="md')[1].split('</div>')[0]
    expect(body).toContain('The login test passes 50 runs in a row.')
    expect(body).not.toContain('Children')
    expect(body).not.toContain(`${CHILD_ID}`)
    expect(body).not.toContain('tune timeouts')
    // The file is not changed.
    expect(read(TASK_FILE)).toContain('## Children')
  })

  it('keeps a Children section that has text of its own, so nothing written there is hidden', async () => {
    swap(TASK_FILE, `### ${CHILD_ID} — retry wrapper`, `Order matters here.\n\n### ${CHILD_ID} — retry wrapper`)
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toContain('Order matters here.')
  })

  it('shows the Children section when there are no subtask cards to take its place', async () => {
    swap(TASK_FILE, `### ${CHILD_ID} — retry wrapper\n`, '')
    swap(TASK_FILE, '### T-20261001-sz-1.2 — tune timeouts\n', '')
    fs.rmSync(path.join(root, CHILD_FILE))
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).not.toContain('<li class="subtask-card')
    expect(html).toContain('Children')
  })

  it('shows a card\'s sprint and priority', async () => {
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toMatch(new RegExp(`<dt>Sprint</dt><dd><a href="/p/demo/sprints/${SPRINT_ID}">Board foundations</a>`))
    expect(html).toMatch(/<dt>Priority<\/dt><dd><span class="chip bad badge-priority">high<\/span>/)
  })

  it('says backlog and normal for a card with neither', async () => {
    ;({ root, project } = makeProject(fixtureV2()))
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toMatch(/<dt>Sprint<\/dt><dd><span class="muted">backlog<\/span>/)
    expect(html).toMatch(/<dt>Priority<\/dt><dd>normal/)
  })

  it('names a sprint that does not exist instead of linking to it', async () => {
    swap(TASK_FILE, `sprint: ${SPRINT_ID}`, 'sprint: S-nope')
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toContain('S-nope</span> <span class="chip bad">not found')
    expect(html).not.toContain('href="/p/demo/sprints/S-nope"')
  })

  it('lists subtasks as small cards with status and holder, and inline children as plain lines', async () => {
    swap(CHILD_FILE, 'claimed_by:', 'claimed_by: kimi/ak')
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toContain('<h2>Subtasks</h2>')
    const c = subtask(html, CHILD_ID)
    expect(c).toContain(`href="/p/demo/tasks/${CHILD_ID}"`)
    expect(c).toContain('retry wrapper')
    expect(c).toContain('<span class="chip" data-stage="open">open</span>')
    expect(c).toMatch(/kimi\/ak<\/span> <span class="chip live badge-lock">live/)
    const inline = subtask(html, `${TASK_ID}.2`)
    expect(inline).toContain('is-inline')
    expect(inline).toContain('tune timeouts')
    expect(inline).not.toContain('href=')
    expect(html).toContain('0/1 done')
  })

  it('links a subtask to its parent and shows the parent\'s sprint as its own', async () => {
    const { html } = await get(`/p/demo/tasks/${CHILD_ID}`)
    expect(html).toContain(`Subtask of <a class="mono" href="/p/demo/tasks/${TASK_ID}">${TASK_ID}</a>`)
    expect(html).toContain('Flaky e2e login test')
    expect(html).toMatch(new RegExp(`<dt>Sprint</dt><dd><a href="/p/demo/sprints/${SPRINT_ID}">Board foundations</a> <span class="muted small">from its parent`))
    expect(html).not.toContain('<h2>Subtasks</h2>')
    expect(html).toContain(`action="/p/demo/tasks/${CHILD_ID}/claim"`)
  })

  it('says when a subtask is blocked by its parent, keeps its own status and offers no claim', async () => {
    swap(TASK_FILE, 'status: in progress', 'status: blocked')
    const { html } = await get(`/p/demo/tasks/${CHILD_ID}`)
    expect(html).toContain('class="note blocked-by-parent"')
    expect(html).toMatch(/Blocked by its parent[\s\S]*Its own status is[\s\S]*open/)
    expect(html).toContain('<span class="chip warn badge-blocked-by-parent">blocked by parent</span>')
    expect(html).not.toContain(`action="/p/demo/tasks/${CHILD_ID}/claim"`)
    expect(read(CHILD_FILE)).toBe(fixtureV3()[CHILD_FILE])
    const parent = (await get(`/p/demo/tasks/${TASK_ID}`)).html
    expect(subtask(parent, CHILD_ID)).toContain('blocked by parent')
    expect(parent).toContain('1 blocked')
  })

  it('still shows a subtask whose parent is missing', async () => {
    swap(CHILD_FILE, `parent: ${TASK_ID}`, 'parent: T-gone')
    const { status, html } = await get(`/p/demo/tasks/${CHILD_ID}`)
    expect(status).toBe(200)
    expect(html).toContain('T-gone</span> <span class="chip bad">not found')
  })
})

describe('the history timeline', () => {
  it('says so when a card has no history', async () => {
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toContain('<h2>History</h2>')
    expect(html).toContain('No history yet')
    expect(events(html)).toEqual([])
  })

  it('lists events newest first, in plain words', async () => {
    const at = (m: number) => new Date(Date.UTC(2026, 9, 6, 10, m, 0))
    await appendEvent(disk(root), TASK_ID, { type: 'created', actor: 'salman/sz', at: at(0), data: { title: 'x' } })
    await appendEvent(disk(root), TASK_ID, { type: 'claimed', actor: 'claude-code/sz', at: at(1), data: { by: 'claude-code/sz' } })
    await appendEvent(disk(root), TASK_ID, { type: 'changed', actor: 'claude-code/sz', at: at(2), data: { field: 'status', from: 'open', to: 'in progress' } })
    await appendEvent(disk(root), TASK_ID, { type: 'memory', actor: 'claude-code/sz', at: at(3), data: { path: 'memory/x.md' } })
    await appendEvent(disk(root), TASK_ID, { type: 'mistake', actor: 'claude-code/sz', at: at(4), data: { mistake: MISTAKE_ID, status: 'active' } })
    await appendEvent(disk(root), TASK_ID, { type: 'child', actor: 'salman/sz', at: at(5), data: { child: `${TASK_ID}.2` } })
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(events(html)).toEqual([
      ['child', `2026-10-06 10:05:00 UTC subtask ${TASK_ID}.2 added by salman/sz`],
      ['mistake', `2026-10-06 10:04:00 UTC mistake ${MISTAKE_ID} recorded by claude-code/sz`],
      ['memory', '2026-10-06 10:03:00 UTC memory updated by claude-code/sz'],
      ['changed', '2026-10-06 10:02:00 UTC status changed from open to in progress by claude-code/sz'],
      ['claimed', '2026-10-06 10:01:00 UTC claude-code/sz took this card'],
      ['created', '2026-10-06 10:00:00 UTC card created by salman/sz'],
    ])
    expect(html).toContain('<time class="timeline-time" datetime="2026-10-06T10:05:00Z">')
    expect(html).not.toContain('No history yet')
  })

  it('escapes what is in an event and skips lines that are not events', async () => {
    fs.mkdirSync(path.join(root, 'history'))
    fs.writeFileSync(path.join(root, 'history', `${TASK_ID}.ndjson`), [
      JSON.stringify({ id: '1', at: '2026-10-06T10:00:00Z', actor: '<img src=x onerror=alert(1)>', type: 'changed', task: TASK_ID, data: { field: 'title', from: 'a', to: '<script>alert(2)</script>' } }),
      '{"id":"2","at":"2026-10-0',
      JSON.stringify({ id: '3', at: 'not a time', actor: 'x/sz', type: 'flew away', task: TASK_ID }),
      '',
    ].join('\n'))
    const { status, html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(status).toBe(200)
    expect(html).not.toMatch(/<img src=x|<script>alert/)
    expect(events(html).map((e) => e[0])).toEqual(['flew away', 'changed'])
    expect(html).toContain('&lt;script&gt;alert(2)&lt;/script&gt;')
  })

  it('shows the latest 200 events of a long history and says how many there are', async () => {
    for (let i = 0; i < 205; i++) await appendEvent(disk(root), TASK_ID, { type: 'memory', actor: 'a/sz' })
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(events(html)).toHaveLength(200)
    expect(html).toContain('the latest 200 of 205')
  })

  it('shows the page of a task whose ID cannot name a history file', async () => {
    write('tasks/odd.md', '---\nid: "odd id/1"\ntitle: Odd\nstatus: open\n---\n')
    const { status, html } = await get('/p/demo/tasks/odd%20id%2F1')
    expect(status).toBe(200)
    expect(html).toContain('No history yet')
  })
})
