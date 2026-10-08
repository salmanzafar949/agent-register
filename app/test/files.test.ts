import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DiskFiles, diskFiles } from '../src/core/disk-files'
import {
  ConflictError, FileNotFoundError, PathEscapeError, type RegisterFiles, UnsupportedError, normalizePath, readTextIfExists, statQuiet,
} from '../src/core/files'
import { hashOf } from '../src/core/parse'
import { MemoryFiles } from './memory-files'
import { POSTGRES_URL, sqlFx, tempDir } from './helpers'

// What every RegisterFiles must do. The disk and the in-memory one are held to the same list.
const makers: [string, (files: Record<string, string>) => RegisterFiles][] = [
  ['DiskFiles', (files) => {
    const root = path.join(tempDir(), '.register')
    fs.mkdirSync(root)
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      fs.writeFileSync(path.join(root, rel), text)
    }
    return new DiskFiles(root)
  }],
  ['MemoryFiles', (files) => new MemoryFiles(files)],
  ['SqlFiles on SQLite :memory:', (files) => sqlFx('sqlite', files).files],
  ['SqlFiles on a SQLite file', (files) => sqlFx('sqlite-file', files).files],
  ...(POSTGRES_URL ? [['SqlFiles on PostgreSQL', (files: Record<string, string>) => sqlFx('postgres', files).files] as [string, (f: Record<string, string>) => RegisterFiles]] : []),
]

