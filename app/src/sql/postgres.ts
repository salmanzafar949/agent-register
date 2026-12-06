import type { Pool, PoolClient } from 'pg'
import { type Db, type Param, type Row, toNumbered } from './db'

type Queryable = Pick<Pool | PoolClient, 'query'>

class PgQueries implements Db {
  readonly dialect = 'postgres'
  constructor(protected readonly q: Queryable) {}

  async run(sql: string, params: Param[] = []): Promise<{ changes: number }> {
    const r = await this.q.query(toNumbered(sql), params as unknown[])
    return { changes: r.rowCount ?? 0 }
  }

  async get<T extends Row = Row>(sql: string, params: Param[] = []): Promise<T | undefined> {
    return (await this.q.query(toNumbered(sql), params as unknown[])).rows[0] as T | undefined
  }

  async all<T extends Row = Row>(sql: string, params: Param[] = []): Promise<T[]> {
    return (await this.q.query(toNumbered(sql), params as unknown[])).rows as T[]
  }

  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return fn(this)
  }

  async close(): Promise<void> {
    throw new Error('a transaction cannot close the database')
  }
}

class PgDb extends PgQueries {
  constructor(private readonly pool: Pool) {
    super(pool)
  }

  override async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      try {
        const out = await fn(new PgQueries(client))
        await client.query('COMMIT')
        return out
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw e
      }
    } finally {
      client.release()
    }
  }

  override async close(): Promise<void> {
    await this.pool.end()
  }
}

/**
 * Connect to PostgreSQL with a connection string (`postgres://user:pass@host/db`). The `pg` package is loaded here,
 * the first time a connection is asked for, so nothing else pays for it. A pool of up to `max` connections
 * (default 10); a unit of work holds one for as long as it runs. Whole numbers (BIGINT) come back as numbers.
 * `schema`, when given, is the search path for every connection, which is how a test keeps its tables apart.
 */
export async function openPostgres(url: string, opts: { max?: number; schema?: string } = {}): Promise<Db> {
  const pg = (await import('pg')).default
  const BIGINT = 20
  const pool = new pg.Pool({
    connectionString: url,
    max: opts.max ?? 10,
    ...(opts.schema ? { options: `-c search_path=${opts.schema}` } : {}),
    types: {
      getTypeParser: ((oid: number, format?: unknown) =>
        oid === BIGINT ? (v: string) => Number(v) : pg.types.getTypeParser(oid, format as 'text')) as never,
    },
  })
  // An idle connection that the server drops must not stop the process.
  pool.on('error', () => undefined)
  return new PgDb(pool)
}
