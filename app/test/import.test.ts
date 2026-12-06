import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkHealth } from '../src/core/health'
import { loadRegister } from '../src/core/register'
import { ignoreRegister, importMemory, inspectProject, moveFile } from '../src/import'
import { makeProject, tempDir, disk } from './helpers'

const put = (dir: string, files: Record<string, string>) => {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
}
const read = (...parts: string[]) => fs.readFileSync(path.join(...parts), 'utf8')
const TODAY = '2026-10-08'
const DEST = (project: string) => path.join(project, '.register', 'artifacts', 'imported-memory')

describe('inspectProject', () => {
  it('reports a bare folder as needing only a register', async () => {
    expect(inspectProject(tempDir())).toEqual({ needsRegister: true, memory: null, gitignore: false })
  })

  it('reports nothing for a folder with a register and no .memory, .git or .gitignore', async () => {
    expect(inspectProject(makeProject().project)).toEqual({ needsRegister: false, memory: null, gitignore: false })
  })

  it('offers the gitignore line for a git work tree and for a folder with a .gitignore', async () => {
    const git = tempDir()
    fs.mkdirSync(path.join(git, '.git'))
    expect(inspectProject(git).gitignore).toBe(true)
    const plain = tempDir()
    fs.writeFileSync(path.join(plain, '.gitignore'), 'node_modules\n')
    expect(inspectProject(plain).gitignore).toBe(true)
  })

  it('treats a .git file, as a linked work tree has, like a .git folder', async () => {
    const dir = tempDir()
    fs.writeFileSync(path.join(dir, '.git'), 'gitdir: /elsewhere\n')
    expect(inspectProject(dir).gitignore).toBe(true)
  })

  it('does not offer the line when .gitignore already ignores the register', async () => {
    for (const line of ['.register', '.register/', '/.register', '/.register/', '  .register/  ']) {
      const dir = tempDir()
      fs.mkdirSync(path.join(dir, '.git'))
      fs.writeFileSync(path.join(dir, '.gitignore'), `dist\n${line}\n`)
      expect(inspectProject(dir).gitignore).toBe(false)
    }
  })

  it('does not offer the line when .gitignore is a folder or a link', async () => {
    const dir = tempDir()
    fs.mkdirSync(path.join(dir, '.git'))
    fs.mkdirSync(path.join(dir, '.gitignore'))
    expect(inspectProject(dir).gitignore).toBe(false)
    const linked = tempDir()
    fs.mkdirSync(path.join(linked, '.git'))
    fs.writeFileSync(path.join(linked, 'real'), '')
    fs.symlinkSync(path.join(linked, 'real'), path.join(linked, '.gitignore'))
    expect(inspectProject(linked).gitignore).toBe(false)
  })

  it('counts the files and bytes in .memory, nested ones included', async () => {
    const dir = tempDir()
    put(dir, { '.memory/a.md': 'hello', '.memory/sub/deep/b.md': 'world!!', '.memory/sub/c.txt': '' })
    expect(inspectProject(dir).memory).toEqual({ files: 3, bytes: 12, skipped: 0 })
  })

  it('counts links in .memory as skipped, not as files', async () => {
    const dir = tempDir()
    put(dir, { '.memory/a.md': 'x' })
    fs.symlinkSync(path.join(dir, '.memory', 'a.md'), path.join(dir, '.memory', 'link.md'))
    expect(inspectProject(dir).memory).toEqual({ files: 1, bytes: 1, skipped: 1 })
  })

  it('ignores a .memory that is a link, or a plain file', async () => {
    const dir = tempDir()
    const elsewhere = tempDir()
    put(elsewhere, { 'x.md': 'x' })
    fs.symlinkSync(elsewhere, path.join(dir, '.memory'))
    expect(inspectProject(dir).memory).toBeNull()
    const file = tempDir()
    fs.writeFileSync(path.join(file, '.memory'), 'x')
    expect(inspectProject(file).memory).toBeNull()
  })
})

