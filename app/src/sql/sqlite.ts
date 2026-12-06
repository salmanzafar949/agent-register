import type { DatabaseSync } from 'node:sqlite'
import type { Db, Param, Row } from './db'

// node:sqlite prints an "experimental" warning when it is first loaded on Node 22. It is dropped for that one
// warning, only while this module loads it, and only when a SQLite database is actually opened.
async function loadSqlite(): Promise<typeof import('node:sqlite')> {
  const original = process.emitWarning
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === 'string' ? warning : warning.message
    if (/sqlite/i.test(text) && /experimental/i.test(text)) return
    return (original as (...a: unknown[]) => void).call(process, warning, ...rest)
  }) as typeof process.emitWarning
  try {
    return await import('node:sqlite')
  } finally {
    process.emitWarning = original
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const BUSY_LIMIT_MS = 30_000

function isBusy(e: unknown): boolean {
  const err = e as { errcode?: number; message?: string }
  return err?.errcode === 5 || err?.errcode === 6 || /database (table )?is locked|SQLITE_BUSY/i.test(err?.message ?? '')
}

/**
 * Another connection (in this process or another) holds the write lock: wait without blocking the event loop,
 * so that the connection that holds it can finish, and try again. SQLite's own busy timeout would block the
 * whole thread, which deadlocks two connections in one process.
 */
async function whileBusy<T>(fn: () => T): Promise<T> {
  const start = Date.now()
  for (let wait = 1; ; wait = Math.min(wait * 2, 20)) {
    try {
      return fn()
    } catch (e) {
      if (!isBusy(e) || Date.now() - start > BUSY_LIMIT_MS) throw e
      await sleep(wait + Math.random() * wait)
    }
  }
}

const bind = (params: Param[] = []): Param[] => params

/** Statements straight on the connection. Used for a transaction's own Db, and under the lock for the outer one. */
class Direct implements Db {
  readonly dialect = 'sqlite'
  constructor(protected readonly conn: DatabaseSync) {}

  async run(sql: string, params?: Param[]): Promise<{ changes: number }> {
    const r = await whileBusy(() => this.conn.prepare(sql).run(...bind(params)))
    return { changes: Number(r.changes) }
  }

  async get<T extends Row = Row>(sql: string, params?: Param[]): Promise<T | undefined> {
    return (await whileBusy(() => this.conn.prepare(sql).get(...bind(params)))) as T | undefined
  }

  async all<T extends Row = Row>(sql: string, params?: Param[]): Promise<T[]> {
    return (await whileBusy(() => this.conn.prepare(sql).all(...bind(params)))) as T[]
  }

  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return fn(this)
  }

  async close(): Promise<void> {
    throw new Error('a transaction cannot close the database')
  }
}

class SqliteDb extends Direct {
  private tail: Promise<unknown> = Promise.resolve()
  private closed = false

  /** Everything on the outer Db goes one at a time, so that a statement never runs inside another call's transaction. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const job = this.tail.then(fn)
    this.tail = job.catch(() => undefined)
    return job
  }

  override run(sql: string, params?: Param[]) {
    return this.serial(() => super.run(sql, params))
  }

  override get<T extends Row = Row>(sql: string, params?: Param[]) {
    return this.serial(() => super.get<T>(sql, params))
  }

  override all<T extends Row = Row>(sql: string, params?: Param[]) {
    return this.serial(() => super.all<T>(sql, params))
  }

  override transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return this.serial(async () => {
      const tx = new Direct(this.conn)
      await whileBusy(() => this.conn.exec('BEGIN IMMEDIATE'))
      try {
        const out = await fn(tx)
        this.conn.exec('COMMIT')
        return out
      } catch (e) {
        try {
          this.conn.exec('ROLLBACK')
        } catch {
          // the transaction is already over
        }
        throw e
      }
    })
  }

  override async close(): Promise<void> {
    await this.serial(async () => {
      if (!this.closed) this.conn.close()
      this.closed = true
    })
  }
}

/**
 * Open a SQLite database: a file path or ':memory:'. A file database is put in WAL mode, so readers do not wait
 * for a writer. Foreign keys are on. Each call opens its own connection (a second one on the same file is how
 * a second process, or a test of one, sees the database).
 */
export async function openSqlite(file: string): Promise<Db> {
  const { DatabaseSync } = await loadSqlite()
  const conn = new DatabaseSync(file)
  conn.exec('PRAGMA foreign_keys = ON')
  conn.exec('PRAGMA busy_timeout = 0')
  if (file !== ':memory:') {
    conn.exec('PRAGMA journal_mode = WAL')
    conn.exec('PRAGMA synchronous = NORMAL')
  }
  return new SqliteDb(conn)
}
