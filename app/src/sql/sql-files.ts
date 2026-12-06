import { AsyncLocalStorage } from 'node:async_hooks'
import {
  type AppendOptions, type Change, ConflictError, type DirEntry, FileNotFoundError, type FileStat, type RegisterFiles, type RemoveOptions,
  type WriteOptions, type WriteResult, byName, normalizePath,
} from '../core/files'
import { Exclusive } from '../core/exclusive'
import { hashOf } from '../core/parse'
import type { Db } from './db'

interface FileRow extends Record<string, unknown> {
  path: string
  size: number
  hash: string
  rev: number
  changed_at: number
  changed_by: string | null
  deleted: number
}

/** The paths of every file under a folder are one range: from 'dir/' up to (not including) 'dir0'. */
function under(dir: string): [string, string] {
  return [`${dir}/`, `${dir}0`]
}

/** A write that cannot be made because of what is at that path: under a file, or on a folder. Not a stale revision. */
export class PathBlockedError extends Error {}

const text = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8')

/**
 * One project's register, kept as rows in the `files` table. Folders are not stored: one exists when a file lies
 * under it, and the root exists when the project does (a missing project reads like a missing `.register/`).
 *
 * Every write, append and remove is one transaction that takes the project's write lock first (the project row
 * `FOR UPDATE` on PostgreSQL, the database's write lock on SQLite), checks its conditions, bumps the project's
 * revision by one per file changed, and stamps the file. Two writers with the same expectation cannot both pass.
 * `exclusive` is the same transaction held open for a whole unit of work, and rolls back if the unit throws.
 *
 * Use one SqlFiles per project in a process: the queue of units and the "inside a unit" mark belong to the instance
 * (units from two instances still exclude each other, through the database lock).
 * A file row is kept when the file is removed (with `deleted` set), so changedSince can report the removal.
 * Content is bytes; it is never re-encoded. A file cannot sit under another file or have the name of a folder.
 */
export class SqlFiles implements RegisterFiles {
  readonly label: string
  readonly revisions = true
  /** The transaction of the unit of work running in this async flow, if any. */
  private readonly unit = new AsyncLocalStorage<Db>()
  /** Units made through this object run in the order made, and wait here rather than each holding a connection while they wait for the lock. */
  private readonly queue = new Exclusive()

  constructor(
    private readonly db: Db,
    readonly project: string,
    private readonly opts: { now?: () => number } = {},
  ) {
    this.label = `database project ${project}`
  }

  private get q(): Db {
    return this.unit.getStore() ?? this.db
  }

  /** The database as this flow sees it: the transaction of the unit of work it is in, or the database itself. */
  queries(): Db {
    return this.q
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now()
  }

  // The project row, locked on PostgreSQL until the transaction ends. SQLite's BEGIN IMMEDIATE already holds the lock.
  private async lock(tx: Db): Promise<number> {
    const row = await tx.get<{ rev: number }>(`SELECT rev FROM projects WHERE id = ?${tx.dialect === 'postgres' ? ' FOR UPDATE' : ''}`, [this.project])
    if (!row) throw new FileNotFoundError(`project ${this.project} is not in the database`)
    return Number(row.rev)
  }

  private async projectExists(): Promise<boolean> {
    return (await this.q.get('SELECT 1 AS one FROM projects WHERE id = ?', [this.project])) !== undefined
  }

  private async fileRow(q: Db, path: string): Promise<FileRow | undefined> {
    return q.get<FileRow>('SELECT path, size, hash, rev, changed_at, changed_by, deleted FROM files WHERE project = ? AND path = ?', [this.project, path])
  }

  /** The live files under a folder, without their content. */
  private async below(q: Db, dir: string): Promise<FileRow[]> {
    if (dir === '') return q.all<FileRow>('SELECT path, size, hash, rev, changed_at, changed_by, deleted FROM files WHERE project = ? AND deleted = 0 ORDER BY path', [this.project])
    const [from, to] = under(dir)
    return q.all<FileRow>(
      'SELECT path, size, hash, rev, changed_at, changed_by, deleted FROM files WHERE project = ? AND deleted = 0 AND path >= ? AND path < ? ORDER BY path',
      [this.project, from, to],
    )
  }

