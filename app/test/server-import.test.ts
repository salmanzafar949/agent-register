import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { loadConfig, saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { fixture, makeProject, scriptProblems, tempDir } from './helpers'

const post = (url: string, fields: Record<string, string>, origin = 'http://localhost') =>
  createApp().request(url, { method: 'POST', body: new URLSearchParams(fields), headers: { origin } })

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
})

const put = (dir: string, files: Record<string, string>) => {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
}

interface Needs { register?: boolean; git?: boolean; memory?: boolean }
/** A folder that needs exactly what is asked for: no register, a .git folder, a .memory folder. */
function folder(n: Needs): string {
  const dir = n.register ? tempDir() : makeProject().project
  if (n.git) fs.mkdirSync(path.join(dir, '.git'))
  if (n.memory) put(dir, { '.memory/a.md': 'hello', '.memory/notes/b.md': 'world!' })
  return dir
}

// The tag of the input with this name, or undefined when the page has none.
const input = (html: string, name: string) => new RegExp(`<input[^>]*name="${name}"[^>]*>`).exec(html)?.[0]

describe('adding a project: what is asked', () => {
  it('adds a folder that needs nothing straight away', async () => {
    const res = await post('/projects', { name: 'Demo', path: folder({}) })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/p/demo/board')
  })

  it('shows the options that apply, and only those, for every combination', async () => {
    for (const register of [false, true]) {
      for (const git of [false, true]) {
        for (const memory of [false, true]) {
          if (!register && !git && !memory) continue
          const dir = folder({ register, git, memory })
          const res = await post('/projects', { name: `P${Number(register)}${Number(git)}${Number(memory)}`, path: dir })
          const html = await res.text()
          const label = JSON.stringify({ register, git, memory })
          expect(res.status, label).toBe(200)
          expect(html.includes('will be created'), label).toBe(register)
          expect(input(html, 'gitignore') !== undefined, label).toBe(git)
          expect(input(html, 'move') !== undefined, label).toBe(memory)
          expect(input(html, 'confirmed'), label).toContain('value="1"')
          expect(loadConfig().projects, label).toEqual([])
        }
      }
    }
  })

  it('does not ask about .gitignore for a folder with neither .git nor .gitignore, or one that already ignores the register', async () => {
    const plain = folder({ memory: true })
    expect(input(await (await post('/projects', { name: 'A', path: plain })).text(), 'gitignore')).toBeUndefined()
    const ignored = folder({ git: true, memory: true })
    fs.writeFileSync(path.join(ignored, '.gitignore'), '/.register/\n')
    expect(input(await (await post('/projects', { name: 'B', path: ignored })).text(), 'gitignore')).toBeUndefined()
  })

  it('asks about .gitignore for a folder with a .gitignore but no .git', async () => {
    const dir = folder({ memory: true })
    fs.writeFileSync(path.join(dir, '.gitignore'), 'dist\n')
    expect(input(await (await post('/projects', { name: 'A', path: dir })).text(), 'gitignore')).toBeDefined()
  })

  it('ticks the .gitignore box and leaves the move box unticked', async () => {
    const html = await (await post('/projects', { name: 'Both', path: folder({ git: true, memory: true }) })).text()
    expect(input(html, 'gitignore')).toMatch(/\schecked/)
    expect(input(html, 'move')).not.toMatch(/\schecked/)
    expect(input(html, 'gitignore')).toContain('type="checkbox"')
    expect(input(html, 'move')).toContain('type="checkbox"')
  })

  it('labels the boxes and says what each does', async () => {
    const html = await (await post('/projects', { name: 'Both', path: folder({ git: true, memory: true }) })).text()
    expect(html).toMatch(/<label[^>]*>\s*<input[^>]*name="gitignore"[^>]*>\s*<span>Add <span class="mono">\.register\/<\/span> to <span class="mono">\.gitignore<\/span>/)
    expect(html).toMatch(/<label[^>]*>\s*<input[^>]*name="move"[^>]*>\s*<span>Move <span class="mono">\.memory\/<\/span> into <span class="mono">\.register\/<\/span>/)
    expect(html).toContain('leave it unticked if the team commits its register')
    expect(html).toContain('2 files')
    expect(html).toContain('11 B')
    expect(html).toContain('.register/artifacts/imported-memory/')
    expect(html).toContain('will no longer exist in the project root')
    expect(html).toContain('will show there as deleted')
    expect(html).toContain('memory holds one file per task')
    expect(html).not.toMatch(/style="/)
    expect(scriptProblems(html).filter((p) => !p.startsWith('script tags'))).toEqual([])
  })

  it('shows the name and folder, carries them in hidden fields, and offers Cancel and one submit button', async () => {
    const dir = folder({ git: true })
    const html = await (await post('/projects', { name: 'Shown <b>', path: dir })).text()
    expect(html).toContain(dir)
    expect(html).toContain('Shown &lt;b&gt;')
    expect(html).not.toContain('Shown <b>')
    expect(input(html, 'name')).toContain('value="Shown &lt;b&gt;"')
    expect(input(html, 'path')).toContain(`value="${dir}"`)
    expect((html.match(/<button/g) ?? []).length).toBe(1)
    expect(html).toMatch(/<a class="btn ghost" href="\/\?name=Shown/)
  })

  it('does not show a .memory that is a link', async () => {
    const dir = makeProject().project
    const elsewhere = tempDir()
    put(elsewhere, { 'x.md': 'x' })
    fs.symlinkSync(elsewhere, path.join(dir, '.memory'))
    expect((await post('/projects', { name: 'Linked', path: dir })).status).toBe(302)
  })
})

describe('adding a project: confirming', () => {
  it('adds the project and does neither when the boxes are left unticked', async () => {
    const dir = folder({ git: true, memory: true })
    const res = await post('/projects', { name: 'Plain', path: dir, confirmed: '1' })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/p/plain/board')
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(false)
    expect(fs.existsSync(path.join(dir, '.memory', 'a.md'))).toBe(true)
    expect(loadConfig().projects.map((p) => p.id)).toEqual(['plain'])
  })

  it('still creates the register when the boxes are unticked', async () => {
    const dir = folder({ register: true, git: true })
    const res = await post('/projects', { name: 'Fresh', path: dir, confirmed: '1' })
    expect(res.status).toBe(302)
    expect(fs.existsSync(path.join(dir, '.register', 'tasks', 'index'))).toBe(true)
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(false)
  })

  it('does both when both are ticked, and carries a notice made of codes', async () => {
    const dir = folder({ git: true, memory: true })
    const res = await post('/projects', { name: 'Both', path: dir, confirmed: '1', gitignore: '1', move: '1' })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/p/both/board?moved=2&gi=2')
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe('.register/\n')
    expect(fs.existsSync(path.join(dir, '.memory'))).toBe(false)
    expect(fs.readFileSync(path.join(dir, '.register', 'artifacts', 'imported-memory', 'notes', 'b.md'), 'utf8')).toBe('world!')
    const board = await (await createApp().request('/p/both/board?moved=2&gi=1')).text()
    expect(board).toContain('Moved 2 files from .memory/ to .register/artifacts/imported-memory/ and added .register/ to .gitignore')
  })

  it('does only the box that is ticked', async () => {
    const a = folder({ git: true, memory: true })
    const ra = await post('/projects', { name: 'A', path: a, confirmed: '1', gitignore: '1' })
    expect(ra.headers.get('location')).toBe('/p/a/board?gi=2')
    expect(fs.existsSync(path.join(a, '.memory', 'a.md'))).toBe(true)
    const b = folder({ git: true, memory: true })
    const rb = await post('/projects', { name: 'B', path: b, confirmed: '1', move: '1' })
    expect(rb.headers.get('location')).toBe('/p/b/board?moved=2')
    expect(fs.existsSync(path.join(b, '.gitignore'))).toBe(false)
  })

  it('says when .gitignore was created, and when the register was', async () => {
    const dir = folder({ register: true, git: true })
    const res = await post('/projects', { name: 'Fresh', path: dir, confirmed: '1', gitignore: '1' })
    expect(res.headers.get('location')).toBe('/p/fresh/board?reg=1&gi=2')
    const board = await (await createApp().request('/p/fresh/board?reg=1&gi=2')).text()
    expect(board).toContain('Created .register/ and created .gitignore with .register/ in it')
  })

  it('keeps the old init flag working', async () => {
    const dir = tempDir()
    const res = await post('/projects', { name: 'Old', path: dir, init: '1' })
    expect(res.status).toBe(302)
    expect(fs.existsSync(path.join(dir, '.register', 'tasks', 'index'))).toBe(true)
  })

  it('ignores a ticked box that does not apply', async () => {
    const dir = folder({})
    const res = await post('/projects', { name: 'Odd', path: dir, confirmed: '1', gitignore: '1', move: '1' })
    expect(res.headers.get('location')).toBe('/p/odd/board')
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(false)
  })

  it('checks the name before it touches anything', async () => {
    await post('/projects', { name: 'Taken', path: folder({}) })
    const dir = folder({ git: true, memory: true })
    const res = await post('/projects', { name: 'taken', path: dir, confirmed: '1', gitignore: '1', move: '1' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('already exists')
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(false)
    expect(fs.existsSync(path.join(dir, '.memory', 'a.md'))).toBe(true)
  })

  it('stops with the error on the confirmation page and adds no project when the move fails', async () => {
    const dir = folder({ git: true, memory: true })
    const outside = tempDir()
    fs.mkdirSync(path.join(dir, '.register', 'artifacts'), { recursive: true })
    fs.symlinkSync(outside, path.join(dir, '.register', 'artifacts', 'imported-memory'))
    const res = await post('/projects', { name: 'Bad', path: dir, confirmed: '1', gitignore: '1', move: '1' })
    expect(res.status).toBe(400)
    const html = await res.text()
    expect(html).toMatch(/class="note bad"[^>]*role="alert"/)
    expect(html).toContain('outside the register')
    expect(loadConfig().projects).toEqual([])
    expect(fs.readdirSync(outside)).toEqual([])
    expect(fs.existsSync(path.join(dir, '.memory', 'a.md'))).toBe(true)
    // The page can be submitted again: same options, same ticks.
    expect(input(html, 'gitignore')).toMatch(/\schecked/)
    expect(input(html, 'move')).toMatch(/\schecked/)
    expect(input(html, 'name')).toContain('value="Bad"')
  })

  it('stops before the move when the .gitignore step fails', async () => {
    if (process.getuid?.() === 0) return
    const dir = folder({ git: true, memory: true })
    fs.chmodSync(dir, 0o555)
    try {
      const res = await post('/projects', { name: 'Locked', path: dir, confirmed: '1', gitignore: '1', move: '1' })
      expect(res.status).toBe(400)
      expect(await res.text()).toContain('role="alert"')
    } finally {
      fs.chmodSync(dir, 0o755)
    }
    expect(loadConfig().projects).toEqual([])
    expect(fs.existsSync(path.join(dir, '.memory', 'a.md'))).toBe(true)
  })

  it('refuses cross-origin and origin-less posts', async () => {
    const dir = folder({ git: true, memory: true })
    const fields = { name: 'X', path: dir, confirmed: '1', gitignore: '1', move: '1' }
    expect((await post('/projects', fields, 'http://evil.example')).status).toBe(403)
    const bare = await createApp().request('/projects', { method: 'POST', body: new URLSearchParams(fields) })
    expect(bare.status).toBe(403)
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(false)
    expect(fs.existsSync(path.join(dir, '.memory', 'a.md'))).toBe(true)
  })
})

describe('the one-time notice', () => {
  const board = async (query: string) => {
    const { project } = makeProject(fixture())
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
    return (await createApp().request(`/p/demo/board${query}`)).text()
  }

  it('shows nothing without codes', async () => {
    expect(await board('')).not.toContain('class="note ok"')
  })

  it('is built from numbers and fixed codes only', async () => {
    const html = await board('?moved=%3Cscript%3Ealert(1)%3C%2Fscript%3E&gi=%22%3E%3Cimg%20src%3Dx%3E&skipped=%3Cb%3E&reg=yes')
    expect(html).not.toContain('class="note ok"')
    // The address is carried inside the page's own links only percent-encoded, never as markup.
    expect(html).not.toContain('<img src=x>')
    expect(html).not.toContain('<script>alert')
    expect(scriptProblems(html)).toEqual([])
  })

  it('reads one file in the singular and says what was left behind', async () => {
    const html = await board('?moved=1&skipped=2')
    expect(html).toContain('Moved 1 file from .memory/')
    expect(html).toContain('2 entries')
    expect(html).toContain('left in .memory/')
  })

  it('is also shown on the overview', async () => {
    const { project } = makeProject(fixture())
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
    const html = await (await createApp().request('/p/demo?moved=3')).text()
    expect(html).toContain('Moved 3 files from .memory/')
  })
})

describe('projects already in the list', () => {
  const listed = (withMemory: boolean) => {
    const { project } = makeProject(fixture())
    if (withMemory) put(project, { '.memory/a.md': 'hello', '.memory/notes/b.md': 'world!' })
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
    return project
  }

  it('shows a quiet notice on the overview only when .memory exists', async () => {
    listed(false)
    expect(await (await createApp().request('/p/demo')).text()).not.toContain('import-memory')
    listed(true)
    const html = await (await createApp().request('/p/demo')).text()
    expect(html).toContain('<a href="/p/demo/import-memory">Move .memory/ into the register</a>')
  })

  it('does not show it for a .memory that is a link', async () => {
    const project = listed(false)
    const elsewhere = tempDir()
    fs.symlinkSync(elsewhere, path.join(project, '.memory'))
    expect(await (await createApp().request('/p/demo')).text()).not.toContain('import-memory')
  })

  it('shows the same warning on its own page, and changes nothing on a visit', async () => {
    const project = listed(true)
    const res = await createApp().request('/p/demo/import-memory')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('2 files')
    expect(html).toContain('will no longer exist in the project root')
    expect(html).toContain('will show there as deleted')
    expect(html).toContain('memory holds one file per task')
    expect(html).toMatch(/<form[^>]*method="post"[^>]*action="\/p\/demo\/import-memory"/)
    expect(fs.existsSync(path.join(project, '.memory', 'a.md'))).toBe(true)
  })

  it('says there is nothing to move when .memory is gone', async () => {
    listed(false)
    const html = await (await createApp().request('/p/demo/import-memory')).text()
    expect(html.replace(/<[^>]+>/g, '')).toContain('no .memory/ folder')
    expect(html).not.toContain('<form method="post"')
  })

  it('moves the files on POST and goes to the overview with a notice', async () => {
    const project = listed(true)
    const res = await post('/p/demo/import-memory', {})
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/p/demo?moved=2')
    expect(fs.existsSync(path.join(project, '.memory'))).toBe(false)
    expect(fs.existsSync(path.join(project, '.register', 'artifacts', 'imported-memory', 'a.md'))).toBe(true)
    expect(fs.existsSync(path.join(project, '.gitignore'))).toBe(false)
  })

  it('shows the error and keeps the files when the move fails', async () => {
    const project = listed(true)
    const outside = tempDir()
    fs.symlinkSync(outside, path.join(project, '.register', 'artifacts', 'imported-memory'))
    const res = await post('/p/demo/import-memory', {})
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('role="alert"')
    expect(fs.existsSync(path.join(project, '.memory', 'a.md'))).toBe(true)
    expect(fs.readdirSync(outside)).toEqual([])
  })

  it('refuses cross-origin and origin-less posts', async () => {
    const project = listed(true)
    expect((await post('/p/demo/import-memory', {}, 'http://evil.example')).status).toBe(403)
    expect((await post('/p/demo/import-memory', {}, 'null')).status).toBe(403)
    const bare = await createApp().request('/p/demo/import-memory', { method: 'POST' })
    expect(bare.status).toBe(403)
    expect(fs.existsSync(path.join(project, '.memory', 'a.md'))).toBe(true)
  })

  it('moved files appear in the artifacts list and the project has no warnings', async () => {
    listed(true)
    await post('/p/demo/import-memory', {})
    const artifacts = await (await createApp().request('/p/demo/artifacts')).text()
    expect(artifacts).toContain('imported-memory')
    expect(artifacts).toContain('b.md')
    const health = await (await createApp().request('/p/demo/health')).text()
    expect(health).not.toContain('not-indexed')
    expect(health).not.toContain('No line in artifacts/index')
  })
})
