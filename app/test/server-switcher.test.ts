import fs from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { TASK_ID, fixtureV3, makeProject, tempDir } from './helpers'

const NOW = new Date(2026, 9, 2, 12, 0, 0)
const get = async (url: string) => {
  const res = await createApp({ now: () => NOW }).request(url)
  return { status: res.status, html: await res.text() }
}

let gone: string
beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  gone = makeProject().project
  saveConfig({
    initials: 'sz', name: 'salman',
    projects: [
      { id: 'demo', name: 'Demo', path: makeProject(fixtureV3()).project },
      { id: 'empty', name: 'Empty', path: makeProject().project },
      { id: 'gone', name: 'Gone', path: gone },
    ],
  })
})

// The switcher is the `details.switcher` element.
const switcher = (html: string) => html.split('<details class="pop switcher">')[1].split('</details>')[0]
const rowFor = (html: string, name: string) => switcher(html).split('<li>').find((r) => r.includes(`<span class="sw-pname">${name}</span>`))?.split('</li>')[0] ?? ''

describe('the project switcher', () => {
  it('is a details element of plain links, named for the current project, and lists every project', async () => {
    const { html } = await get('/p/demo/board')
    const sw = switcher(html)
    expect(sw).toContain('<span class="sw-name">Demo</span>')
    for (const name of ['Demo', 'Empty', 'Gone']) expect(sw).toContain(`<span class="sw-pname">${name}</span>`)
    expect(html).not.toMatch(/<details class="pop switcher"[^>]*\sopen/)
  })

  it('marks the current project and no other', async () => {
    const { html } = await get('/p/demo/board')
    expect(rowFor(html, 'Demo')).toContain('aria-current="true"')
    expect(rowFor(html, 'Empty')).not.toContain('aria-current')
    expect(switcher(html).match(/aria-current="true"/g)).toHaveLength(1)
  })

  it('links to the same section in the other project from a section page', async () => {
    for (const section of ['board', 'sprints', 'tasks', 'memory', 'mistakes', 'artifacts', 'health']) {
      expect(rowFor((await get(`/p/demo/${section}`)).html, 'Empty')).toContain(`href="/p/empty/${section}"`)
    }
    expect(rowFor((await get('/p/demo')).html, 'Empty')).toContain('href="/p/empty"')
  })

  it('links to the other project\'s board from a page that has no counterpart there', async () => {
    for (const url of [`/p/demo/tasks/${TASK_ID}`, '/p/demo/tasks/new', '/p/demo/search?q=token', '/p/demo/sprints/new']) {
      expect(rowFor((await get(url)).html, 'Empty')).toContain('href="/p/empty/board"')
    }
  })

  it('ends with All projects and Add a project', async () => {
    const sw = switcher((await get('/p/demo/board')).html)
    expect(sw).toContain('<a href="/">All projects</a>')
    expect(sw).toContain('<a href="/#add-project">Add a project</a>')
    expect(sw.indexOf('All projects')).toBeGreaterThan(sw.lastIndexOf('sw-pname'))
  })

  it('says how many cards are in progress, and how many warnings a project has', async () => {
    const { html } = await get('/p/empty/board')
    expect(rowFor(html, 'Demo')).toContain('1 in progress')
    expect(rowFor(html, 'Empty')).toContain('0 in progress')
    expect(rowFor(html, 'Empty')).not.toContain('chip warn')
  })

  it('counts the warnings of another project', async () => {
    const other = makeProject({ ...fixtureV3(), 'tasks/index': '# x\n- T-ghost | ghost | open | 2026-10-01 | tasks/T-ghost.md\n' })
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: makeProject(fixtureV3()).project }, { id: 'warned', name: 'Warned', path: other.project }] })
    const row = rowFor((await get('/p/demo/board')).html, 'Warned')
    expect(row).toMatch(/<span class="chip warn"><span aria-hidden="true">\d+<\/span><span class="sr-only">\d+ warnings?<\/span>/)
  })

  it('shows a project whose folder is missing as unavailable, without a link, and the page still loads', async () => {
    fs.rmSync(gone, { recursive: true })
    const { status, html } = await get('/p/demo/board')
    expect(status).toBe(200)
    const row = rowFor(html, 'Gone')
    expect(row).toContain('Unavailable: .register/ not found')
    expect(row).not.toContain('<a ')
    expect(rowFor(html, 'Empty')).toContain('href="/p/empty/board"')
  })

  it('shows a project whose register cannot be read as unavailable too', async () => {
    fs.rmSync(`${gone}/.register/tasks`, { recursive: true })
    fs.writeFileSync(`${gone}/.register/tasks`, 'not a folder')
    const { status, html } = await get('/p/demo/board')
    expect(status).toBe(200)
    expect(rowFor(html, 'Gone')).toMatch(/Unavailable|0 in progress/)
  })

  it('escapes project names', async () => {
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'x', name: '<script>alert(1)</script> & "co"', path: makeProject().project }, { id: 'demo', name: 'Demo', path: makeProject(fixtureV3()).project }] })
    const { html } = await get('/p/demo/board')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(switcher(html)).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;co&quot;')
  })

  it('on the project list says Choose a project, marks All projects and hides the project links', async () => {
    const { html } = await get('/')
    expect(switcher(html)).toContain('<span class="sw-name">Choose a project</span>')
    expect(switcher(html)).not.toContain('aria-current="true"')
    expect(switcher(html)).toContain('<a href="/" aria-current="page">All projects</a>')
    expect(html).not.toContain('class="side-nav" aria-label="Project"')
    expect(html).not.toContain('Active sprint')
    expect(html).not.toContain('data-events')
  })

  it('draws on the error page, and when the project list cannot be read', async () => {
    expect((await get('/p/nope/board')).html).toContain('Choose a project')
    fs.writeFileSync(`${process.env.AGENT_REGISTER_HOME}/projects.json`, '{ not json')
    const res = await get('/p/demo/board')
    expect(res.status).toBe(500)
    expect(res.html).toContain('<details class="pop switcher">')
  })

  it('shows who you are in the sidebar, linking to the settings, and a prompt without initials', async () => {
    const html = (await get('/p/demo/board')).html
    const who = html.match(/<a class="side-who"[^>]*>.*?<\/a>/)![0]
    // The name alone, as it was typed. The initials are for IDs and claims, not for display here.
    expect(who).toBe('<a class="side-who" href="/#you"><span class="side-label">You</span><span class="side-name">salman</span></a>')
    expect(who).not.toContain('/sz')
    saveConfig({ initials: 'sz', name: 'Salman Zafar', projects: [{ id: 'demo', name: 'Demo', path: makeProject().project }] })
    expect((await get('/p/demo/board')).html).toContain('<span class="side-name">Salman Zafar</span>')
    saveConfig({ initials: 'sz', name: '', projects: [{ id: 'demo', name: 'Demo', path: makeProject().project }] })
    expect((await get('/p/demo/board')).html).toContain('<span class="side-label">You</span><span>Set your name</span>')
    saveConfig({ initials: '', name: '', projects: [{ id: 'demo', name: 'Demo', path: makeProject().project }] })
    expect((await get('/p/demo/board')).html).toContain('Set your name')
  })

  it('has the navigation with the current page marked, counts, and the active sprint with its day', async () => {
    const { html } = await get('/p/demo/board')
    expect(html).toContain('<nav class="side-nav" aria-label="Project"')
    expect(html.match(/aria-current="page"/g)!.length).toBeGreaterThanOrEqual(2) // the sidebar and the menu draw the same links
    expect(html).toContain('<p class="side-label">Active sprint</p>')
    expect(html).toContain('Board foundations')
  })

  it('has a menu button for narrow windows that is a details element too', async () => {
    expect((await get('/p/demo/board')).html).toContain('<details class="pop menu"><summary aria-label="Menu">')
  })
})
