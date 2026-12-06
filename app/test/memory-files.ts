import { Exclusive } from '../src/core/exclusive'
import {
  type AppendOptions, type Change, ConflictError, type DirEntry, FileNotFoundError, type FileStat, type RegisterFiles, type RemoveOptions,
  type WriteOptions, type WriteResult, byName, normalizePath,
} from '../src/core/files'
import { hashOf } from '../src/core/parse'

/**
 * A register held in a Map of path to content and modified time, for tests. Folders exist only as the
 * start of a file's path. It stands in for any store that is not a folder on disk: if core passes its
 * tests over this, core does not depend on the disk. It numbers changes and records who made them, as a
 * database does; `exclusive` queues but cannot roll back.
 */
export class MemoryFiles implements RegisterFiles {
  readonly label = 'memory'
  readonly revisions = true
  private readonly store = new Map<string, { bytes: Buffer; mtimeMs: number; rev: number; by?: string }>()
  private readonly removed = new Map<string, { rev: number; by?: string }>()
  private rev = 0
  private readonly queue = new Exclusive()

  /** `files` are written with the modified time `now()`. `rootExists: false` makes a register that is not there. */
  constructor(
    files: Record<string, string> = {},
    private readonly opts: { rootExists?: boolean; now?: () => number } = {},
  ) {
    for (const [rel, content] of Object.entries(files)) this.put(rel, content)
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now()
  }

  private put(rel: string, content: string | Uint8Array, by?: string): number {
    const path = normalizePath(rel)
    this.removed.delete(path)
    this.store.set(path, { bytes: Buffer.from(content), mtimeMs: this.now(), rev: ++this.rev, ...(by !== undefined ? { by } : {}) })
    return this.rev
  }

  /** Set a file's modified time, as a test ages a claim. */
  touch(rel: string, mtimeMs: number): void {
    const f = this.store.get(normalizePath(rel))
    if (!f) throw new Error(`${rel} is not there`)
    f.mtimeMs = mtimeMs
  }

  /** The paths of all the files, sorted. */
  paths(): string[] {
    return [...this.store.keys()].sort()
  }

  private isFolder(rel: string): boolean {
    if (rel === '') return this.opts.rootExists !== false
    return [...this.store.keys()].some((k) => k.startsWith(`${rel}/`))
  }

  async list(dir: string): Promise<DirEntry[]> {
    const base = normalizePath(dir)
    if (!this.isFolder(base)) throw new FileNotFoundError(`${dir} is not in the register`)
    const prefix = base ? `${base}/` : ''
    const out = new Map<string, DirEntry>()
    for (const [key, f] of this.store) {
      if (!key.startsWith(prefix)) continue
      const rest = key.slice(prefix.length)
      const slash = rest.indexOf('/')
      if (slash < 0) {
        out.set(rest, { name: rest, isDir: false, size: f.bytes.length, mtimeMs: f.mtimeMs, rev: f.rev })
      } else {
        const name = rest.slice(0, slash)
        const seen = out.get(name)
        out.set(name, { name, isDir: true, size: 0, mtimeMs: Math.max(seen?.mtimeMs ?? 0, f.mtimeMs) })
      }
    }
    return [...out.values()].sort(byName)
  }

  async readText(rel: string): Promise<string> {
    return Buffer.from(await this.readBytes(rel)).toString('utf8')
  }

  async readBytes(rel: string): Promise<Uint8Array> {
    const f = this.store.get(normalizePath(rel))
    if (!f) throw new FileNotFoundError(`${rel} is not in the register`)
    return new Uint8Array(f.bytes)
  }

  async stat(rel: string): Promise<FileStat | undefined> {
    const path = normalizePath(rel)
    const f = this.store.get(path)
    if (f) return { isDir: false, size: f.bytes.length, mtimeMs: f.mtimeMs, rev: f.rev }
    if (!this.isFolder(path)) return undefined
    const times = [...this.store].filter(([k]) => path === '' || k.startsWith(`${path}/`)).map(([, v]) => v.mtimeMs)
    return { isDir: true, size: 0, mtimeMs: Math.max(0, ...times) }
  }

  async exists(rel: string): Promise<boolean> {
    try {
      return (await this.stat(rel)) !== undefined
    } catch {
      return false
    }
  }

  private check(rel: string, opts: WriteOptions): void {
    const current = this.store.get(normalizePath(rel))
    if (opts.ifRev !== undefined && (current?.rev ?? 0) !== opts.ifRev) throw new ConflictError(`${rel} has changed`)
    if (opts.ifHash !== undefined) {
      if (!current) throw new ConflictError(`${rel} is gone`)
      if (hashOf(current.bytes.toString('utf8')) !== opts.ifHash) throw new ConflictError(`${rel} has changed`)
    }
  }

  async write(rel: string, content: string | Uint8Array, opts: WriteOptions = {}): Promise<WriteResult> {
    this.check(rel, opts)
    return { rev: this.put(rel, content, opts.by) }
  }

  async append(rel: string, text: string, opts: AppendOptions = {}): Promise<WriteResult> {
    const current = this.store.get(normalizePath(rel))
    return { rev: this.put(rel, current ? Buffer.concat([current.bytes, Buffer.from(text)]) : text, opts.by) }
  }

  /** Delete a file, or every file under a folder. Each file removed is one revision. Synchronous in effect, as tests need. */
  async remove(rel: string, opts: RemoveOptions = {}): Promise<WriteResult> {
    const path = normalizePath(rel)
    if (path === '') throw new Error('the register root cannot be removed')
    const keys = [...this.store.keys()].filter((k) => k === path || k.startsWith(`${path}/`)).sort()
    if (keys.length === 0) throw new FileNotFoundError(`${rel} is not in the register`)
    if (opts.ifRev !== undefined || opts.ifHash !== undefined) {
      if (!this.store.has(path)) throw new ConflictError(`${rel} is a folder`)
      this.check(path, opts)
    }
    for (const key of keys) {
      this.store.delete(key)
      this.removed.set(key, { rev: ++this.rev, ...(opts.by !== undefined ? { by: opts.by } : {}) })
    }
    return { rev: this.rev }
  }

  async currentRev(): Promise<number> {
    return this.rev
  }

  async changedSince(rev: number): Promise<Change[]> {
    const out: Change[] = []
    for (const [path, f] of this.store) if (f.rev > rev) out.push({ path, rev: f.rev, deleted: false, ...(f.by !== undefined ? { by: f.by } : {}) })
    for (const [path, f] of this.removed) if (f.rev > rev) out.push({ path, rev: f.rev, deleted: true, ...(f.by !== undefined ? { by: f.by } : {}) })
    return out.sort((a, b) => a.rev - b.rev)
  }

  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.queue.run(fn)
  }
}
