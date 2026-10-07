import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { TASK_ID, fixture, makeProject, scriptProblems, tempDir } from './helpers'

const HOSTILE = '<script>window.x=1</script><img src=x onerror=alert(1)>'
const RENDER_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'"

let root: string
let outside: string
const get = (url: string) => createApp().request(url)
const page = `/p/demo/artifacts/${TASK_ID}/page.html`
const render = `/p/demo/render/artifacts/${TASK_ID}/page.html`

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  const made = makeProject(fixture())
  root = made.root
  outside = tempDir()
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: made.project }] })
  fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'page.html'), HOSTILE)
})

describe('the render route', () => {
  // A sandboxed page that is the whole tab may still send that tab elsewhere, so the
  // rendered page is only ever served into a frame.
  it('sends a browser that opens it as a page of its own back to the artifact view', async () => {
    for (const dest of ['document', 'empty', 'image', 'script']) {
      const res = await createApp().request(render, { headers: { 'Sec-Fetch-Dest': dest } })
      expect(res.status).toBe(303)
      expect(res.headers.get('location')).toBe(page)
      expect(await res.text()).not.toContain('window.x=1')
    }
  })

  it('serves it to a frame', async () => {
    const res = await createApp().request(render, { headers: { 'Sec-Fetch-Dest': 'iframe' } })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(HOSTILE)
  })

  it('serves the bytes of an html artifact with its own sandbox headers', async () => {
    const res = await get(render)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(res.headers.get('content-security-policy')).toBe(RENDER_CSP)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.text()).toBe(HOSTILE)
  })

  it('also serves .htm, with the bytes unchanged', async () => {
    const bytes = Buffer.from([0xef, 0xbb, 0xbf, 0x3c, 0x62, 0x3e, 0xff, 0x0d, 0x0a])
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'old.HTM'), bytes)
    const res = await get(`/p/demo/render/artifacts/${TASK_ID}/old.HTM`)
    expect(res.status).toBe(200)
    expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes)
  })

  it('never lets the document act as the app', async () => {
    const csp = (await get(render)).headers.get('content-security-policy')!
    expect(csp).toContain('sandbox allow-scripts;')
    for (const token of ['allow-same-origin', 'allow-top-navigation', 'allow-forms', 'allow-popups']) expect(csp).not.toContain(token)
    expect(csp).toContain("connect-src 'none'")
  })

  it('refuses what is not an html file under artifacts/', async () => {
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'notes.txt'), 'x')
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'a.svg'), '<svg onload=alert(1)/>')
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'page.html.txt'), 'x')
    fs.writeFileSync(path.join(root, 'outside.html'), '<b>x</b>')
    fs.mkdirSync(path.join(root, 'artifacts', TASK_ID, 'dir.html'))
    for (const p of [
      `artifacts/${TASK_ID}/notes.txt`, `artifacts/${TASK_ID}/a.svg`, `artifacts/${TASK_ID}/page.html.txt`, `artifacts/${TASK_ID}/dir.html`,
      `artifacts/${TASK_ID}/nope.html`, 'outside.html', `tasks/${TASK_ID}.html`, 'artifacts', 'artifacts/',
    ]) {
      const res = await get(`/p/demo/render/${p}`)
      expect([400, 404], p).toContain(res.status)
      expect(res.headers.get('content-type'), p).not.toContain('application/octet-stream')
      expect(res.headers.get('content-security-policy'), p).not.toContain('allow-scripts')
    }
  })

  it('refuses traversal, in plain and encoded form', async () => {
    fs.writeFileSync(path.join(root, 'secret.html'), '<b>secret</b>')
    for (const p of [
      'artifacts/../secret.html', 'artifacts/%2e%2e/secret.html', `artifacts/${TASK_ID}/..%2f..%2fsecret.html`,
      `artifacts/${TASK_ID}/%2e%2e%2f%2e%2e%2fsecret.html`, `artifacts/${TASK_ID}/..%2F..%2F..%2F..%2Fetc%2Fpasswd.html`,
    ]) {
      const res = await get(`/p/demo/render/${p}`)
      expect([400, 404], p).toContain(res.status)
      expect(await res.text(), p).not.toContain('secret')
    }
  })

  it('refuses a link that leaves the register', async () => {
    fs.writeFileSync(path.join(outside, 'x.html'), '<b>outside</b>')
    fs.symlinkSync(path.join(outside, 'x.html'), path.join(root, 'artifacts', TASK_ID, 'link.html'))
    fs.symlinkSync(outside, path.join(root, 'artifacts', 'dirlink'))
    for (const p of [`artifacts/${TASK_ID}/link.html`, 'artifacts/dirlink/x.html']) {
      const res = await get(`/p/demo/render/${p}`)
      expect(res.status, p).toBe(400)
      expect(await res.text(), p).not.toContain('outside</b>')
    }
  })

  it('answers an undecodable path with 400', async () => {
    expect((await get(`/p/demo/render/artifacts/${TASK_ID}/%E0%A4%A.html`)).status).toBe(400)
  })

  it('refuses a foreign host like every other route', async () => {
    expect((await get(`http://evil.example${render}`)).status).toBe(403)
  })
})

