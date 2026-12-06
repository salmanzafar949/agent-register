import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/server/app'
import { scriptProblems, tempDir } from './helpers'

let base: string
const get = (url: string, init?: RequestInit) => createApp().request(url, init)
const browse = (dir: string, extra = '') => get(`/browse?path=${encodeURIComponent(dir)}${extra}`)

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  base = tempDir()
  fs.mkdirSync(path.join(base, 'Zeta'))
  fs.mkdirSync(path.join(base, 'alpha'))
  fs.mkdirSync(path.join(base, 'beta', '.register'), { recursive: true })
  fs.mkdirSync(path.join(base, 'gamma', '.git'), { recursive: true })
  fs.mkdirSync(path.join(base, '.hidden'))
  fs.writeFileSync(path.join(base, 'file.txt'), 'x')
})

describe('the folder picker', () => {
  it('lists sub-folders only, sorted without regard to case', async () => {
    const html = await (await browse(base)).text()
    const names = [...html.matchAll(/<a class="folder"[^>]*>([^<]*)<\/a>/g)].map((m) => m[1])
    expect(names).toEqual(['alpha', 'beta', 'gamma', 'Zeta'])
    expect(html).not.toContain('file.txt')
    expect(scriptProblems(html)).toEqual([])
  })

  it('marks a folder with a register, and one that looks like a project', async () => {
    const html = await (await browse(base)).text()
    const row = (n: string) => html.split('<li').find((x) => x.includes(`>${n}</a>`))!
    expect(row('beta')).toContain('has a register')
    expect(row('gamma')).toContain('project')
    expect(row('gamma')).not.toContain('has a register')
    expect(row('alpha')).not.toMatch(/has a register|>project</)
  })

  it('hides dot folders unless asked', async () => {
    expect(await (await browse(base)).text()).not.toContain('.hidden')
    const shown = await (await browse(base, '&hidden=1')).text()
    expect(shown).toContain('>.hidden</a>')
    expect(shown).toContain(`href="/browse?path=${encodeURIComponent(path.join(base, 'alpha'))}&amp;hidden=1"`)
  })

  it('links into a folder and up, with a breadcrumb, and has no Up at the root', async () => {
    const sub = await (await browse(path.join(base, 'alpha'))).text()
    expect(sub).toContain(`href="/browse?path=${encodeURIComponent(base)}"`)
    expect(sub).toContain('>Up</a>')
    const root = await (await browse(path.parse(base).root)).text()
    expect(root).not.toContain('>Up</a>')
  })

  it('offers "Use this folder" with the path and a name taken from the folder', async () => {
    const dir = path.join(base, 'alpha')
    const html = await (await browse(dir)).text()
    expect(html).toContain(`href="/?path=${encodeURIComponent(dir)}&amp;name=alpha#add-project"`)
    const kept = await (await browse(dir, '&name=Mine')).text()
    expect(kept).toContain(`name=Mine#add-project`)
    expect(kept).toContain('value="Mine"')
  })

  it('says so when the folder itself has a register', async () => {
    expect(await (await browse(path.join(base, 'beta'))).text()).toContain('This folder has a register')
    expect(await (await browse(base)).text()).not.toContain('This folder has a register')
  })

  it('starts in the home folder', async () => {
    const res = await get('/browse')
    expect(res.status).toBe(200)
    expect(await res.text()).toContain(encodeURIComponent(os.homedir()).slice(0, 3))
  })

  it('refuses a file, a missing path and a relative path, with a way back', async () => {
    for (const p of [path.join(base, 'file.txt'), path.join(base, 'nope'), 'relative/dir', '..', '']) {
      const res = await get(`/browse?path=${encodeURIComponent(p)}`)
      if (p === '') { expect(res.status).toBe(200); continue }
      expect(res.status, p).toBe(400)
      expect(await res.text(), p).toContain(`href="/browse?path=${encodeURIComponent(os.homedir())}"`)
    }
    expect((await get(`/browse?path=${encodeURIComponent(`${base}/a\0b`)}`)).status).toBe(400)
  })

  it('follows a linked folder and marks it', async () => {
    fs.symlinkSync(path.join(base, 'alpha'), path.join(base, 'linked'))
    const html = await (await browse(base)).text()
    expect(html.split('<li').find((x) => x.includes('>linked</a>'))).toContain('link')
    expect((await browse(path.join(base, 'linked'))).status).toBe(200)
  })

  it('shows a message and the Up link for a folder that cannot be read', async (ctx) => {
    const dir = path.join(base, 'locked')
    fs.mkdirSync(dir)
    fs.chmodSync(dir, 0o000)
    try {
      try { fs.readdirSync(dir); ctx.skip() } catch { /* cannot read: the test applies */ }
      const res = await browse(dir)
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).toContain('cannot be read')
      expect(html).toContain('>Up</a>')
    } finally {
      fs.chmodSync(dir, 0o755)
    }
  })

  it('escapes folder names', async () => {
    const evil = '<script>alert(1)<b>"\'&\né'
    fs.mkdirSync(path.join(base, evil))
    const html = await (await browse(base)).text()
    expect(html).not.toContain('<script>alert(1)')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;b&gt;')
    expect(scriptProblems(html)).toEqual([])
    const inside = await (await browse(path.join(base, evil))).text()
    expect(inside).not.toContain('<script>alert(1)')
    expect(scriptProblems(inside)).toEqual([])
  })

  it('caps a very long list', async () => {
    const many = path.join(base, 'many')
    fs.mkdirSync(many)
    for (let i = 0; i < 510; i++) fs.mkdirSync(path.join(many, `d${String(i).padStart(3, '0')}`))
    const html = await (await browse(many)).text()
    expect(html.match(/<a class="folder"/g)).toHaveLength(500)
    expect(html).toContain('first 500')
  })

  it('has a form to jump to a typed path, and is read-only', async () => {
    const html = await (await browse(base)).text()
    expect(html).toMatch(/<form method="get" action="\/browse"/)
    expect(html).not.toMatch(/<form[^>]*method="post"/i)
    const res = await get('/browse', { method: 'POST', body: new URLSearchParams({ path: base }), headers: { origin: 'http://localhost' } })
    expect(res.status).toBe(404)
  })

  it('refuses a foreign host', async () => {
    expect((await get(`http://evil.example/browse?path=${encodeURIComponent(base)}`)).status).toBe(403)
  })
})

describe('the Add form', () => {
  it('fills from the query string and offers Browse', async () => {
    const html = await (await get(`/?path=${encodeURIComponent('/x/"y')}&name=${encodeURIComponent('A <b>')}`)).text()
    expect(html).toContain('value="/x/&quot;y"')
    expect(html).toContain('value="A &lt;b&gt;"')
    expect(html).toMatch(/<button[^>]*formmethod="get"[^>]*formaction="\/browse"[^>]*>Browse/)
    expect(html).toContain('Folder')
  })
})
