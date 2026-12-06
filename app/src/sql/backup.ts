// Backup and restore of a whole server database as one portable file. The same file comes out of SQLite and
// PostgreSQL and goes into either, so a team can move between them.
//
// The file is gzip-compressed text, one JSON object per line: a header, then every row of every table (`{"t":table,
// "r":{column:value}}`, file contents as base64), then a footer with the number of rows per table. Restore checks the
// header and the footer, and runs as one transaction, so a damaged or cut-short file changes nothing.
//
// What is in it: projects (with their revision and event counter), every file with its revision, who changed it and
// when, people, token hashes, membership, events, subscriptions, webhooks (with their signing secrets, which the server
// keeps in the clear) and webhook deliveries. What is not: browser sessions (everyone signs in again), the record of
// which migrations were applied (the target works that out itself) and anything held only in a server's memory (the
// sign-in rate counters).
import fs from 'node:fs'
import type { Readable, Writable } from 'node:stream'
import zlib from 'node:zlib'
import type { Db, Param } from './db'
import { MIGRATIONS } from './migrate'

export class BackupError extends Error {}

type Kind = 'text' | 'int' | 'bytes'
interface TableSpec {
  name: string
  columns: [name: string, kind: Kind][]
  /** The primary key: what rows are ordered by, so that a backup is the same each time. */
  key: string[]
}

/**
 * The tables in the order rows can be inserted (a table after the ones it refers to). `test/sql-backup.test.ts` compares
 * this list with the real schema on every database it runs on, so a migration that adds a column or a table fails
 * there until it is added here.
 */
export const TABLES: TableSpec[] = [
  { name: 'projects', key: ['id'], columns: [['id', 'text'], ['name', 'text'], ['created_at', 'int'], ['rev', 'int'], ['event_seq', 'int']] },
  { name: 'people', key: ['id'], columns: [['id', 'text'], ['name', 'text'], ['code', 'text'], ['created_at', 'int'], ['disabled', 'int']] },
  {
    name: 'files', key: ['project', 'path'],
    columns: [['project', 'text'], ['path', 'text'], ['content', 'bytes'], ['size', 'int'], ['hash', 'text'], ['rev', 'int'], ['changed_at', 'int'], ['changed_by', 'text'], ['deleted', 'int']],
  },
  { name: 'tokens', key: ['id'], columns: [['id', 'text'], ['person', 'text'], ['label', 'text'], ['hash', 'text'], ['created_at', 'int'], ['last_used_at', 'int'], ['revoked', 'int']] },
  { name: 'project_members', key: ['project', 'person'], columns: [['project', 'text'], ['person', 'text']] },
  {
    name: 'events', key: ['project', 'id'],
    columns: [['project', 'text'], ['id', 'int'], ['at', 'int'], ['actor', 'text'], ['type', 'text'], ['task', 'text'], ['data', 'text'], ['rev', 'int']],
  },
  {
    name: 'subscriptions', key: ['project', 'person', 'agent', 'task'],
    columns: [['project', 'text'], ['person', 'text'], ['agent', 'text'], ['task', 'text'], ['cursor', 'int'], ['created_at', 'int']],
  },
  {
    name: 'webhooks', key: ['id'],
    columns: [
      ['id', 'text'], ['project', 'text'], ['url', 'text'], ['secret', 'text'], ['types', 'text'], ['card', 'text'], ['enabled', 'int'], ['failure_streak', 'int'],
      ['disabled_reason', 'text'], ['created_at', 'int'], ['created_by', 'text'],
    ],
  },
  {
    name: 'webhook_deliveries', key: ['id'],
    columns: [
      ['id', 'text'], ['webhook', 'text'], ['event_id', 'int'], ['attempts', 'int'], ['next_attempt', 'int'], ['state', 'text'], ['last_status', 'int'], ['last_error', 'text'],
      ['created_at', 'int'], ['updated_at', 'int'],
    ],
  },
]

/** Tables that are in the database but deliberately not in a backup. */
export const NOT_BACKED_UP = ['sessions', 'schema_migrations']

const FORMAT = 'agent-register-backup'
const VERSION = 1
const PAGE = 50

export interface BackupSummary {
  /** Rows written (backup) or inserted (restore), per table. */
  counts: Record<string, number>
  /** The schema number the file was made at. */
  schema: number
}

const bytesOf = (v: unknown): Uint8Array => (v instanceof Uint8Array ? v : Buffer.from(v as ArrayBuffer))