  async list(dir: string): Promise<DirEntry[]> {
    const base = normalizePath(dir)
    const rows = await this.below(this.q, base)
    if (base === '' ? !(await this.projectExists()) : rows.length === 0) throw new FileNotFoundError(`${dir} is not in the register`)
    const prefix = base ? `${base}/` : ''
    const out = new Map<string, DirEntry>()
    for (const r of rows) {
      const rest = r.path.slice(prefix.length)
      const slash = rest.indexOf('/')
      if (slash < 0) {
        out.set(rest, { name: rest, isDir: false, size: Number(r.size), mtimeMs: Number(r.changed_at), rev: Number(r.rev) })
      } else {
        const name = rest.slice(0, slash)
        out.set(name, { name, isDir: true, size: 0, mtimeMs: Math.max(out.get(name)?.mtimeMs ?? 0, Number(r.changed_at)) })
      }
    }
    return [...out.values()].sort(byName)
  }

  async readBytes(rel: string): Promise<Uint8Array> {
    const path = normalizePath(rel)
    const row = await this.q.get<{ content: Uint8Array }>('SELECT content FROM files WHERE project = ? AND path = ? AND deleted = 0', [this.project, path])
    if (!row) throw new FileNotFoundError(`${rel} is not in the register`)
    return new Uint8Array(row.content)
  }

  async readText(rel: string): Promise<string> {
    return text(await this.readBytes(rel))
  }

  async stat(rel: string): Promise<FileStat | undefined> {
    const path = normalizePath(rel)
    if (path === '') {
      const p = await this.q.get<{ created_at: number }>('SELECT created_at FROM projects WHERE id = ?', [this.project])
      if (!p) return undefined
      const m = await this.q.get<{ latest: number | null }>('SELECT MAX(changed_at) AS latest FROM files WHERE project = ? AND deleted = 0', [this.project])
      return { isDir: true, size: 0, mtimeMs: Number(m?.latest ?? p.created_at) }
    }
    const file = await this.fileRow(this.q, path)
    if (file && !file.deleted) return { isDir: false, size: Number(file.size), mtimeMs: Number(file.changed_at), rev: Number(file.rev) }
    const [from, to] = under(path)
    const m = await this.q.get<{ n: number; latest: number | null }>(
      'SELECT COUNT(*) AS n, MAX(changed_at) AS latest FROM files WHERE project = ? AND deleted = 0 AND path >= ? AND path < ?',
      [this.project, from, to],
    )
    return m && Number(m.n) > 0 ? { isDir: true, size: 0, mtimeMs: Number(m.latest) } : undefined
  }

  async exists(rel: string): Promise<boolean> {
    try {
      return (await this.stat(rel)) !== undefined
    } catch {
      return false
    }
  }

  async write(rel: string, content: string | Uint8Array, opts: WriteOptions = {}): Promise<WriteResult> {
    const path = normalizePath(rel)
    return this.q.transaction(async (tx) => {
      const rev = (await this.lock(tx)) + 1
      await this.checked(tx, path, rel, opts)
      return this.put(tx, path, Buffer.from(content), rev, opts.by)
    })
  }

  async append(rel: string, add: string, opts: AppendOptions = {}): Promise<WriteResult> {
    const path = normalizePath(rel)
    return this.q.transaction(async (tx) => {
      const rev = (await this.lock(tx)) + 1
      const current = await this.checked(tx, path, rel, {})
      const old = current && !current.deleted
        ? Buffer.from((await tx.get<{ content: Uint8Array }>('SELECT content FROM files WHERE project = ? AND path = ?', [this.project, path]))!.content)
        : Buffer.alloc(0)
      return this.put(tx, path, Buffer.concat([old, Buffer.from(add)]), rev, opts.by)
    })
  }

  async remove(rel: string, opts: RemoveOptions = {}): Promise<WriteResult> {
    const path = normalizePath(rel)
    if (path === '') throw new Error('the register root cannot be removed')
    return this.q.transaction(async (tx) => {
      let rev = await this.lock(tx)
      const rows = [...(await this.below(tx, path)), ...(await this.liveRow(tx, path))]
      if (rows.length === 0) throw new FileNotFoundError(`${rel} is not in the register`)
      if (opts.ifRev !== undefined || opts.ifHash !== undefined) {
        const file = rows.find((r) => r.path === path)
        if (!file) throw new ConflictError(`${rel} is a folder`)
        this.compare(file, rel, opts)
      }
      const at = this.now()
      for (const r of rows.sort((a, b) => (a.path < b.path ? -1 : 1))) {
        await tx.run(
          `UPDATE files SET deleted = 1, content = ?, size = 0, hash = '', rev = ?, changed_at = ?, changed_by = ? WHERE project = ? AND path = ?`,
          [new Uint8Array(0), ++rev, at, opts.by ?? null, this.project, r.path],
        )
      }
      await tx.run('UPDATE projects SET rev = ? WHERE id = ?', [rev, this.project])
      return { rev }
    })
  }

  private async liveRow(q: Db, path: string): Promise<FileRow[]> {
    const r = await this.fileRow(q, path)
    return r && !r.deleted ? [r] : []
  }

