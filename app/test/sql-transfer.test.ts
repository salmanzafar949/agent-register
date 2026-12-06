import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { seedDemo } from '../scripts/seed-demo'
import { checkHealth } from '../src/core/health'
import { readHistory } from '../src/core/history'
import { type Register, loadRegister } from '../src/core/register'
import { openDb } from '../src/sql/open'
import { SqlFiles } from '../src/sql/sql-files'
import { allFiles, exportToFolder, importFolder } from '../src/sql/transfer'
import { disk, tempDir } from './helpers'

vi.setConfig({ testTimeout: 60_000 })

const APP = path.join(import.meta.dirname, '..')
const walk = (root: string, dir = ''): string[] =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(root, path.join(dir, e.name)) : [path.join(dir, e.name)])).sort()
const bytesOf = (root: string): Record<string, string> => Object.fromEntries(walk(root).map((p) => [p, fs.readFileSync(path.join(root, p)).toString('base64')]))
// A register without its files object, and with times to the millisecond (a disk keeps fractions of one; the database does not).
let unit = 1
const whole = <T extends { mtimeMs?: number }>(entries: T[]): T[] => entries.map((e) => ({ ...e, mtimeMs: unit === 0 ? 0 : Math.floor(e.mtimeMs ?? 0) }))
const bare = (reg: Register, ms = 1) => {
  unit = ms
  return { ...reg, files: undefined, tasks: whole(reg.tasks), memory: whole(reg.memory), mistakes: whole(reg.mistakes), sprints: whole(reg.sprints) }
}

// The demo register is built once: it takes a few seconds and every test only reads it.
let built: Promise<{ base: string; root: string; now: Date }> | undefined
const demo = () => (built ??= (async () => {
  const base = tempDir()
  const now = new Date()
  return { base, root: await seedDemo(path.join(base, 'demo'), now), now }
})())
afterAll(async () => { if (built) fs.rmSync((await built).base, { recursive: true, force: true }) })

describe('importing a folder that a sync client has been working in', () => {
  it('leaves out the link file, the conflicts folder and the notes file', async () => {
    const root = path.join(tempDir(), '.register')
    for (const [rel, text] of Object.entries({
      'tasks/index': '# id | title | status | last updated | path\n', '.link.json': '{}', '.conflicts/tasks/x.md.1': 'x', 'SYNC-NOTES.md': 'notes', 'artifacts/.hidden': 'h', 'artifacts/T-1/a.txt': 'a',
    })) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      fs.writeFileSync(path.join(root, rel), text)
    }
    const db = await openDb(':memory:')
    try {
      expect(await importFolder(db, 'p', root)).toBe(2)
      expect(await allFiles(new SqlFiles(db, 'p'))).toEqual(['artifacts/T-1/a.txt', 'tasks/index'])
    } finally {
      await db.close()
    }
  })
})

describe('copying a register into a database and out again', () => {
  it('gives back the same files, with the same bytes and times (to the millisecond), and the same register to core', async () => {
    const { root, now } = await demo()
    const db = await openDb(':memory:')
    try {
      const n = await importFolder(db, 'demo', root)
      expect(n).toBe(walk(root).length)
      expect(n).toBeGreaterThan(100)
      const sql = new SqlFiles(db, 'demo')
      expect(await allFiles(sql)).toEqual(walk(root).map((p) => p.split(path.sep).join('/')))
      expect(await allFiles(sql)).toContain(await allFiles(sql).then((all) => all.find((p) => p.startsWith('history/'))!))

      // Core gives the same answers over the rows as over the folder.
      const fromDisk = await loadRegister(disk(root))
      const fromSql = await loadRegister(sql)
      expect(bare(fromSql)).toEqual(bare(fromDisk))
      expect(fromSql.tasks.length).toBeGreaterThan(20)
      expect(fromSql.sprints.length).toBe(2)
      expect(fromSql.memory.length).toBeGreaterThan(10)
      expect(fromSql.mistakes.length).toBeGreaterThanOrEqual(3)
      expect(await checkHealth(fromSql, { now })).toEqual(await checkHealth(fromDisk, { now }))
      expect((await checkHealth(fromSql, { now })).length).toBeGreaterThan(0)
      for (const t of fromDisk.tasks.slice(0, 40)) expect(await readHistory(sql, t.id)).toEqual(await readHistory(disk(root), t.id))
      expect((await allFiles(sql)).filter((p) => p.startsWith('history/')).length).toBeGreaterThan(5)

      // And out again.
      const out = path.join(tempDir(), '.register')
      expect(await exportToFolder(db, 'demo', out)).toBe(n)
      expect(bytesOf(out)).toEqual(bytesOf(root))
      for (const p of walk(root).slice(0, 30)) expect(Math.abs(fs.statSync(path.join(out, p)).mtimeMs - fs.statSync(path.join(root, p)).mtimeMs)).toBeLessThanOrEqual(1)
      // The times were checked above to within a millisecond; a file's time goes through a float on its way out.
      expect(bare(await loadRegister(disk(out)), 0)).toEqual(bare(fromDisk, 0))
    } finally {
      await db.close()
    }
  })

  it('refuses to import into a project that has files, or a folder that is not there, and to export into a folder with files', async () => {
    const { root } = await demo()
    const db = await openDb(':memory:')
    try {
      await importFolder(db, 'demo', root)
      await expect(importFolder(db, 'demo', root)).rejects.toThrow(/already has files/)
      await expect(importFolder(db, 'other', path.join(tempDir(), 'nope'))).rejects.toThrow(/not a folder/)
      await expect(exportToFolder(db, 'demo', root)).rejects.toThrow(/not empty/)
      await expect(exportToFolder(db, 'missing', path.join(tempDir(), 'x'))).rejects.toThrow(/not in the database/)
    } finally {
      await db.close()
    }
  })

  it('runs as the two npm scripts do, on a file database', async () => {
    const { root } = await demo()
    const dir = tempDir()
    const dbFile = path.join(dir, 'copy.db')
    const out = path.join(dir, 'exported')
    const tsx = (script: string, ...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', path.join(APP, 'scripts', script), ...args], { cwd: APP, encoding: 'utf8' })
    const imp = tsx('sql-import.ts', root, dbFile, 'demo')
    expect(imp.status, imp.stderr).toBe(0)
    expect(imp.stdout).toMatch(/imported \d+ files/)
    expect(imp.stderr).toBe('')
    const again = tsx('sql-import.ts', root, dbFile, 'demo')
    expect(again.status).toBe(1)
    expect(again.stderr).toMatch(/already has files/)
    const exp = tsx('sql-export.ts', dbFile, 'demo', out)
    expect(exp.status, exp.stderr).toBe(0)
    expect(bytesOf(out)).toEqual(bytesOf(root))
    expect(tsx('sql-export.ts').status).toBe(2)
    expect(tsx('sql-import.ts', root).status).toBe(2)
  })
})