describe.each(makers)('%s', (_name, make) => {
  it('reads text and bytes, and says FileNotFoundError for a path that is not there', async () => {
    const files = make({ 'tasks/a.md': 'héllo\n' })
    expect(await files.readText('tasks/a.md')).toBe('héllo\n')
    expect(Buffer.from(await files.readBytes('tasks/a.md')).toString('utf8')).toBe('héllo\n')
    await expect(files.readText('tasks/none.md')).rejects.toBeInstanceOf(FileNotFoundError)
    await expect(files.readBytes('nothing/here')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readTextIfExists(files, 'tasks/none.md')).toBeUndefined()
    expect(await readTextIfExists(files, 'tasks/a.md')).toBe('héllo\n')
  })

  it('lists the entries of a folder with their kind, size and time, and the root with ""', async () => {
    const files = make({ 'tasks/a.md': 'abc', 'tasks/.hidden': 'x', 'tasks/sub/deep.txt': 'yy', 'index': 'z' })
    const tasks = await files.list('tasks')
    expect(tasks.map((e) => [e.name, e.isDir])).toEqual([['.hidden', false], ['a.md', false], ['sub', true]])
    expect(tasks.find((e) => e.name === 'a.md')).toMatchObject({ size: 3 })
    expect(tasks.find((e) => e.name === 'a.md')!.mtimeMs).toBeGreaterThan(0)
    expect((await files.list('')).map((e) => e.name)).toEqual(['index', 'tasks'])
    expect((await files.list('./tasks/sub/')).map((e) => e.name)).toEqual(['deep.txt'])
    await expect(files.list('nope')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('stats a file, a folder and the root, and says undefined for what is missing', async () => {
    const files = make({ 'tasks/a.md': 'abc' })
    expect(await files.stat('tasks/a.md')).toMatchObject({ isDir: false, size: 3 })
    expect(await files.stat('tasks')).toMatchObject({ isDir: true })
    expect(await files.stat('')).toMatchObject({ isDir: true })
    expect(await files.stat('tasks/b.md')).toBeUndefined()
    expect(await files.exists('tasks/a.md')).toBe(true)
    expect(await files.exists('tasks')).toBe(true)
    expect(await files.exists('tasks/b.md')).toBe(false)
  })

  it('writes a whole file, making the folders on the way, and replaces it', async () => {
    const files = make({})
    await files.write('a/b/c.md', 'one')
    expect(await files.readText('a/b/c.md')).toBe('one')
    await files.write('a/b/c.md', 'two')
    expect(await files.readText('a/b/c.md')).toBe('two')
    await files.write('bin', new Uint8Array([0, 255, 1]))
    expect([...(await files.readBytes('bin'))]).toEqual([0, 255, 1])
  })

  it('writes only if the content still has the hash the caller read', async () => {
    const files = make({ 'f.md': 'old' })
    await files.write('f.md', 'new', { ifHash: hashOf('old') })
    expect(await files.readText('f.md')).toBe('new')
    await expect(files.write('f.md', 'again', { ifHash: hashOf('old') })).rejects.toBeInstanceOf(ConflictError)
    expect(await files.readText('f.md')).toBe('new')
    await expect(files.write('missing.md', 'x', { ifHash: hashOf('') })).rejects.toBeInstanceOf(ConflictError)
    expect(await files.exists('missing.md')).toBe(false)
  })

  it('appends text in one operation, making the file and its folder', async () => {
    const files = make({})
    await files.append('history/T-1.ndjson', '{"a":1}\n')
    await files.append('history/T-1.ndjson', '{"a":2}\n')
    expect(await files.readText('history/T-1.ndjson')).toBe('{"a":1}\n{"a":2}\n')
  })

  it('refuses a path that goes above the root, and reports it missing to exists', async () => {
    const files = make({ 'a.md': 'x' })
    for (const bad of ['../x', 'tasks/../../x', '/etc/passwd', 'a\0b']) {
      await expect(files.readText(bad)).rejects.toBeInstanceOf(PathEscapeError)
      await expect(files.write(bad, 'x')).rejects.toBeInstanceOf(PathEscapeError)
      await expect(files.stat(bad)).rejects.toBeInstanceOf(PathEscapeError)
      expect(await files.exists(bad)).toBe(false)
      expect(await statQuiet(files, bad)).toBeUndefined()
    }
    expect(await files.readText('tasks/../a.md')).toBe('x')
  })

  it('removes a file, or a folder and what is in it, and says FileNotFoundError for what is not there', async () => {
    const files = make({ 'a/b/c.md': '1', 'a/b/d.md': '2', 'a/e.md': '3', 'keep.md': '4' })
    await files.remove('a/b/c.md')
    expect(await files.exists('a/b/c.md')).toBe(false)
    expect(await files.exists('a/b/d.md')).toBe(true)
    await files.remove('a/b')
    expect(await files.exists('a/b')).toBe(false)
    expect((await files.list('a')).map((e) => e.name)).toEqual(['e.md'])
    await expect(files.remove('a/b')).rejects.toBeInstanceOf(FileNotFoundError)
    await expect(files.remove('')).rejects.toThrow()
    await expect(files.remove('../x')).rejects.toBeInstanceOf(PathEscapeError)
    await files.write('a/b/c.md', 'back')
    expect(await files.readText('a/b/c.md')).toBe('back')
  })

  it('removes only if the content still has the hash the caller read', async () => {
    const files = make({ 'f.md': 'old' })
    await expect(files.remove('f.md', { ifHash: hashOf('other') })).rejects.toBeInstanceOf(ConflictError)
    expect(await files.exists('f.md')).toBe(true)
    await files.remove('f.md', { ifHash: hashOf('old') })
    expect(await files.exists('f.md')).toBe(false)
  })

  it('accepts a writer identity on write, append and remove', async () => {
    const files = make({})
    await files.write('a.md', 'x', { by: 'claude/sz' })
    await files.append('a.md', 'y', { by: 'claude/sz' })
    await files.remove('a.md', { by: 'claude/sz' })
    expect(await files.exists('a.md')).toBe(false)
  })

  it('runs units of work one after another, even when one fails, and lets a unit start another inside itself', async () => {
    const files = make({})
    const order: string[] = []
    const job = (name: string, ms: number, fail = false) => files.exclusive(async () => {
      order.push(`${name} start`)
      await new Promise((r) => setTimeout(r, ms))
      order.push(`${name} end`)
      if (fail) throw new Error(name)
    })
    const results = await Promise.allSettled([job('a', 20, true), job('b', 1), job('c', 1)])
    expect(order).toEqual(['a start', 'a end', 'b start', 'b end', 'c start', 'c end'])
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled', 'fulfilled'])
    const nested = await files.exclusive(async () => {
      await files.write('n.md', 'one')
      return files.exclusive(async () => {
        await files.append('n.md', 'two')
        return files.readText('n.md')
      })
    })
    expect(nested).toBe('onetwo')
  })

  it('keeps the steps of one unit together when another unit starts at the same moment', async () => {
    const files = make({ 'n.md': '0' })
    const seen: string[] = []
    const unit = files.exclusive(async () => {
      seen.push(await files.readText('n.md'))
      await new Promise((r) => setTimeout(r, 10))
      seen.push(await files.readText('n.md'))
      await files.write('n.md', 'unit')
    })
    await Promise.all([unit, files.exclusive(async () => { await files.write('n.md', 'other') })])
    expect(seen).toEqual(['0', '0'])
    expect(await files.readText('n.md')).toBe('other')
  })

  it('says plainly whether it has revisions, and refuses revision calls when it has none', async () => {
    const files = make({ 'a.md': 'x' })
    if (files.revisions) {
      expect(await files.currentRev()).toBeGreaterThanOrEqual(1)
    } else {
      await expect(files.currentRev()).rejects.toBeInstanceOf(UnsupportedError)
      await expect(files.changedSince(0)).rejects.toBeInstanceOf(UnsupportedError)
      await expect(files.write('a.md', 'y', { ifRev: 1 })).rejects.toBeInstanceOf(UnsupportedError)
      expect((await files.stat('a.md'))!.rev).toBeUndefined()
    }
  })
})

// Revisions: only for the implementations that number changes.
describe.each(makers)('%s revisions', (_name, make) => {
  const has = (files: RegisterFiles): boolean => files.revisions

  it('goes up by one for every file a write, append or remove changes, and stamps the file', async () => {
    const files = make({})
    if (!has(files)) return
    const start = await files.currentRev()
    expect((await files.write('a.md', 'one')).rev).toBe(start + 1)
    expect((await files.append('a.md', 'two')).rev).toBe(start + 2)
    expect((await files.write('b/c.md', 'x')).rev).toBe(start + 3)
    expect(await files.currentRev()).toBe(start + 3)
    expect((await files.stat('a.md'))!.rev).toBe(start + 2)
    expect((await files.stat('b/c.md'))!.rev).toBe(start + 3)
    expect((await files.list('')).find((e) => e.name === 'a.md')!.rev).toBe(start + 2)
    expect((await files.stat('b'))!.rev).toBeUndefined()
    expect((await files.remove('a.md')).rev).toBe(start + 4)
    expect(await files.currentRev()).toBe(start + 4)
    await expect(files.write('a.md', 'x', { ifHash: 'nope' })).rejects.toBeInstanceOf(ConflictError)
    expect(await files.currentRev()).toBe(start + 4)
  })

  it('lists exactly the files changed after a revision, once each, oldest first, with removals', async () => {
    const files = make({})
    if (!has(files)) return
    const r0 = await files.currentRev()
    await files.write('a.md', '1', { by: 'ann' })
    await files.write('b.md', '2')
    await files.write('a.md', '3', { by: 'bob' })
    const r3 = await files.currentRev()
    await files.write('c/d.md', '4')
    await files.remove('b.md', { by: 'cy' })
    expect(await files.changedSince(r0)).toEqual([
      { path: 'a.md', rev: r0 + 3, deleted: false, by: 'bob' },
      { path: 'c/d.md', rev: r0 + 4, deleted: false },
      { path: 'b.md', rev: r0 + 5, deleted: true, by: 'cy' },
    ])
    expect((await files.changedSince(r3)).map((c) => c.path)).toEqual(['c/d.md', 'b.md'])
    expect(await files.changedSince(await files.currentRev())).toEqual([])
    await files.write('b.md', 'again')
    expect((await files.changedSince(r3)).map((c) => [c.path, c.deleted])).toEqual([['c/d.md', false], ['b.md', false]])
  })

  it('writes only if the file is still at the revision the caller read, or absent for revision 0', async () => {
    const files = make({})
    if (!has(files)) return
    await files.write('f.md', 'one', { ifRev: 0 })
    await expect(files.write('f.md', 'again', { ifRev: 0 })).rejects.toBeInstanceOf(ConflictError)
    const rev = (await files.stat('f.md'))!.rev!
    await files.write('f.md', 'two', { ifRev: rev })
    await expect(files.write('f.md', 'three', { ifRev: rev })).rejects.toBeInstanceOf(ConflictError)
    await expect(files.write('f.md', 'x', { ifRev: rev + 1000 })).rejects.toBeInstanceOf(ConflictError)
    expect(await files.readText('f.md')).toBe('two')
    await expect(files.write('missing.md', 'x', { ifRev: 5 })).rejects.toBeInstanceOf(ConflictError)
    const now = (await files.stat('f.md'))!.rev!
    await expect(files.write('f.md', 'x', { ifRev: now, ifHash: hashOf('wrong') })).rejects.toBeInstanceOf(ConflictError)
    await files.write('f.md', 'four', { ifRev: now, ifHash: hashOf('two') })
    await expect(files.remove('f.md', { ifRev: now })).rejects.toBeInstanceOf(ConflictError)
    await files.remove('f.md', { ifRev: (await files.stat('f.md'))!.rev! })
    await files.write('f.md', 'back', { ifRev: 0 })
  })
})

describe('normalizePath', () => {
  it('drops empty and . parts and resolves .. inside the root', () => {
    expect(normalizePath('')).toBe('')
    expect(normalizePath('./a//b/')).toBe('a/b')
    expect(normalizePath('a/b/../c')).toBe('a/c')
    expect(() => normalizePath('..')).toThrow(PathEscapeError)
    expect(() => normalizePath('/a')).toThrow(PathEscapeError)
  })
})

describe('MemoryFiles', () => {
  it('keeps modified times that a test can set, and can say the register is not there', async () => {
    const files = new MemoryFiles({ 'tasks/a.md': 'x' }, { now: () => 1000 })
    expect((await files.stat('tasks/a.md'))!.mtimeMs).toBe(1000)
    files.touch('tasks/a.md', 5)
    expect((await files.list('tasks'))[0].mtimeMs).toBe(5)
    await files.write('tasks/a.md', 'y')
    expect((await files.stat('tasks/a.md'))!.mtimeMs).toBe(1000)
    await files.remove('tasks/a.md')
    expect(files.paths()).toEqual([])
    const none = new MemoryFiles({}, { rootExists: false })
    expect(await none.stat('')).toBeUndefined()
    await expect(none.list('')).rejects.toBeInstanceOf(FileNotFoundError)
  })
})

describe('DiskFiles', () => {
  const make = (): { root: string; files: DiskFiles; outside: string } => {
    const base = tempDir()
    const root = path.join(base, '.register')
    const outside = path.join(base, 'outside')
    fs.mkdirSync(root)
    fs.mkdirSync(outside)
    return { root, files: new DiskFiles(root), outside }
  }

  it('writes by a temp file and a rename, leaving no temp file behind, and keeps the old file if the new one cannot be written', async () => {
    const { root, files } = make()
    await files.write('a.md', 'one')
    await files.write('a.md', 'two')
    expect(fs.readdirSync(root)).toEqual(['a.md'])
    fs.mkdirSync(path.join(root, 'dir'))
    await expect(files.write('dir', 'x')).rejects.toThrow()
    expect(fs.readdirSync(root).sort()).toEqual(['a.md', 'dir'])
  })

  it('refuses a link that leaves the register, for reading, writing, appending and a new file below it', async () => {
    const { root, files, outside } = make()
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret')
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'leak.md'))
    fs.symlinkSync(outside, path.join(root, 'linked'))
    await expect(files.readText('leak.md')).rejects.toBeInstanceOf(PathEscapeError)
    await expect(files.write('leak.md', 'x')).rejects.toBeInstanceOf(PathEscapeError)
    await expect(files.append('leak.md', 'x')).rejects.toBeInstanceOf(PathEscapeError)
    await expect(files.write('linked/new.md', 'x')).rejects.toBeInstanceOf(PathEscapeError)
    await expect(files.list('linked')).rejects.toBeInstanceOf(PathEscapeError)
    expect(await files.exists('leak.md')).toBe(false)
    expect(fs.readdirSync(outside)).toEqual(['secret.txt'])
    expect(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8')).toBe('secret')
  })

  it('leaves out of a listing a broken link, a link out and a link to a folder, and follows a link to a file inside', async () => {
    const { root, files, outside } = make()
    fs.mkdirSync(path.join(root, 'd'))
    fs.writeFileSync(path.join(root, 'd', 'real.md'), 'real')
    fs.symlinkSync(path.join(root, 'd', 'real.md'), path.join(root, 'd', 'inside.md'))
    fs.symlinkSync(path.join(root, 'nothing'), path.join(root, 'd', 'broken.md'))
    fs.symlinkSync(outside, path.join(root, 'd', 'out'))
    fs.symlinkSync(root, path.join(root, 'd', 'up'))
    expect((await files.list('d')).map((e) => [e.name, e.isDir, e.size])).toEqual([['inside.md', false, 4], ['real.md', false, 4]])
    await expect(files.readText('d/broken.md')).rejects.toBeInstanceOf(PathEscapeError)
  })

  it('reports the modified time the disk has', async () => {
    const { root, files } = make()
    fs.writeFileSync(path.join(root, 'a.md'), 'x')
    const t = new Date('2026-01-02T03:04:05Z')
    fs.utimesSync(path.join(root, 'a.md'), t, t)
    expect((await files.stat('a.md'))!.mtimeMs).toBe(t.getTime())
    expect((await files.list(''))[0].mtimeMs).toBe(t.getTime())
  })

  it('hands out one instance per folder', () => {
    const { root } = make()
    expect(diskFiles(root)).toBe(diskFiles(`${root}/`))
    expect(diskFiles(root)).not.toBe(new DiskFiles(root))
  })
})
