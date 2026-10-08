// A read of a project's register takes no write lock: a slow page does not hold up a writer, and what it reads is
// still one revision. On a SQLite file and, when TEST_POSTGRES_URL is set, on PostgreSQL.
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { readConsistent } from '../src/core/files'
import type { Db } from '../src/sql/db'
import { openDb } from '../src/sql/open'
import { createProject } from '../src/sql/projects'
import { SqlFiles } from '../src/sql/sql-files'
import { SQL_BACKENDS, freshDb, tempDir } from './helpers'

vi.setConfig({ testTimeout: 30_000 })

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const open: Db[] = []
afterAll(async () => { for (const d of open.splice(0)) await d.close().catch(() => undefined) })

async function database(backend: 'sqlite' | 'postgres'): Promise<Db> {
  if (backend === 'postgres') return freshDb('postgres')
  const db = await openDb(path.join(tempDir(), 'reads.db'))
  open.push(db)
  return db
}

describe.each(SQL_BACKENDS)('consistent reads (%s)', (backend) => {
  async function setup() {
    const db = await database(backend)
    await createProject(db, 'p')
    const files = new SqlFiles(db, 'p')
    await files.write('a', 'v0')
    await files.write('b', 'v0')
    return { db, files }
  }

  it('does not delay a write while a slow read is running', async () => {
    const { files } = await setup()
    const slow = files.consistent(async () => { await files.readText('a'); await sleep(700); return files.readText('b') })
    await sleep(100)
    const started = Date.now()
    await files.exclusive(async () => { await files.write('a', 'v1'); await files.write('b', 'v1') })
    expect(Date.now() - started).toBeLessThan(400)
    await slow
  })

  it('held up a write when the read was a unit of work (the control for the test above)', async () => {
    const { files } = await setup()
    const slow = files.exclusive(async () => { await files.readText('a'); await sleep(700); return files.readText('b') })
    await sleep(100)
    const started = Date.now()
    await files.exclusive(async () => { await files.write('a', 'v1') })
    expect(Date.now() - started).toBeGreaterThan(400)
    await slow
  })

  it('still reads one revision: a write that lands in the middle makes it start again, and it never sees half of it', async () => {
    const { files } = await setup()
    let runs = 0
    const read = files.consistent(async () => {
      runs++
      const a = await files.readText('a')
      await sleep(300)
      return [a, await files.readText('b')]
    })
    await sleep(100)
    await files.exclusive(async () => { await files.write('a', 'v1'); await files.write('b', 'v1') })
    expect(await read).toEqual(['v1', 'v1'])
    expect(runs).toBe(2)
  })

  it('does not delay a write made by another connection either (a second process)', async () => {
    const { db, files } = await setup()
    // SQLite: a second connection to the same file. PostgreSQL: a second SqlFiles, which has its own queue and its own connection.
    let writer = new SqlFiles(db, 'p')
    if (backend === 'sqlite') {
      const file = (await db.get<{ file: string }>("SELECT file FROM pragma_database_list WHERE name = 'main'"))!.file
      const other = await openDb(file)
      open.push(other)
      writer = new SqlFiles(other, 'p')
    }
    const slow = files.consistent(async () => { await files.readText('a'); await sleep(700); return files.readText('b') })
    await sleep(100)
    const started = Date.now()
    await writer.write('a', 'v2')
    expect(Date.now() - started).toBeLessThan(400)
    await slow
  })

  it('falls back to a unit of work for a register that never stops changing, and is a plain call inside a unit', async () => {
    const { files } = await setup()
    let runs = 0
    const out = await files.consistent(async () => {
      runs++
      const v = await files.readText('a')
      if (runs <= 5) await files.write('a', `w${runs}`) // a write in the middle of every attempt
      return v
    })
    expect(runs).toBe(6)
    expect(out).toBe('w5')
    await files.exclusive(async () => {
      expect(await files.consistent(async () => files.readText('a'))).toBe('w5')
    })
  })

  it('is what core uses for a read where the store offers it', async () => {
    const { files } = await setup()
    expect(await readConsistent(files, () => files.readText('a'))).toBe('v0')
  })
})
