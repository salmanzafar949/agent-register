// The one small interface the SQL code talks to. Two drivers implement it (sqlite.ts, postgres.ts).
// SQL is written once, with `?` for a value; the PostgreSQL driver turns each `?` into `$1`, `$2`, ...
// A value is a string, a number (whole numbers only), bytes, or null.

export type Dialect = 'sqlite' | 'postgres'
export type Param = string | number | Uint8Array | null
export type Row = Record<string, unknown>

export interface Db {
  readonly dialect: Dialect
  /** Run a statement that returns no rows. `changes` is the number of rows it inserted, updated or deleted. */
  run(sql: string, params?: Param[]): Promise<{ changes: number }>
  /** The first row of a query, or undefined. */
  get<T extends Row = Row>(sql: string, params?: Param[]): Promise<T | undefined>
  /** Every row of a query. */
  all<T extends Row = Row>(sql: string, params?: Param[]): Promise<T[]>
  /**
   * Run `fn` in one transaction: it commits when `fn` returns and rolls back when `fn` throws. `fn` gets a Db
   * bound to the transaction; use only that inside. Calling `transaction` on the Db that `fn` gets joins the
   * running transaction (no savepoint). Transactions on a SQLite connection run one at a time; each one takes the
   * write lock when it begins (`BEGIN IMMEDIATE`), so it never fails half way through for a lock held by another.
   * Calling a statement on the outer Db from inside `fn` waits for the transaction to end, so `fn` must not await it.
   */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>
  close(): Promise<void>
}

/** `?` placeholders turned into `$1`, `$2`, ... Text inside single or double quotes is left alone. */
export function toNumbered(sql: string): string {
  let out = ''
  let n = 0
  let quote = ''
  for (const ch of sql) {
    if (quote) {
      if (ch === quote) quote = ''
      out += ch
    } else if (ch === "'" || ch === '"') {
      quote = ch
      out += ch
    } else if (ch === '?') {
      out += `$${++n}`
    } else {
      out += ch
    }
  }
  return out
}
