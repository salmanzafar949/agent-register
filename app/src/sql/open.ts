import type { Db } from './db'
import { migrate } from './migrate'

/** A PostgreSQL connection string, as opposed to a SQLite file path. */
export const isPostgresUrl = (spec: string): boolean => /^postgres(ql)?:\/\//i.test(spec)

/**
 * Open a database from one string: `postgres://...` for PostgreSQL, anything else is a SQLite file path
 * (or ':memory:'). The schema is brought up to date unless `migrate: false`. The driver is loaded only now.
 */
export async function openDb(spec: string, opts: { migrate?: boolean; schema?: string; /** PostgreSQL only: the most connections the pool opens (default 10). */ pool?: number } = {}): Promise<Db> {
  const db = isPostgresUrl(spec)
    ? await (await import('./postgres')).openPostgres(spec, { ...(opts.schema ? { schema: opts.schema } : {}), ...(opts.pool ? { max: opts.pool } : {}) })
    : await (await import('./sqlite')).openSqlite(spec)
  if (opts.migrate !== false) {
    try {
      await migrate(db)
    } catch (e) {
      await db.close()
      throw e
    }
  }
  return db
}
