import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { CHILD_ID, MISTAKE_ID, SPRINT_FILE, SPRINT_ID, TASK_ID, fixtureV3, makeProject, tempDir } from './helpers'

let root: string
const NOW = new Date(2026, 9, 2, 12, 0, 0)
const get = async (url: string) => {
  const res = await createApp({ now: () => NOW }).request(url)
  return { status: res.status, html: await res.text() }
}

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  const made = makeProject(fixtureV3())
  root = made.root
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: made.project }, { id: 'empty', name: 'Empty', path: makeProject().project }] })
})

const PAGES = ['/', '/p/demo', '/p/demo/board', '/p/demo/board?dropped=1', '/p/demo/sprints', `/p/demo/sprints/${SPRINT_ID}`, '/p/demo/sprints/new',
  '/p/demo/tasks', `/p/demo/tasks/${TASK_ID}`, `/p/demo/tasks/${CHILD_ID}`, `/p/demo/tasks/${TASK_ID}/edit`, '/p/demo/tasks/new', '/p/demo/memory',
  `/p/demo/memory/${TASK_ID}`, '/p/demo/mistakes', `/p/demo/mistakes/${MISTAKE_ID}`, '/p/demo/artifacts', '/p/demo/search?q=token', '/p/demo/health',
  '/p/demo/nothing-here']

describe('what every page carries', () => {
  it.each(PAGES)('%s has one style block, no style attributes, nothing from another host and a way past the navigation', async (url) => {
    const { html } = await get(url)
    expect(html.match(/<style>/g)).toHaveLength(1)
    expect(html).not.toMatch(/\sstyle\s*=/i)
    expect(html).not.toMatch(/\b(src|href|action)="(https?:)?\/\//)
    expect(html).not.toMatch(/url\(\s*["']?(https?:|\/\/|data:)/i)
    expect(html).not.toContain('@import')
    expect(html).toContain('<a class="skip" href="#main">')
    expect(html).toContain('<main id="main"')
  })

  it('has a light and a dark scheme, a reduced-motion rule and focus styles', async () => {
    const { html } = await get('/')
    expect(html).toContain('@media (prefers-color-scheme:dark)')
    expect(html).toContain('@media (prefers-reduced-motion:reduce)')
    expect(html).toContain(':focus-visible')
  })
})

describe('the board markup', () => {
  it('puts the move form in a disclosure on the card, with the title as the link to the card', async () => {
    const { html } = await get('/p/demo/board')
    const card = html.split('<article class="board-card').slice(1).find((p) => p.includes(`data-id="${TASK_ID}"`))!.split('</article>')[0]
    expect(card).toMatch(/<h3 class="board-card-title"><a href="\/p\/demo\/tasks\/T-20261001-sz-1"[^>]*>Flaky e2e login test<\/a><\/h3>/)
    expect(card).toMatch(/<details class="board-card-moves"><summary>[\s\S]*<\/summary><form method="post" action="\/p\/demo\/tasks\/T-20261001-sz-1\/move" class="board-card-move">/)
  })

  it('shows subtask progress as one mark per subtask, beside the count', async () => {
    const { html } = await get('/p/demo/board')
    const card = html.split('<article class="board-card').slice(1).find((p) => p.includes(`data-id="${TASK_ID}"`))!.split('</article>')[0]
    expect(card.match(/<span class="seg[ "]/g)).toHaveLength(1)
    expect(card).toContain('badge-progress">0/1 done')
  })

  it('gives each column an anchor and a jump link, and says how many columns the board has', async () => {
    const { html } = await get('/p/demo/board')
    for (const stage of ['open', 'in-progress', 'in-review', 'blocked', 'done']) {
      expect(html).toContain(`id="stage-${stage}"`)
      expect(html).toContain(`href="#stage-${stage}"`)
    }
    expect(html).toContain('data-columns="5"')
    expect((await get('/p/demo/board?dropped=1')).html).toContain('data-columns="6"')
  })

  it('names the stage of a status chip, so that it has the stage\'s colour', async () => {
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toContain('<span class="chip live" data-stage="in progress">in progress</span>')
  })

  it('says an empty board is empty and a filter with no match matches nothing, each with a way on', async () => {
    const empty = await get('/p/empty/board')
    expect(empty.html).toContain('data-empty="board"')
    expect(empty.html).toContain('href="/p/empty/tasks/new"')
    const none = await get('/p/demo/board?tag=nothing')
    expect(none.html).toContain('data-empty="filtered"')
    expect(none.html).toContain('href="/p/demo/board">Clear filters</a>')
    expect((await get('/p/demo/board')).html).not.toContain('data-empty')
  })

  it('shows how far an active sprint is', async () => {
    fs.writeFileSync(path.join(root, SPRINT_FILE), fs.readFileSync(path.join(root, SPRINT_FILE), 'utf8').replace('start: 2026-10-06', 'start: 2026-10-01').replace('end: 2026-10-19', 'end: 2026-10-14'))
    expect((await get('/p/demo/sprints')).html).toContain('day 2 of 14')
    expect((await get(`/p/demo/sprints/${SPRINT_ID}`)).html).toContain('day 2 of 14')
  })
})

describe('tables on a phone', () => {
  // The warnings, search results and artifacts lists stack their cells at phone width,
  // like the tasks table, and do not scroll sideways.
  it.each([
    ['/p/demo/health?kind=broken-link', 'health'], ['/p/demo/search?q=token', 'search'], ['/p/demo/artifacts', 'artifacts'], ['/p/demo', 'overview'],
  ])('%s marks its table as stacked', async (url) => {
    // The health table needs a warning to show.
    fs.writeFileSync(path.join(root, 'tasks/index'), '# x\n- T-ghost | ghost | open | 2026-10-01 | tasks/T-ghost.md\n')
    const { html } = await get(url)
    if (url.includes('health')) expect(html).toContain('<table class="stacked">')
    else expect(html).toMatch(/<table class="[^"]*stacked/)
  })

  it('has the rule that stacks them at 640px', async () => {
    const { html } = await get('/')
    const css = html.split('<style>')[1].split('</style>')[0]
    const phone = css.split('@media (max-width:640px){').slice(1).join('')
    expect(phone).toContain('.stacked thead{display:none}')
    expect(phone).toMatch(/\.stacked tr\{[^}]*display:block/)
    expect(phone).toMatch(/\.stacked td\{[^}]*display:block/)
  })
})
