import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConflictError, FileNotFoundError, PathEscapeError } from '../src/core/files'
import { hashOf } from '../src/core/parse'
import { loadRegister, RegisterNotFoundError } from '../src/core/register'
import { createTask } from '../src/core/write'
import type { Db } from '../src/sql/db'
import { toNumbered } from '../src/sql/db'
import { MIGRATIONS, type Migration, migrate } from '../src/sql/migrate'
import { openDb } from '../src/sql/open'
import { createProject, getProject } from '../src/sql/projects'
import { SqlFiles } from '../src/sql/sql-files'
import { BACKENDS, HEADER, POSTGRES_URL, tempDir } from './helpers'

// What the SQL files must do beyond the shared contract in files.test.ts: transactions, two connections to one
// database, migrations. Each case runs on SQLite (a file, with two connections) and, when TEST_POSTGRES_URL is
// set, on PostgreSQL (a schema of its own, with two pools).

interface Env {
  /** A new connection to the same database, migrated. */
  open(opts?: { migrate?: boolean }): Promise<Db>
  cleanup(): Promise<void>
}

const drivers: [string, () => Promise<Env>][] = [
  ['SQLite file', async () => {
    const file = path.join(tempDir(), 'register.db')
    const opened: Db[] = []
    return {
      open: async (o) => { const db = await openDb(file, o); opened.push(db); return db },
      cleanup: async () => { for (const db of opened) await db.close() },
    }
  }],
  ...(POSTGRES_URL ? [['PostgreSQL', async (): Promise<Env> => {
    const schema = `s_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
    const admin = await openDb(POSTGRES_URL!, { migrate: false })
    await admin.run(`CREATE SCHEMA ${schema}`)
    const opened: Db[] = []
    return {
      open: async (o) => { const db = await openDb(POSTGRES_URL!, { ...o, schema }); opened.push(db); return db },
      cleanup: async () => {
        for (const db of opened) await db.close()
        await admin.run(`DROP SCHEMA ${schema} CASCADE`)
        await admin.close()
      },
    }
  }] as [string, () => Promise<Env>]] : []),
]

const SEED = Object.fromEntries(['tasks', 'artifacts', 'memory', 'mistakes'].map((d) => [`${d}/index`, HEADER]))

describe.each(drivers)('SQL on %s', (_name, makeEnv) => {
  const envs: Env[] = []
  afterEach(async () => { for (const e of envs.splice(0)) await e.cleanup() })
  const setup = async () => { const e = await makeEnv(); envs.push(e); return e }
  /** Two connections, and a SqlFiles on each for one project. */
  const pair = async (seed: Record<string, string> = {}) => {
    const env = await setup()
    const a = await env.open()
    const b = await env.open()
    await createProject(a, 'p')
    const fa = new SqlFiles(a, 'p')
    const fb = new SqlFiles(b, 'p')
    for (const [rel, t] of Object.entries(seed)) await fa.write(rel, t)
    return { env, a, b, fa, fb }
  }

  describe('migrations', () => {
    it('are recorded in order, and a second start changes nothing', async () => {
      const env = await setup()
      const db = await env.open({ migrate: false })
      expect(await migrate(db)).toEqual(MIGRATIONS.map((m) => m.id))
      expect(await migrate(db)).toEqual([])
      const again = await env.open()
      expect(await migrate(again)).toEqual([])
      const rows = await again.all<{ id: number; name: string }>('SELECT id, name FROM schema_migrations ORDER BY id')
      expect(rows.map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id))
      expect(rows[0].name).toBe(MIGRATIONS[0].name)
    })

    it('apply only the ones not yet recorded, each in its own transaction, and leave nothing from a failed one', async () => {
      const env = await setup()
      const db = await env.open()
      const n = MIGRATIONS.length
      const second: Migration = { id: n + 1, name: 'second', up: () => ['CREATE TABLE extra_one (x INTEGER)'] }
      const third: Migration = { id: n + 2, name: 'third', up: () => ['CREATE TABLE extra_two (x INTEGER)', 'THIS IS NOT SQL'] }
      await expect(migrate(db, [...MIGRATIONS, second, third])).rejects.toThrow()
      expect((await db.all('SELECT id FROM schema_migrations ORDER BY id')).map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id).concat(n + 1))
      await db.run('INSERT INTO extra_one (x) VALUES (1)')
      await expect(db.run('INSERT INTO extra_two (x) VALUES (1)')).rejects.toThrow()
    })

    it('must be numbered 1, 2, 3 with no gap', async () => {
      const env = await setup()
      const db = await env.open({ migrate: false })
      await expect(migrate(db, [{ id: 2, name: 'late', up: () => [] }])).rejects.toThrow(/number 2/)
    })

    it('are safe when two processes start together on an empty database', async () => {
      const env = await setup()
      const dbs = await Promise.all([1, 2, 3].map(() => env.open({ migrate: false })))
      const results = await Promise.all(dbs.map((d) => migrate(d)))
      // each migration is applied by exactly one of the processes (which one is a race)
      expect(results.flat().sort((a, b) => a - b)).toEqual(MIGRATIONS.map((m) => m.id))
      expect(await dbs[0].all('SELECT id FROM schema_migrations')).toHaveLength(MIGRATIONS.length)
    })
  })

  describe('conditional writes', () => {
    it('let exactly one of two writers with the same revision through, on two connections', async () => {
      const { fa, fb } = await pair({ 'f.md': 'start' })
      for (let round = 0; round < 5; round++) {
        const rev = (await fa.stat('f.md'))!.rev!
        const results = await Promise.allSettled([fa.write('f.md', `a${round}`, { ifRev: rev }), fb.write('f.md', `b${round}`, { ifRev: rev })])
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
        const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
        expect(lost.reason).toBeInstanceOf(ConflictError)
        expect((await fa.stat('f.md'))!.rev).toBe(rev + 1)
      }
    })

    it('let exactly one of many writers with the same hash through', async () => {
      const { fa, fb } = await pair({ 'f.md': 'start' })
      const writers = [fa, fb, fa, fb, fa, fb]
      const results = await Promise.allSettled(writers.map((f, i) => f.write('f.md', `w${i}`, { ifHash: hashOf('start') })))
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      expect(results.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason instanceof ConflictError)).toBe(true)
    })

    it('let exactly one creator through when the file must not exist yet (revision 0)', async () => {
      const { fa, fb } = await pair()
      const before = await fa.currentRev()
      const results = await Promise.allSettled([fa.write('new.md', 'a', { ifRev: 0 }), fb.write('new.md', 'b', { ifRev: 0 })])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      expect(await fa.currentRev()).toBe(before + 1)
    })
  })

  describe('units of work', () => {
    it('roll back every write, and the revision, when the unit throws', async () => {
      const { fa } = await pair({ 'keep.md': 'kept' })
      const rev = await fa.currentRev()
      await expect(fa.exclusive(async () => {
        await fa.write('new.md', 'x')
        await fa.append('keep.md', ' more')
        await fa.remove('keep.md')
        expect(await fa.exists('new.md')).toBe(true)
        throw new Error('boom')
      })).rejects.toThrow('boom')
      expect(await fa.exists('new.md')).toBe(false)
      expect(await fa.readText('keep.md')).toBe('kept')
      expect(await fa.currentRev()).toBe(rev)
      expect(await fa.changedSince(rev)).toEqual([])
    })

    it('commit together, as one run of revisions, when the unit returns', async () => {
      const { fa, fb } = await pair()
      const rev = await fa.currentRev()
      await fa.exclusive(async () => {
        await fa.write('a.md', '1')
        await fa.write('b.md', '2')
      })
      expect((await fb.changedSince(rev)).map((c) => [c.path, c.rev])).toEqual([['a.md', rev + 1], ['b.md', rev + 2]])
    })

    it('keep a conflict that the unit catches from undoing the unit\'s other writes', async () => {
      const { fa } = await pair({ 'f.md': 'x' })
      await fa.exclusive(async () => {
        await fa.write('a.md', '1')
        await expect(fa.write('f.md', 'y', { ifHash: 'nope' })).rejects.toBeInstanceOf(ConflictError)
        await fa.write('b.md', '2')
      })
      expect(await fa.readText('a.md')).toBe('1')
      expect(await fa.readText('b.md')).toBe('2')
      expect(await fa.readText('f.md')).toBe('x')
    })

    it('do not lose an update when units on two connections read, wait and write the same file', async () => {
      const { fa, fb } = await pair({ 'n': '0' })
      const bump = (f: SqlFiles) => f.exclusive(async () => {
        const n = Number(await f.readText('n'))
        await new Promise((r) => setTimeout(r, 2))
        await f.write('n', String(n + 1))
      })
      await Promise.all(Array.from({ length: 12 }, (_, i) => bump(i % 2 ? fa : fb)))
      expect(await fa.readText('n')).toBe('12')
    })

    it('hold back a plain write from another connection until the unit ends', async () => {
      const { fa, fb } = await pair({ 'f.md': 'start' })
      const order: string[] = []
      const unit = fa.exclusive(async () => {
        await fa.write('f.md', 'unit-1')
        await new Promise((r) => setTimeout(r, 30))
        order.push(`unit sees ${await fa.readText('f.md')}`)
      })
      await new Promise((r) => setTimeout(r, 5))
      const plain = fb.write('f.md', 'plain').then(() => order.push('plain done'))
      await Promise.all([unit, plain])
      expect(order).toEqual(['unit sees unit-1', 'plain done'])
      expect(await fa.readText('f.md')).toBe('plain')
    })

    it('can be nested: an inner unit joins the outer one, and an outer failure undoes both', async () => {
      const { fa } = await pair()
      await expect(fa.exclusive(async () => {
        await fa.write('outer', '1')
        await fa.exclusive(async () => { await fa.write('inner', '2') })
        throw new Error('late')
      })).rejects.toThrow('late')
      expect(await fa.exists('inner')).toBe(false)
      expect(await fa.exists('outer')).toBe(false)
    })
  })

  describe('revisions', () => {
    it('are counted per project, and "changed since" returns exactly what changed, in order, through another connection', async () => {
      const { a, fa, fb } = await pair()
      await createProject(a, 'q')
      const other = new SqlFiles(a, 'q')
      await other.write('x', 'x')
      const r0 = await fa.currentRev()
      expect(r0).toBe(0)
      for (let i = 1; i <= 5; i++) await fa.write(`f${i}.md`, `${i}`)
      await fa.write('f2.md', 'again')
      await fa.remove('f4.md')
      const changed = await fb.changedSince(2)
      expect(changed.map((c) => [c.path, c.rev, c.deleted])).toEqual([['f3.md', 3, false], ['f5.md', 5, false], ['f2.md', 6, false], ['f4.md', 7, true]])
      expect(await fb.currentRev()).toBe(7)
      expect(await other.currentRev()).toBe(1)
    })

    it('go up by one for each file of a removed folder', async () => {
      const { fa } = await pair({ 'd/a': '1', 'd/b': '2', 'd/e/c': '3', 'keep': '4' })
      const rev = await fa.currentRev()
      await fa.remove('d')
      expect(await fa.currentRev()).toBe(rev + 3)
      expect((await fa.changedSince(rev)).map((c) => [c.path, c.deleted])).toEqual([['d/a', true], ['d/b', true], ['d/e/c', true]])
      expect((await fa.list('')).map((e) => e.name)).toEqual(['keep'])
    })

    it('record who wrote', async () => {
      const { a, fa } = await pair()
      await fa.write('a.md', 'x', { by: 'claude/sz' })
      await fa.append('a.md', 'y', { by: 'codex/ak' })
      expect((await fa.changedSince(0))[0].by).toBe('codex/ak')
      expect((await a.get('SELECT changed_by FROM files WHERE path = ?', ['a.md']))!.changed_by).toBe('codex/ak')
    })
  })

  describe('appends', () => {
    it('lose no line when many run at once on two connections', async () => {
      const { fa, fb } = await pair()
      const rev = await fa.currentRev()
      await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 2 ? fa : fb).append('log.ndjson', `{"n":${i}}\n`)))
      const lines = (await fa.readText('log.ndjson')).trimEnd().split('\n')
      expect(lines).toHaveLength(60)
      expect(new Set(lines).size).toBe(60)
      expect(await fa.currentRev()).toBe(rev + 60)
      expect((await fa.stat('log.ndjson'))!.size).toBe(Buffer.byteLength(await fa.readText('log.ndjson')))
    })
  })

  describe('content', () => {
    it('keeps large content and bytes that are not UTF-8 exactly', async () => {
      const { fa } = await pair()
      const big = new Uint8Array(3_000_000).map((_, i) => (i * 31 + (i >> 8)) & 255)
      await fa.write('big.bin', big)
      const back = await fa.readBytes('big.bin')
      expect(back.length).toBe(big.length)
      expect(Buffer.compare(Buffer.from(back), Buffer.from(big))).toBe(0)
      expect((await fa.stat('big.bin'))!.size).toBe(3_000_000)
      const odd = new Uint8Array([0xff, 0xfe, 0x00, 0xc3, 0x28, 0x80, 0x00])
      await fa.write('odd.bin', odd)
      expect([...(await fa.readBytes('odd.bin'))]).toEqual([...odd])
      await fa.append('odd.bin', 'é')
      expect([...(await fa.readBytes('odd.bin'))]).toEqual([...odd, 0xc3, 0xa9])
    })

    it('does not re-encode text: line endings, a BOM, emoji and combining marks come back as written', async () => {
      const { fa } = await pair()
      const t = '﻿line one\r\nline two\n\u{1F600} é é\0end'
      await fa.write('t.md', t)
      expect(await fa.readText('t.md')).toBe(t)
      expect(Buffer.from(await fa.readBytes('t.md')).equals(Buffer.from(t))).toBe(true)
    })
  })

  describe('paths', () => {
    it('are stored as normalizePath returns them, and escapes are refused with nothing written', async () => {
      const { a, fa } = await pair()
      await fa.write('./a//b/../c.md', 'x')
      await fa.write('Z.md', 'z')
      await fa.write('é.md', 'e')
      await fa.write('a.md', 'a')
      expect((await a.all<{ path: string }>('SELECT path FROM files ORDER BY path')).map((r) => r.path)).toEqual(['Z.md', 'a.md', 'a/c.md', 'é.md'])
      for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'a\0b']) {
        await expect(fa.write(bad, 'x')).rejects.toBeInstanceOf(PathEscapeError)
        await expect(fa.append(bad, 'x')).rejects.toBeInstanceOf(PathEscapeError)
        await expect(fa.remove(bad)).rejects.toBeInstanceOf(PathEscapeError)
        await expect(fa.readBytes(bad)).rejects.toBeInstanceOf(PathEscapeError)
      }
      expect(await a.all('SELECT path FROM files')).toHaveLength(4)
    })

    it('list a folder by the range of its files, even with names that sort next to a slash', async () => {
      const { fa } = await pair({ 'a/x': '1', 'a-b': '2', 'a.md': '3', 'a0': '4', 'a/y/z': '5', 'A/q': '6' })
      expect((await fa.list('a')).map((e) => [e.name, e.isDir])).toEqual([['x', false], ['y', true]])
      expect((await fa.list('')).map((e) => e.name)).toEqual(['A', 'a', 'a-b', 'a.md', 'a0'])
      expect(await fa.exists('a/y')).toBe(true)
      expect(await fa.exists('a/yy')).toBe(false)
    })

    it('do not let a file sit under a file or take the name of a folder', async () => {
      const { fa } = await pair({ 'a/b': '1', 'f': '2' })
      await expect(fa.write('f/g', 'x')).rejects.toThrow(/is a file/)
      await expect(fa.write('a', 'x')).rejects.toThrow(/is a folder/)
      await expect(fa.write('', 'x')).rejects.toThrow()
      await fa.remove('f')
      await fa.write('f/g', 'now a folder')
      expect(await fa.readText('f/g')).toBe('now a folder')
    })
  })

  describe('a register that is not there', () => {
    it('reads like a missing .register folder', async () => {
      const env = await setup()
      const db = await env.open()
      const none = new SqlFiles(db, 'nope')
      expect(await none.stat('')).toBeUndefined()
      expect(await none.exists('')).toBe(false)
      await expect(none.list('')).rejects.toBeInstanceOf(FileNotFoundError)
      await expect(none.readText('a')).rejects.toBeInstanceOf(FileNotFoundError)
      await expect(none.write('a', 'x')).rejects.toBeInstanceOf(FileNotFoundError)
      await expect(loadRegister(none)).rejects.toBeInstanceOf(RegisterNotFoundError)
      await expect(none.exclusive(() => loadRegister(none))).rejects.toBeInstanceOf(RegisterNotFoundError)
      expect(await createProject(db, 'nope')).toBe(true)
      expect(await createProject(db, 'nope')).toBe(false)
      expect(await none.list('')).toEqual([])
      expect(await getProject(db, 'nope')).toMatchObject({ id: 'nope', name: 'nope', rev: 0 })
    })
  })

  describe('core over SQL', () => {
    const make = (files: SqlFiles, n: number) => createTask(files, { title: `Task ${n}`, tags: [], goal: 'g', initials: 'sz', today: '2026-10-03' })

    it('gives twenty parallel createTask calls twenty IDs and a complete index', async () => {
      const { fa } = await pair(SEED)
      const ids = await Promise.all(Array.from({ length: 20 }, (_, i) => make(fa, i)))
      expect(new Set(ids).size).toBe(20)
      const reg = await loadRegister(fa)
      expect(reg.tasks.map((t) => t.id).sort()).toEqual([...ids].sort())
      expect(reg.indexes.tasks.map((l) => l.id).sort()).toEqual([...ids].sort())
    })

    it('does the same when the calls come through two connections', async () => {
      const { fa, fb } = await pair(SEED)
      const ids = await Promise.all(Array.from({ length: 20 }, (_, i) => make(i % 2 ? fa : fb, i)))
      expect(new Set(ids).size).toBe(20)
      const reg = await loadRegister(fb)
      expect(reg.tasks).toHaveLength(20)
      expect(reg.indexes.tasks.map((l) => l.id).sort()).toEqual([...ids].sort())
    })
  })
})

describe('SQLite files', () => {
  it('are in WAL mode with foreign keys on, and a project\'s files go when the project does', async () => {
    const file = path.join(tempDir(), 'x.db')
    const db = await openDb(file)
    try {
      expect((await db.get('PRAGMA journal_mode'))!.journal_mode).toBe('wal')
      expect((await db.get('PRAGMA foreign_keys'))!.foreign_keys).toBe(1)
      await expect(db.run("INSERT INTO files (project, path, content, size, hash, rev, changed_at) VALUES ('none', 'a', x'00', 1, '', 1, 1)")).rejects.toThrow()
      await createProject(db, 'p')
      await new SqlFiles(db, 'p').write('a', 'x')
      await db.run('DELETE FROM projects WHERE id = ?', ['p'])
      expect(await db.all('SELECT * FROM files')).toEqual([])
    } finally {
      await db.close()
    }
  })

  it('open in memory without WAL', async () => {
    const db = await openDb(':memory:')
    expect((await db.get('PRAGMA journal_mode'))!.journal_mode).toBe('memory')
    await db.close()
  })
})

describe.skipIf(!POSTGRES_URL)('PostgreSQL (skipped: set TEST_POSTGRES_URL to a connection string to run the SQL suites and every core suite on it)', () => {
  it('is part of this run', () => {
    expect(BACKENDS).toContain('postgres')
    expect(drivers.map(([name]) => name)).toContain('PostgreSQL')
  })
})

describe('toNumbered', () => {
  it('turns ? into $1, $2 and leaves quoted text alone', () => {
    expect(toNumbered('SELECT * FROM t WHERE a = ? AND b = ? AND c = \'?\' AND "d?" = ?')).toBe('SELECT * FROM t WHERE a = $1 AND b = $2 AND c = \'?\' AND "d?" = $3')
  })
})

describe('loading the SQL code', () => {
  const app = path.join(import.meta.dirname, '..')
  const run = (code: string): { out: string; err: string } => {
    const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: app, encoding: 'utf8' })
    if (r.status !== 0) throw new Error(r.stderr)
    return { out: r.stdout, err: r.stderr }
  }
  const loaded = "import { createRequire } from 'node:module'; const r = createRequire(import.meta.url); const has = (n) => Object.keys(r.cache).some((k) => k.includes('/node_modules/' + n + '/')); "

  it('does not load pg for SQLite or for plain files, and prints no SQLite warning', () => {
    const { out, err } = run(`${loaded}
      const { openDb } = await import('./src/sql/open.ts'); const db = await openDb(':memory:'); await db.close();
      await import('./src/core/register.ts'); await import('./src/core/disk-files.ts');
      console.log(JSON.stringify({ pg: has('pg') }))`)
    expect(JSON.parse(out)).toEqual({ pg: false })
    expect(err).toBe('')
  })

  it('does load pg when a PostgreSQL connection is asked for (a check of the check above)', () => {
    const { out } = run(`${loaded}
      const { openPostgres } = await import('./src/sql/postgres.ts'); const db = await openPostgres('postgres://nobody@127.0.0.1:1/none'); await db.close();
      console.log(JSON.stringify({ pg: has('pg') }))`)
    expect(JSON.parse(out)).toEqual({ pg: true })
  })
})
