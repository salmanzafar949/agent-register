import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { HEADER, TASK_ID, fixture, makeProject, scriptProblems, tempDir } from './helpers'

let root: string
const get = async (url: string) => (await createApp().request(url)).text()
const dir = () => path.join(root, 'artifacts', TASK_ID)
const cards = (html: string) => html.split(/<div class="acard(?: gone)?">/).slice(1)

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  const made = makeProject(fixture())
  root = made.root
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: made.project }] })
})

describe('the artifacts grid', () => {
  it('has a card per artifact, grouped by task, and no table', async () => {
    fs.writeFileSync(path.join(dir(), 'a.txt'), 'x')
    fs.writeFileSync(path.join(root, 'artifacts', 'loose.txt'), 'y')
    const html = await get('/p/demo/artifacts')
    expect(html).not.toContain('<table')
    expect(html).toContain('class="agrid"')
    expect(cards(html)).toHaveLength(3)
    expect(html).toContain(`href="/p/demo/tasks/${TASK_ID}"`)
    expect(html).toContain('Flaky e2e login test')
    expect(html.indexOf(TASK_ID)).toBeLessThan(html.indexOf('Not under a task folder'))
    expect(html).toContain(`href="/p/demo/artifacts/${TASK_ID}/a.txt"`)
    expect(html).toContain('1 B')
  })

  it('shows the index title of an artifact', async () => {
    fs.writeFileSync(path.join(root, 'artifacts/index'), `${HEADER}- ${TASK_ID} | Retry report | report | 2026-10-01 | artifacts/${TASK_ID}/retry-report.md\n`)
    expect(await get('/p/demo/artifacts')).toContain('Retry report')
  })

  it('previews an image, markdown, text, html and anything else in their own way', async () => {
    fs.writeFileSync(path.join(dir(), 'shot.png'), 'png')
    fs.writeFileSync(path.join(dir(), 'p.html'), '<b>hi</b>')
    fs.writeFileSync(path.join(dir(), 'blob.bin'), 'x')
    fs.writeFileSync(path.join(dir(), 'bin.txt'), Buffer.from([65, 0, 66]))
    const c = cards(await get('/p/demo/artifacts'))
    const of = (n: string) => c.find((x) => x.includes(`>${n}</a>`))!
    expect(of('shot.png')).toMatch(/<img src="\/p\/demo\/raw\/artifacts\/[^"]+shot\.png" alt="" loading="lazy"/)
    expect(of('retry-report.md')).toContain('<pre># Retry report')
    expect(of('p.html')).toContain(`<iframe sandbox="allow-scripts" src="/p/demo/render/artifacts/${TASK_ID}/p.html"`)
    expect(of('blob.bin')).toContain('<svg')
    expect(of('blob.bin')).toContain('.bin')
    expect(of('blob.bin')).not.toContain('<iframe')
    expect(of('bin.txt')).toContain('<svg')
  })

  it('escapes a text preview and reads only the start of the file', async () => {
    fs.writeFileSync(path.join(dir(), 'x.txt'), `<script>alert(1)</script>\n${'z'.repeat(900_000)}TAILMARK`)
    const html = await get('/p/demo/artifacts')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)')
    expect(html).not.toContain('TAILMARK')
    expect(scriptProblems(html)).toEqual([])
  })

  it('shows a live miniature for the first 12 html files only, sandboxed and out of the tab order', async () => {
    for (let i = 0; i < 15; i++) fs.writeFileSync(path.join(dir(), `h${String(i).padStart(2, '0')}.html`), '<b>x</b>')
    const html = await get('/p/demo/artifacts')
    const frames = html.match(/<iframe\b[^>]*>/g)!
    expect(frames).toHaveLength(12)
    for (const f of frames) {
      expect(f.match(/sandbox="([^"]*)"/)![1]).toBe('allow-scripts')
      expect(f).toContain('tabindex="-1"')
      expect(f).toContain('aria-hidden="true"')
      expect(f).toContain('loading="lazy"')
    }
    expect(cards(html).filter((x) => x.includes('h14.html'))[0]).not.toContain('<iframe')
    expect(cards(html).filter((x) => x.includes('h14.html'))[0]).toContain('<svg')
  })

  it('keeps a card for a listed artifact that is not on disk', async () => {
    fs.writeFileSync(path.join(root, 'artifacts/index'), `${HEADER}- ${TASK_ID} | Gone | report | 2026-10-01 | artifacts/${TASK_ID}/gone.md\n`)
    const gone = cards(await get('/p/demo/artifacts')).find((x) => x.includes('gone.md'))!
    expect(gone).toContain('not found')
    expect(gone).not.toContain('<a class="acard-name"')
  })

  it('says so when there are no artifacts', async () => {
    fs.rmSync(path.join(root, 'artifacts'), { recursive: true })
    fs.mkdirSync(path.join(root, 'artifacts'))
    expect(await get('/p/demo/artifacts')).toContain('No artifacts yet')
  })
})
