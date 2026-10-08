// Backup and restore: everything in a server database goes into one file and comes back, from any kind of database to
// any other. SQLite always; PostgreSQL as well when TEST_POSTGRES_URL is set.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import zlib from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/server/app'
import type { Db } from '../src/sql/db'
import { NOT_BACKED_UP, TABLES, backupTo, restoreFrom } from '../src/sql/backup'
import { MIGRATIONS } from '../src/sql/migrate'
import { disablePerson, revokeToken } from '../src/sql/people'
import { runCli } from '../src/team/cli'
import { ServerWorkspace } from '../src/team/server-workspace'
import { addWebhook } from '../src/team/webhooks'
import { P, type World, world } from './cards-helpers'
import { SQL_BACKENDS, freshDb, tempDir } from './helpers'

vi.setConfig({ testTimeout: 60_000 })

const id = (n: number) => `T-20261001-sz-${n}`

/** Every row of every backed-up table, in key order, with bytes as base64, for comparing two databases. */
async function dump(db: Db): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const t of TABLES) {
    const cols = t.columns.map(([c]) => c).join(', ')
    const rows = await db.all(`SELECT ${cols} FROM ${t.name} ORDER BY ${t.key.join(', ')}`)
    out[t.name] = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v === undefined ? null : v])))
  }
  return out
}

/** A server with something in every table: files (some binary, enough to need several pages), people, tokens, events, subscriptions and webhooks with deliveries. */
async function populated(backend: 'sqlite' | 'postgres'): Promise<World> {
  const w = await world([{ id: id(1), tags: ['auth'], memory: true }, { id: id(2), tags: ['auth'] }], { backend })
  await addWebhook(w.t.db, { project: 'demo', url: 'http://127.0.0.1:9/hook', createdBy: 'test', now: Date.now(), allowPrivate: true })
  expect((await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'codex' })).status).toBe(200)
  expect((await w.api(w.t.ak, `${P}/cards/${id(2)}/subscribe`, { method: 'POST', agent: 'kimi' })).status).toBe(200)
  expect((await w.api(w.t.sz, `${P}/cards/${id(1)}/release`, { method: 'POST', agent: 'codex', json: { status: 'in review' } })).status).toBe(200)
  const binary = new Uint8Array(300_000)
  crypto.randomFillSync(binary)
  binary.set([0, 255, 254, 0], 0)
  await w.files.write('artifacts/odd.bin', binary, { by: 'test' })
  await w.files.write('artifacts/text with "quotes" and é中.txt', 'line one\nline two\r\n', { by: 'test' })
  for (let i = 0; i < 120; i++) await w.files.write(`artifacts/bulk/f${String(i).padStart(3, '0')}.txt`, `file ${i}`, { by: 'test' })
  await w.files.remove('artifacts/bulk/f007.txt', { by: 'test' })
  await disablePerson(w.t.db, w.t.outsider.person.code)
  await revokeToken(w.t.db, w.t.outsider.tokenId)
  await w.t.signIn(w.t.sz.token)
  return w
}

const tmpFile = (name = 'backup.arbak') => path.join(tempDir(), name)