  // Compare a file's state with a caller's expectation. A missing or removed file is `undefined`, so revision 0 matches it.
  private compare(file: FileRow | undefined, rel: string, opts: WriteOptions): void {
    const live = file && !file.deleted ? file : undefined
    if (opts.ifRev !== undefined && Number(live?.rev ?? 0) !== opts.ifRev) throw new ConflictError(`${rel} has changed`)
    if (opts.ifHash !== undefined) {
      if (!live) throw new ConflictError(`${rel} is gone`)
      if (live.hash !== opts.ifHash) throw new ConflictError(`${rel} has changed`)
    }
  }

  // The checks before a file is written. Returns the file's row, if it has one (also a removed one).
  private async checked(tx: Db, path: string, rel: string, opts: WriteOptions): Promise<FileRow | undefined> {
    if (path === '') throw new Error('the register root is a folder')
    const parts = path.split('/')
    const ancestors = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'))
    if (ancestors.length > 0) {
      const marks = ancestors.map(() => '?').join(', ')
      const file = await tx.get<{ path: string }>(`SELECT path FROM files WHERE project = ? AND deleted = 0 AND path IN (${marks})`, [this.project, ...ancestors])
      if (file) throw new PathBlockedError(`${file.path} is a file, so ${rel} cannot be inside it`)
    }
    const [from, to] = under(path)
    if (await tx.get('SELECT 1 AS one FROM files WHERE project = ? AND deleted = 0 AND path >= ? AND path < ? LIMIT 1', [this.project, from, to])) {
      throw new PathBlockedError(`${rel} is a folder`)
    }
    const current = await this.fileRow(tx, path)
    this.compare(current, rel, opts)
    return current
  }

  private async put(tx: Db, path: string, bytes: Buffer, rev: number, by?: string): Promise<WriteResult> {
    await tx.run(
      `INSERT INTO files (project, path, content, size, hash, rev, changed_at, changed_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT (project, path) DO UPDATE SET content = excluded.content, size = excluded.size, hash = excluded.hash,
         rev = excluded.rev, changed_at = excluded.changed_at, changed_by = excluded.changed_by, deleted = 0`,
      [this.project, path, new Uint8Array(bytes), bytes.length, hashOf(bytes.toString('utf8')), rev, this.now(), by ?? null],
    )
    await tx.run('UPDATE projects SET rev = ? WHERE id = ?', [rev, this.project])
    return { rev }
  }

  async currentRev(): Promise<number> {
    const row = await this.q.get<{ rev: number }>('SELECT rev FROM projects WHERE id = ?', [this.project])
    if (!row) throw new FileNotFoundError(`project ${this.project} is not in the database`)
    return Number(row.rev)
  }

  async changedSince(rev: number): Promise<Change[]> {
    await this.currentRev()
    const rows = await this.q.all<FileRow>(
      'SELECT path, size, hash, rev, changed_at, changed_by, deleted FROM files WHERE project = ? AND rev > ? ORDER BY rev',
      [this.project, rev],
    )
    return rows.map((r) => ({ path: r.path, rev: Number(r.rev), deleted: Number(r.deleted) === 1, ...(r.changed_by !== null ? { by: r.changed_by } : {}) }))
  }

  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.unit.getStore()) return fn()
    return this.queue.run(() => this.db.transaction(async (tx) => {
      // A missing project is not an error here: core finds the register missing and says so in its own words.
      await this.lock(tx).catch((e) => { if (!(e instanceof FileNotFoundError)) throw e })
      return this.unit.run(tx, fn)
    }))
  }

  /**
   * A consistent read that takes no write lock. The project's revision is read before and after `fn`; if no write
   * landed between, what `fn` read is one revision. If one did, `fn` runs again, up to a few times; after that it
   * runs as a unit of work, which cannot be interrupted (a register that changes constantly is still read whole).
   * Inside a unit of work it is just `fn`.
   */
  async consistent<T>(fn: () => Promise<T>): Promise<T> {
    if (this.unit.getStore()) return fn()
    for (let attempt = 0; attempt < CONSISTENT_TRIES; attempt++) {
      const before = await this.revOrNull()
      const out = await fn()
      if (before === (await this.revOrNull())) return out
    }
    return this.exclusive(fn)
  }

  // A missing project has no revision; two reads of "missing" agree, and core reports the missing register itself.
  private async revOrNull(): Promise<number | null> {
    const row = await this.db.get<{ rev: number }>('SELECT rev FROM projects WHERE id = ?', [this.project])
    return row ? Number(row.rev) : null
  }
}

/** How many times a consistent read starts over when a write lands during it. */
const CONSISTENT_TRIES = 5