function encode(kind: Kind, v: unknown): unknown {
  if (v === null || v === undefined) return null
  if (kind === 'bytes') return Buffer.from(bytesOf(v)).toString('base64')
  if (kind === 'int') return Number(v)
  return String(v)
}

function decode(table: string, column: string, kind: Kind, v: unknown): Param {
  if (v === null) return null
  const bad = () => new BackupError(`The file is damaged: ${table}.${column} holds a value that is not ${kind === 'int' ? 'a whole number' : kind === 'bytes' ? 'base64 text' : 'text'}.`)
  if (kind === 'int') {
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw bad()
    return v
  }
  if (typeof v !== 'string') throw bad()
  if (kind === 'bytes') {
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(v) || v.length % 4 !== 0) throw bad()
    return Buffer.from(v, 'base64')
  }
  return v
}

/** Write every table of the database to a stream, as a gzip file. Does not end the stream. */
async function writeBackup(db: Db, sink: Writable): Promise<BackupSummary> {
  const gzip = zlib.createGzip()
  const done = new Promise<void>((resolve, reject) => {
    gzip.on('error', reject)
    gzip.on('end', resolve)
    sink.once('error', reject)
  })
  gzip.pipe(sink, { end: false })
  const line = async (value: unknown): Promise<void> => {
    if (!gzip.write(`${JSON.stringify(value)}\n`)) await new Promise<void>((resolve) => gzip.once('drain', resolve))
  }
  const counts: Record<string, number> = {}
  const schema = MIGRATIONS.length
  try {
    // One snapshot of everything: on PostgreSQL a repeatable-read transaction, on SQLite the write lock for as long as it takes.
    await db.transaction(async (tx) => {
      if (tx.dialect === 'postgres') await tx.run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      const applied = await tx.get<{ n: number }>('SELECT MAX(id) AS n FROM schema_migrations').catch(() => {
        throw new BackupError('This database has not been set up. Run "register-server migrate" first, or check AGENT_REGISTER_DB.')
      })
      if (Number(applied?.n ?? 0) !== schema) throw new BackupError(`The database is at schema ${applied?.n ?? 0} and this program is at ${schema}. Run "register-server migrate" first.`)
      await line({ format: FORMAT, version: VERSION, schema, created_at: new Date().toISOString(), from: tx.dialect, tables: TABLES.map((t) => t.name) })
      for (const t of TABLES) {
        counts[t.name] = 0
        const cols = t.columns.map(([c]) => c).join(', ')
        for (let offset = 0; ; offset += PAGE) {
          const rows = await tx.all(`SELECT ${cols} FROM ${t.name} ORDER BY ${t.key.join(', ')} LIMIT ${PAGE} OFFSET ${offset}`)
          for (const row of rows) {
            await line({ t: t.name, r: Object.fromEntries(t.columns.map(([c, kind]) => [c, encode(kind, row[c])])) })
            counts[t.name]!++
          }
          if (rows.length < PAGE) break
        }
      }
      await line({ end: true, counts })
    })
  } catch (e) {
    gzip.destroy()
    throw e
  }
  gzip.end()
  await done
  return { counts, schema }
}

/**
 * Write every table of the database to `target`: a file path (refused if it exists; written under another name and
 * moved into place when complete, readable only by its owner, 0600), or a stream such as standard output.
 */
export async function backupTo(db: Db, target: string | Writable): Promise<BackupSummary> {
  if (typeof target !== 'string') return writeBackup(db, target)
  if (fs.existsSync(target)) throw new BackupError(`${target} already exists. Choose a new name; a backup is never written over another file.`)
  const partial = `${target}.partial`
  const out = fs.createWriteStream(partial, { mode: 0o600 })
  try {
    const summary = await writeBackup(db, out)
    await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())))
    fs.renameSync(partial, target)
    return summary
  } catch (e) {
    out.destroy()
    fs.rmSync(partial, { force: true })
    throw e
  }
}