describe('the artifact view of an html file', () => {
  it('shows the file in a sandboxed frame, and inlines none of it', async () => {
    const res = await get(page)
    const html = await res.text()
    expect(res.status).toBe(200)
    const frames = html.match(/<iframe\b[^>]*>/g) ?? []
    expect(frames).toHaveLength(1)
    expect(frames[0]).toContain('sandbox="allow-scripts"')
    expect(frames[0]).toContain(`src="${render}"`)
    expect(frames[0]).toContain('referrerpolicy="no-referrer"')
    expect(frames[0]).toContain('loading="lazy"')
    expect(frames[0]).toMatch(/title="[^"]+"/)
    expect(frames[0]!.match(/sandbox="([^"]*)"/)![1].split(/\s+/)).toEqual(['allow-scripts'])
    expect(html).not.toContain('<script>window.x=1')
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('onerror=alert(1)>')
    expect(scriptProblems(html)).toEqual([])
  })

  it('has a Rendered and Source switch and a download link, and no link that opens the rendered page on its own', async () => {
    const html = await (await get(page)).text()
    expect(html).toContain(`href="${page}?view=source"`)
    expect(html).not.toContain('Open in a new tab')
    expect(html).not.toMatch(new RegExp(`<a\\b[^>]*href="${render}"`))
    expect(html).toContain(`href="/p/demo/raw/artifacts/${TASK_ID}/page.html"`)
    expect(html).toContain('cannot reach the register or the network')
    const rendered = html.match(/<a\b[^>]*>Rendered<\/a>/)![0]
    expect(rendered).toContain('aria-current')
    expect(html.match(/<a\b[^>]*>Source<\/a>/)![0]).not.toContain('aria-current')
  })

  it('shows the escaped source and no frame with ?view=source', async () => {
    const html = await (await get(`${page}?view=source`)).text()
    expect(html).not.toContain('<iframe')
    expect(html).toContain('&lt;script&gt;window.x=1&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('<script>window.x=1')
    expect(html.match(/<a\b[^>]*>Source<\/a>/)![0]).toContain('aria-current')
    expect(html.match(/<a\b[^>]*>Rendered<\/a>/)![0]).not.toContain('aria-current')
  })

  it('shows a very large file as source, with a link to render it anyway', async () => {
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'big.html'), '<p>x</p>'.padEnd(2_100_000, ' '))
    const big = `/p/demo/artifacts/${TASK_ID}/big.html`
    const html = await (await get(big)).text()
    expect(html).not.toContain('<iframe')
    expect(html).toContain(`href="${big}?view=render"`)
    const forced = await (await get(`${big}?view=render`)).text()
    expect(forced).toContain('<iframe')
  })

  it('treats .htm the same way', async () => {
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'a.htm'), '<p>x</p>')
    expect(await (await get(`/p/demo/artifacts/${TASK_ID}/a.htm`)).text()).toContain(`src="/p/demo/render/artifacts/${TASK_ID}/a.htm"`)
  })
})

describe('the policies', () => {
  it('lets the page frame its own origin and loosens nothing else', async () => {
    for (const url of ['/', page, `${page}?view=source`, '/p/demo/board', '/nope', `/p/demo/raw/artifacts/${TASK_ID}/page.html`]) {
      const csp = (await get(url)).headers.get('content-security-policy')!
      const d = Object.fromEntries(csp.split(';').map((x) => x.trim().split(/\s+/)).map(([n, ...v]) => [n, v]))
      expect(d['frame-src'], url).toEqual(["'self'"])
      expect(d['frame-ancestors'], url).toEqual(["'none'"])
      expect(d['script-src'], url).toEqual(["'self'"])
      expect(d['connect-src'], url).toEqual(["'self'"])
      expect(csp, url).not.toContain('sandbox')
    }
  })
})
