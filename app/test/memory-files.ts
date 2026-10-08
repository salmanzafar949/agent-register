import {
  ConflictError, type DirEntry, FileNotFoundError, type FileStat, type RegisterFiles, type WriteOptions, byName, normalizePath,
} from '../src/core/files'
import { hashOf } from '../src/core/parse'

/**
 * A register held in a Map of path to content and modified time, for tests. Folders exist only as the
 * start of a file's path. It stands in for any store that is not a folder on disk: if core passes its
 * tests over this, core does not depend on the disk.
 */
export class MemoryFiles implements RegisterFiles {
  readonly label = 'memory'
  private readonly store = new Map<string, { bytes: Buffer; mtimeMs: number }>()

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

  private put(rel: string, content: string | Uint8Array): void {
    this.store.set(normalizePath(rel), { bytes: Buffer.from(content), mtimeMs: this.now() })
  }

  /** Set a file's modified time, as a test ages a claim. */
  touch(rel: string, mtimeMs: number): void {
    const f = this.store.get(normalizePath(rel))
    if (!f) throw new Error(`${rel} is not there`)
    f.mtimeMs = mtimeMs
  }

  /** Delete a file, or every file under a folder, as an agent might. */
  remove(rel: string): void {
    const path = normalizePath(rel)
    for (const key of [...this.store.keys()]) if (key === path || key.startsWith(`${path}/`)) this.store.delete(key)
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
        out.set(rest, { name: rest, isDir: false, size: f.bytes.length, mtimeMs: f.mtimeMs })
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
    if (f) return { isDir: false, size: f.bytes.length, mtimeMs: f.mtimeMs }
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

  async write(rel: string, content: string | Uint8Array, opts: WriteOptions = {}): Promise<void> {
    const path = normalizePath(rel)
    if (opts.ifHash !== undefined) {
      const current = this.store.get(path)
      if (!current) throw new ConflictError(`${rel} is gone`)
      if (hashOf(current.bytes.toString('utf8')) !== opts.ifHash) throw new ConflictError(`${rel} has changed`)
    }
    this.put(path, content)
  }

  async append(rel: string, text: string): Promise<void> {
    const path = normalizePath(rel)
    const current = this.store.get(path)
    this.put(path, current ? Buffer.concat([current.bytes, Buffer.from(text)]) : text)
  }
}