describe('the list of tables in a backup', () => {
  it.each(SQL_BACKENDS)('names every table and column the schema has, on %s', async (backend) => {
    const db = await freshDb(backend)
    const columns = async (table: string): Promise<string[]> => backend === 'sqlite'
      ? (await db.all<{ name: string }>(`PRAGMA table_info(${table})`)).map((r) => r.name)
      : (await db.all<{ column_name: string }>('SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?', [table])).map((r) => r.column_name)
    const tables = backend === 'sqlite'
      ? (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map((r) => r.name)
      : (await db.all<{ table_name: string }>('SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()')).map((r) => r.table_name)
    expect(tables.filter((t) => !NOT_BACKED_UP.includes(t)).sort()).toEqual(TABLES.map((t) => t.name).sort())
    for (const t of TABLES) expect((await columns(t.name)).sort(), t.name).toEqual(t.columns.map(([c]) => c).sort())
    expect(MIGRATIONS.length).toBe(4)
  })
})

describe.each(SQL_BACKENDS.flatMap((from) => SQL_BACKENDS.map((to) => [from, to] as const)))('backup from %s, restore into %s', (from, to) => {
  it('brings back every row of every table, and the restored server works', async () => {
    const w = await populated(from)
    const before = await dump(w.t.db)
    for (const t of TABLES) expect(before[t.name]!.length, `${t.name} should have something in it`).toBeGreaterThan(0)
    expect(before.files!.length).toBeGreaterThan(120)
    expect((before.files as { deleted: number }[]).some((f) => f.deleted === 1)).toBe(true)
    expect((await w.t.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions'))!.n).toBeGreaterThan(0)

    const file = tmpFile()
    const made = await backupTo(w.t.db, file)
    expect(made.counts.files).toBe(before.files!.length)
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(fs.readdirSync(path.dirname(file))).toEqual(['backup.arbak'])

    const target = await freshDb(to)
    const done = await restoreFrom(target, file)
    expect(done.counts).toEqual(made.counts)
    expect(await dump(target)).toEqual(before)
    // sessions are not carried over
    expect((await target.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions'))!.n).toBe(0)

    // The restored database is a working server: the same tokens sign in, the lock is still held, and new events carry on the numbering.
    const ws = new ServerWorkspace(target, { now: () => w.clock.t })
    const app = createApp({ now: () => new Date(w.clock.t), workspace: ws })
    const call = (token: string, url: string, init: RequestInit = {}) => app.request(`/api/v1${url}`, { ...init, headers: { authorization: `Bearer ${token}`, 'x-agent': 'codex' } })
    expect((await call(w.t.sz.token, '/me')).status).toBe(200)
    expect((await call(w.t.outsider.token, '/me')).status).toBe(401)
    const lastEvent = Math.max(...(before.events as { id: number }[]).map((e) => e.id))
    expect((await call(w.t.ak.token, `${P}/cards/${id(2)}/take`, { method: 'POST' })).status).toBe(200)
    const newest = await target.get<{ id: number }>('SELECT MAX(id) AS id FROM events WHERE project = ?', ['demo'])
    expect(newest!.id).toBeGreaterThan(lastEvent)
    expect(await target.get('SELECT 1 AS x FROM events WHERE project = ? AND id = ?', ['demo', lastEvent + 1])).toBeTruthy()
    // the bytes of the binary file are the bytes that went in
    const odd = await new ServerWorkspace(target).sqlFiles('demo').readBytes('artifacts/odd.bin')
    expect(Buffer.from(odd).equals(Buffer.from(await w.files.readBytes('artifacts/odd.bin')))).toBe(true)
  })
})

describe.each(SQL_BACKENDS)('restoring into a database that has things in it (%s)', (backend) => {
  it('refuses, changes nothing, and replaces everything with --force', async () => {
    const source = await populated(backend)
    const other = await populated(backend)
    const file = tmpFile()
    await backupTo(source.t.db, file)
    const heldBefore = await dump(other.t.db)

    await expect(restoreFrom(other.t.db, file)).rejects.toThrow(/not empty.*--force/)
    expect(await dump(other.t.db)).toEqual(heldBefore)

    await restoreFrom(other.t.db, file, { force: true })
    expect(await dump(other.t.db)).toEqual(await dump(source.t.db))
    expect((await other.t.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions'))!.n).toBe(0)
  })

  it('never writes over a file, and leaves no half-written one behind', async () => {
    const w = await populated(backend)
    const file = tmpFile()
    fs.writeFileSync(file, 'precious')
    await expect(backupTo(w.t.db, file)).rejects.toThrow(/already exists/)
    expect(fs.readFileSync(file, 'utf8')).toBe('precious')
    expect(fs.readdirSync(path.dirname(file))).toEqual(['backup.arbak'])
  })
})

describe('backup and restore through a stream (standard output and input)', () => {
  it.each(SQL_BACKENDS)('round-trips on %s without touching a file', async (backend) => {
    const w = await populated(backend)
    const pipe = new PassThrough()
    const chunks: Buffer[] = []
    pipe.on('data', (c: Buffer) => chunks.push(c))
    const ended = new Promise<void>((resolve) => pipe.on('end', () => resolve()))
    await backupTo(w.t.db, pipe)
    pipe.end()
    await ended
    const bytes = Buffer.concat(chunks)
    expect(zlib.gunzipSync(bytes).toString().startsWith('{"format":"agent-register-backup"')).toBe(true)
    const target = await freshDb(backend)
    const input = new PassThrough()
    input.end(bytes)
    await restoreFrom(target, input)
    expect(await dump(target)).toEqual(await dump(w.t.db))
    const cut = new PassThrough()
    cut.end(bytes.subarray(0, 300))
    await expect(restoreFrom(await freshDb(backend), cut)).rejects.toThrow(/not a readable backup/)
  })
})

describe('a backup that cannot be trusted changes nothing', () => {
  const lines = (file: string): string[] => zlib.gunzipSync(fs.readFileSync(file)).toString().split('\n').filter(Boolean)
  const write = (name: string, content: string[]): string => {
    const f = tmpFile(name)
    fs.writeFileSync(f, zlib.gzipSync(`${content.join('\n')}\n`))
    return f
  }

  it('refuses each kind of damage with a message, and the database stays empty', async () => {
    const w = await populated('sqlite')
    const good = tmpFile()
    await backupTo(w.t.db, good)
    const all = lines(good)
    const firstRow = all.findIndex((l) => l.startsWith('{"t":"people"'))
    const delivery = all.findIndex((l) => l.startsWith('{"t":"webhook_deliveries"'))
    const damaged: [string, string, RegExp][] = [
      ['not gzip', (() => { const f = tmpFile('plain.txt'); fs.writeFileSync(f, 'hello'); return f })(), /not a readable backup/],
      ['cut short', (() => { const f = tmpFile('cut'); fs.writeFileSync(f, fs.readFileSync(good).subarray(0, 400)); return f })(), /not a readable backup/],
      ['no footer', write('nofooter', all.slice(0, -1)), /cut short/],
      ['wrong format', write('format', [JSON.stringify({ format: 'something-else' })]), /not an Agent Register backup/],
      ['newer schema', write('newer', [all[0]!.replace('"schema":4', '"schema":99'), ...all.slice(1)]), /newer version/],
      ['unknown format version', write('version', [all[0]!.replace('"version":1', '"version":7'), ...all.slice(1)]), /backup format 7/],
      ['unknown table', write('table', [...all.slice(0, firstRow), '{"t":"secrets","r":{"a":1}}', ...all.slice(firstRow)]), /known table/],
      ['unknown column', write('column', [...all.slice(0, firstRow), '{"t":"people","r":{"id":"x","name":"n","code":"zz","password":"p"}}', ...all.slice(firstRow)]), /does not know/],
      ['a column name that is SQL', write('inject', [...all.slice(0, firstRow), '{"t":"people","r":{"id) VALUES (1); DROP TABLE files; --":"x"}}', ...all.slice(firstRow)]), /does not know/],
      ['a number as text', write('type', [...all.slice(0, firstRow), '{"t":"people","r":{"id":"x","name":"n","code":"zz","created_at":"soon"}}', ...all.slice(firstRow)]), /damaged/],
      ['a person removed', write('count', [...all.slice(0, firstRow), ...all.slice(firstRow + 1)]), /refused a row/],
      ['a delivery removed', write('count3', [...all.slice(0, delivery), ...all.slice(delivery + 1)]), /webhook_deliveries should have/],
      ['a project row removed', write('count2', [...all.slice(0, firstRow - 1), ...all.slice(firstRow)]), /refused a row|should have/],
      ['a line that is not JSON', write('json', [...all.slice(0, firstRow), 'not json', ...all.slice(firstRow)]), /not JSON/],
      ['text after the footer', write('after', [...all, all[firstRow]!]), /more after/],
    ]
    for (const [what, file, message] of damaged) {
      const target = await freshDb('sqlite')
      await expect(restoreFrom(target, file), what).rejects.toThrow(message)
      for (const t of TABLES) expect((await target.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t.name}`))!.n, `${what}: ${t.name}`).toBe(0)
    }
    await expect(restoreFrom(await freshDb('sqlite'), tmpFile('missing'))).rejects.toThrow(/does not exist/)
  })
})

describe('register-server backup and restore', () => {
  it('works from the command line, between two SQLite files, and says what it did', async () => {
    const dir = tempDir()
    const run = async (db: string, ...args: string[]) => {
      const out: string[] = []
      const err: string[] = []
      const code = await runCli(args, { AGENT_REGISTER_DB: path.join(dir, db) }, { out: (l) => out.push(l), err: (l) => err.push(l) })
      return { code, out: out.join('\n'), err: err.join('\n') }
    }
    expect((await run('a.db', 'user', 'add', 'Salman Zafar')).code).toBe(0)
    expect((await run('a.db', 'project', 'add', 'web-app', 'Web app')).code).toBe(0)
    expect((await run('a.db', 'project', 'member', 'add', 'web-app', 'sz')).code).toBe(0)
    const file = path.join(dir, 'one.arbak')
    const b = await run('a.db', 'backup', file)
    expect(b.code).toBe(0)
    expect(b.out).toMatch(/projects\s+1/)
    expect(b.out).toMatch(/people\s+1/)
    expect(b.out).not.toMatch(/agr_/)
    expect((await run('a.db', 'backup', file)).err).toContain('already exists')

    const r = await run('b.db', 'restore', file)
    expect(r.code).toBe(0)
    expect(r.out).toMatch(/tokens\s+1/)
    expect((await run('b.db', 'project', 'list')).out).toContain('web-app')
    expect((await run('b.db', 'user', 'list')).out).toContain('sz')

    const again = await run('b.db', 'restore', file)
    expect(again.code).toBe(1)
    expect(again.err).toContain('--force')
    expect((await run('b.db', 'restore', file, '--force')).code).toBe(0)
  })

  it('is used wrongly, or on a database that is not there, with a clear message', async () => {
    const dir = tempDir()
    const run = async (...args: string[]) => {
      const err: string[] = []
      const code = await runCli(args, { AGENT_REGISTER_DB: path.join(dir, 'missing.db') }, { out: () => undefined, err: (l) => err.push(l) })
      return { code, err: err.join('\n') }
    }
    expect(await run('backup')).toMatchObject({ code: 2 })
    expect(await run('restore')).toMatchObject({ code: 2 })
    expect(await run('restore', 'a', 'b')).toMatchObject({ code: 2 })
    expect(await run('restore', '--force')).toMatchObject({ code: 2 })
    const none = await run('backup', path.join(dir, 'x.arbak'))
    expect(none.code).toBe(1)
    expect(none.err).toContain('There is no database file')
    expect(fs.existsSync(path.join(dir, 'missing.db'))).toBe(false)
  })
})