/** Every table that holds anything, and how many rows it holds. */
async function rowCounts(db: Db): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const t of TABLES) counts[t.name] = Number((await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t.name}`))?.n ?? 0)
  return counts
}

/** The lines of a gzip stream, read as they arrive. A stream that is not complete gzip throws. */
async function* linesOf(input: Readable, unreadable: () => Error): AsyncGenerator<string> {
  const gunzip = zlib.createGunzip()
  gunzip.setEncoding('utf8')
  input.once('error', (e) => gunzip.destroy(e))
  input.pipe(gunzip)
  let pending = ''
  try {
    for await (const chunk of gunzip) {
      pending += chunk as string
      for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
        const line = pending.slice(0, end)
        pending = pending.slice(end + 1)
        if (line !== '') yield line
      }
    }
  } catch {
    throw unreadable()
  } finally {
    input.unpipe(gunzip)
    gunzip.destroy()
  }
  if (pending !== '') yield pending
}

/**
 * Read a backup into the database, which must be migrated. It must be empty unless `force`, which first deletes
 * everything in it. All of it happens in one transaction: if the file is damaged, nothing changes.
 */
export async function restoreFrom(db: Db, from: string | Readable, opts: { force?: boolean } = {}): Promise<BackupSummary> {
  const file = typeof from === 'string' ? from : 'The backup'
  if (typeof from === 'string' && !fs.existsSync(from)) throw new BackupError(`${from} does not exist.`)
  return db.transaction(async (tx) => {
    // The stream is opened only now, inside the transaction: lines that arrived before anyone was reading would be lost.
    const source = typeof from === 'string' ? fs.createReadStream(from) : from
    const lines = linesOf(source, () => new BackupError(`${file} is not a readable backup (it is not a complete gzip file).`))
    try {
      const next = async (): Promise<Record<string, unknown> | undefined> => {
        const step = await lines.next()
        if (step.done) return undefined
        try {
          const value = JSON.parse(step.value)
          if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
        } catch {
          // reported below
        }
        throw new BackupError(`${file} is damaged: a line is not JSON.`)
      }

      const header = await next()
      if (!header || header.format !== FORMAT) throw new BackupError(`${file} is not an Agent Register backup.`)
      if (header.version !== VERSION) throw new BackupError(`${file} is backup format ${String(header.version)}; this program reads format ${VERSION}.`)
      const schema = Number(header.schema)
      if (!Number.isInteger(schema) || schema < 1) throw new BackupError(`${file} is damaged: it has no schema number.`)
      if (schema > MIGRATIONS.length) {
        throw new BackupError(`${file} was made by a newer version (schema ${schema}); this program is at schema ${MIGRATIONS.length}. Upgrade the server first.`)
      }

      const held = await rowCounts(tx)
      const occupied = Object.entries(held).filter(([, n]) => n > 0)
      if (occupied.length > 0) {
        if (!opts.force) {
          throw new BackupError(`The database is not empty (${occupied.map(([t, n]) => `${t}: ${n}`).join(', ')}). Restore into an empty database, or add --force to replace everything in it.`)
        }
        await tx.run('DELETE FROM sessions')
        for (const t of [...TABLES].reverse()) await tx.run(`DELETE FROM ${t.name}`)
      }

      const byName = new Map(TABLES.map((t) => [t.name, t]))
      const counts: Record<string, number> = Object.fromEntries(TABLES.map((t) => [t.name, 0]))
      let footer: Record<string, unknown> | undefined
      for (let item = await next(); item; item = await next()) {
        if (footer) throw new BackupError(`${file} is damaged: there is more after its last line.`)
        if (item.end === true) {
          footer = item
          continue
        }
        const t = typeof item.t === 'string' ? byName.get(item.t) : undefined
        const r = item.r as Record<string, unknown> | undefined
        if (!t || !r || typeof r !== 'object') throw new BackupError(`${file} is damaged: a line is not a row of a known table.`)
        const known = new Map(t.columns)
        const names = Object.keys(r)
        const stranger = names.find((n) => !known.has(n))
        if (stranger) throw new BackupError(`${file} has a column ${t.name}.${stranger} that this version does not know.`)
        const values = names.map((n) => decode(t.name, n, known.get(n)!, r[n]))
        await tx.run(`INSERT INTO ${t.name} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, values).catch((e: Error) => {
          throw new BackupError(`The database refused a row of ${t.name} (${e.message.split('\n')[0]}). The file is damaged, or its rows do not fit together.`)
        })
        counts[t.name]!++
      }
      if (!footer) throw new BackupError(`${file} is cut short: it has no end marker.`)
      const promised = (footer.counts ?? {}) as Record<string, unknown>
      for (const t of TABLES) {
        if (Number(promised[t.name] ?? 0) !== counts[t.name]) {
          throw new BackupError(`${file} is damaged: ${t.name} should have ${String(promised[t.name] ?? 0)} rows and has ${counts[t.name]}.`)
        }
      }
      return { counts, schema }
    } finally {
      await lines.return(undefined)
      if (typeof from === 'string') source.destroy()
    }
  })
}
