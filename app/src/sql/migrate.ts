import type { Db, Dialect } from './db'
import { migration as m001 } from './migrations/001-projects-and-files'
import { migration as m002 } from './migrations/002-people-and-access'
import { migration as m003 } from './migrations/003-events-and-subscriptions'
import { migration as m004 } from './migrations/004-webhooks'

export interface Migration {
  /** The number it is applied in. Numbers are 1, 2, 3 ... with no gap, and never change once released. */
  id: number
  name: string
  /** The statements, for a dialect. Run in order, in one transaction. */
  up(dialect: Dialect): string[]
}

/** Every migration, in order. A later part adds its own to the end. */
export const MIGRATIONS: Migration[] = [m001, m002, m003, m004]

// One number for every process that migrates the same PostgreSQL database.
const ADVISORY_KEY = 7_467_201

/**
 * Bring the database to the latest schema. Each migration runs in its own transaction and is recorded in
 * `schema_migrations`, so a second run does nothing and a failed one leaves nothing half done. Two processes may
 * start together: SQLite lets one write transaction at a time, and PostgreSQL takes an advisory lock, so the
 * second waits, then finds the migration recorded. Returns the ids applied by this call.
 */
export async function migrate(db: Db, migrations: Migration[] = MIGRATIONS): Promise<number[]> {
  migrations.forEach((m, i) => {
    if (m.id !== i + 1) throw new Error(`migration ${m.name} is number ${m.id} but is ${i + 1}th in the list`)
  })
  const applied: number[] = []
  for (const m of migrations) {
    await db.transaction(async (tx) => {
      if (db.dialect === 'postgres') await tx.run('SELECT pg_advisory_xact_lock(?)', [ADVISORY_KEY])
      await tx.run('CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)')
      if (await tx.get('SELECT id FROM schema_migrations WHERE id = ?', [m.id])) return
      for (const sql of m.up(db.dialect)) await tx.run(sql)
      await tx.run('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)', [m.id, m.name, Date.now()])
      applied.push(m.id)
    })
  }
  return applied
}