describe('ignoreRegister', () => {
  it('creates .gitignore when there is none', async () => {
    const dir = tempDir()
    expect(ignoreRegister(dir)).toBe('created')
    expect(read(dir, '.gitignore')).toBe('.register/\n')
  })

  it('appends to a file that ends with a newline, keeping what is there', async () => {
    const dir = tempDir()
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\ndist\n')
    expect(ignoreRegister(dir)).toBe('added')
    expect(read(dir, '.gitignore')).toBe('node_modules\ndist\n.register/\n')
  })

  it('adds a newline first when the file does not end with one', async () => {
    const dir = tempDir()
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules')
    ignoreRegister(dir)
    expect(read(dir, '.gitignore')).toBe('node_modules\n.register/\n')
  })

  it('keeps CRLF endings, and uses them for the new line', async () => {
    const dir = tempDir()
    fs.writeFileSync(path.join(dir, '.gitignore'), 'a\r\nb\r\n')
    ignoreRegister(dir)
    expect(read(dir, '.gitignore')).toBe('a\r\nb\r\n.register/\r\n')
    const bare = tempDir()
    fs.writeFileSync(path.join(bare, '.gitignore'), 'a\r\nb')
    ignoreRegister(bare)
    expect(read(bare, '.gitignore')).toBe('a\r\nb\r\n.register/\r\n')
  })

  it('leaves the bytes it does not touch exactly as they were', async () => {
    const dir = tempDir()
    const before = Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x0a, 0xff, 0xfe, 0x0a])
    fs.writeFileSync(path.join(dir, '.gitignore'), before)
    ignoreRegister(dir)
    const after = fs.readFileSync(path.join(dir, '.gitignore'))
    expect(after.subarray(0, before.length).equals(before)).toBe(true)
    expect(after.subarray(before.length).toString()).toBe('.register/\n')
  })

  it('does nothing when an equivalent line is already there', async () => {
    for (const line of ['.register', '.register/', '/.register', '/.register/', '  /.register/ \t']) {
      const dir = tempDir()
      const text = `a\r\n${line}\r\nb`
      fs.writeFileSync(path.join(dir, '.gitignore'), text)
      expect(ignoreRegister(dir)).toBe('present')
      expect(read(dir, '.gitignore')).toBe(text)
    }
  })

  it('does not treat a comment, a negation or a glob as the line', async () => {
    for (const line of ['# .register/', '!.register/', '.reg*', '.register/ # local']) {
      const dir = tempDir()
      fs.writeFileSync(path.join(dir, '.gitignore'), `${line}\n`)
      expect(ignoreRegister(dir)).toBe('added')
      expect(read(dir, '.gitignore')).toBe(`${line}\n.register/\n`)
    }
  })

  it('refuses a .gitignore that is a link, and changes nothing', async () => {
    const dir = tempDir()
    fs.writeFileSync(path.join(dir, 'real'), 'x\n')
    fs.symlinkSync(path.join(dir, 'real'), path.join(dir, '.gitignore'))
    expect(() => ignoreRegister(dir)).toThrow(/link/)
    expect(read(dir, 'real')).toBe('x\n')
  })

  it('refuses a .gitignore that is a folder', async () => {
    const dir = tempDir()
    fs.mkdirSync(path.join(dir, '.gitignore'))
    expect(() => ignoreRegister(dir)).toThrow(/\.gitignore/)
  })

  it('leaves no temporary file behind', async () => {
    const dir = tempDir()
    ignoreRegister(dir)
    expect(fs.readdirSync(dir)).toEqual(['.gitignore'])
  })
})

describe('importMemory', () => {
  it('moves every file under .register/artifacts/imported-memory, keeping the folders, and removes .memory', async () => {
    const { project } = makeProject()
    put(project, { '.memory/a.md': 'A', '.memory/sub/b.md': 'B', '.memory/sub/deep/c.txt': 'C' })
    const r = await importMemory(project, TODAY)
    expect(r).toMatchObject({ moved: 3, renamed: 0, skipped: [], removed: true })
    expect(read(DEST(project), 'a.md')).toBe('A')
    expect(read(DEST(project), 'sub', 'b.md')).toBe('B')
    expect(read(DEST(project), 'sub', 'deep', 'c.txt')).toBe('C')
    expect(fs.existsSync(path.join(project, '.memory'))).toBe(false)
  })

  it('keeps both files when the destination exists, adding (2), (3) before the extension', async () => {
    const { project } = makeProject()
    put(project, { '.register/artifacts/imported-memory/a.md': 'old', '.register/artifacts/imported-memory/a (2).md': 'older', '.memory/a.md': 'new', '.memory/n': 'x' })
    put(project, { '.register/artifacts/imported-memory/n': 'y' })
    const r = await importMemory(project, TODAY)
    expect(r.renamed).toBe(2)
    expect(read(DEST(project), 'a.md')).toBe('old')
    expect(read(DEST(project), 'a (2).md')).toBe('older')
    expect(read(DEST(project), 'a (3).md')).toBe('new')
    expect(read(DEST(project), 'n')).toBe('y')
    expect(read(DEST(project), 'n (2)')).toBe('x')
  })

  it('merges into a destination folder from an earlier import', async () => {
    const { project } = makeProject()
    put(project, { '.register/artifacts/imported-memory/sub/old.md': 'old', '.memory/sub/new.md': 'new' })
    await importMemory(project, TODAY)
    expect(read(DEST(project), 'sub', 'old.md')).toBe('old')
    expect(read(DEST(project), 'sub', 'new.md')).toBe('new')
  })

  it('does not merge a folder into a file of the same name', async () => {
    const { project } = makeProject()
    put(project, { '.register/artifacts/imported-memory/sub': 'a file', '.memory/sub/new.md': 'new' })
    await importMemory(project, TODAY)
    expect(read(DEST(project), 'sub')).toBe('a file')
    expect(read(DEST(project), 'sub (2)', 'new.md')).toBe('new')
  })

  it('skips and reports links, leaves .memory in place, and does not touch what they point at', async () => {
    const { project } = makeProject()
    const outside = tempDir()
    put(outside, { 'secret.md': 'secret' })
    put(project, { '.memory/a.md': 'A' })
    fs.symlinkSync(path.join(outside, 'secret.md'), path.join(project, '.memory', 'file-link.md'))
    fs.symlinkSync(outside, path.join(project, '.memory', 'dir-link'))
    const r = await importMemory(project, TODAY)
    expect(r.moved).toBe(1)
    expect(r.skipped.sort()).toEqual(['dir-link', 'file-link.md'])
    expect(r.removed).toBe(false)
    expect(fs.readdirSync(path.join(project, '.memory')).sort()).toEqual(['dir-link', 'file-link.md'])
    expect(fs.readdirSync(DEST(project))).toEqual(['a.md'])
    expect(read(outside, 'secret.md')).toBe('secret')
  })

  it('skips things that are not regular files', async () => {
    const { project } = makeProject()
    put(project, { '.memory/a.md': 'A' })
    const sock = path.join(project, '.memory', 'fifo')
    try {
      execFileSync('mkfifo', [sock])
    } catch {
      return
    }
    const r = await importMemory(project, TODAY)
    expect(r.skipped).toEqual(['fifo'])
    expect(r.removed).toBe(false)
  })

  it('refuses a .memory that is itself a link, and moves nothing', async () => {
    const { project } = makeProject()
    const outside = tempDir()
    put(outside, { 'x.md': 'x' })
    fs.symlinkSync(outside, path.join(project, '.memory'))
    await expect(importMemory(project, TODAY)).rejects.toThrow(/\.memory/)
    expect(read(outside, 'x.md')).toBe('x')
    expect(fs.existsSync(DEST(project))).toBe(false)
  })

  it('refuses when the destination folder is a link out of the register', async () => {
    const { project } = makeProject()
    const outside = tempDir()
    put(project, { '.memory/a.md': 'A' })
    fs.symlinkSync(outside, DEST(project))
    await expect(importMemory(project, TODAY)).rejects.toThrow()
    expect(fs.readdirSync(outside)).toEqual([])
    expect(read(project, '.memory', 'a.md')).toBe('A')
  })

  it('writes an index line for each moved file, so health reports nothing', async () => {
    const { project, root } = makeProject()
    put(project, { '.memory/session-1.md': 'one', '.memory/notes/2026.md': 'two', '.memory/data.json': '{}', '.memory/README': 'r' })
    await importMemory(project, TODAY)
    const index = read(root, 'artifacts', 'index')
    expect(index).toContain(`- imported-memory | session-1.md | md | ${TODAY} | artifacts/imported-memory/session-1.md`)
    expect(index).toContain(`- imported-memory | 2026.md | md | ${TODAY} | artifacts/imported-memory/notes/2026.md`)
    expect(index).toContain(`- imported-memory | data.json | json | ${TODAY} | artifacts/imported-memory/data.json`)
    expect(index).toContain(`- imported-memory | README | file | ${TODAY} | artifacts/imported-memory/README`)
    const reg = await loadRegister(disk(root))
    expect(reg.artifacts.map((a) => a.path).sort()).toEqual([
      'artifacts/imported-memory/README', 'artifacts/imported-memory/data.json',
      'artifacts/imported-memory/notes/2026.md', 'artifacts/imported-memory/session-1.md',
    ])
    expect(await checkHealth(reg, { now: new Date() })).toEqual([])
  })

  it('indexes a renamed file under its new name and path', async () => {
    const { project, root } = makeProject()
    put(project, { '.register/artifacts/imported-memory/a.md': 'old', '.memory/a.md': 'new' })
    await importMemory(project, TODAY)
    expect(read(root, 'artifacts', 'index')).toContain('| a (2).md | md |')
    expect((await checkHealth(await loadRegister(disk(root)), { now: new Date() })).map((w) => w.kind)).toEqual(['not-indexed'])
  })

  it('adds to the index lines of an earlier import and leaves the others alone', async () => {
    const { project, root } = makeProject({ 'artifacts/index': '# id | title | status | last updated | path\n- T-1 | x | report | 2026-10-01 | artifacts/T-1/x.md\n' })
    put(project, { '.memory/a.md': 'A' })
    await importMemory(project, TODAY)
    put(project, { '.memory/b.md': 'B' })
    await importMemory(project, TODAY)
    const lines = read(root, 'artifacts', 'index').split('\n').filter((l) => l.startsWith('- '))
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe('- T-1 | x | report | 2026-10-01 | artifacts/T-1/x.md')
  })

  it('does not index hidden files, which the artifacts list does not show, but still moves them', async () => {
    const { project, root } = makeProject()
    put(project, { '.memory/.DS_Store': 'x', '.memory/a.md': 'A' })
    const r = await importMemory(project, TODAY)
    expect(r).toMatchObject({ moved: 2, removed: true })
    expect(fs.existsSync(path.join(DEST(project), '.DS_Store'))).toBe(true)
    expect(read(root, 'artifacts', 'index').split('\n').filter((l) => l.startsWith('- '))).toHaveLength(1)
    expect(await checkHealth(await loadRegister(disk(root)), { now: new Date() })).toEqual([])
  })

  it('creates the register when it is missing', async () => {
    const dir = tempDir()
    put(dir, { '.memory/a.md': 'A' })
    await importMemory(dir, TODAY)
    expect(read(dir, '.register', 'artifacts', 'imported-memory', 'a.md')).toBe('A')
  })

  it('removes empty folders left behind, and an empty .memory', async () => {
    const { project } = makeProject()
    fs.mkdirSync(path.join(project, '.memory', 'empty', 'deeper'), { recursive: true })
    const r = await importMemory(project, TODAY)
    expect(r).toMatchObject({ moved: 0, removed: true })
    expect(fs.existsSync(path.join(project, '.memory'))).toBe(false)
  })

  it('throws when there is no .memory', async () => {
    await expect(importMemory(makeProject().project, TODAY)).rejects.toThrow(/\.memory/)
  })
})

describe('moveFile', () => {
  it('copies and then deletes when rename fails across devices', async () => {
    const dir = tempDir()
    put(dir, { 'from.md': 'data' })
    const rename = () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }) }
    moveFile(path.join(dir, 'from.md'), path.join(dir, 'to.md'), rename)
    expect(read(dir, 'to.md')).toBe('data')
    expect(fs.existsSync(path.join(dir, 'from.md'))).toBe(false)
  })

  it('does not fall back for any other error', async () => {
    const dir = tempDir()
    put(dir, { 'from.md': 'data' })
    const rename = () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) }
    expect(() => moveFile(path.join(dir, 'from.md'), path.join(dir, 'to.md'), rename)).toThrow('denied')
    expect(fs.existsSync(path.join(dir, 'to.md'))).toBe(false)
  })
})
