import fs from 'node:fs'
import path from 'node:path'
import { Exclusive } from './exclusive'
import {
  type AppendOptions, type Change, ConflictError, type DirEntry, FileNotFoundError, type FileStat, PathEscapeError, type RegisterFiles,
  type RemoveOptions, UnsupportedError, type WriteOptions, type WriteResult, byName, normalizePath,
} from './files'
import { hashOf } from './parse'
import { resolveInside } from './paths'

/** Write a whole file by a temp file and a rename, making its folders. `abs` is an absolute path; nothing is confined here. */
export function writeAtomic(abs: string, content: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const tmp = `${abs}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, content)
  fs.renameSync(tmp, abs)
}

const NOT_THERE = new Set(['ENOENT', 'ENOTDIR'])
const isErrno = (e: unknown): e is NodeJS.ErrnoException => typeof (e as NodeJS.ErrnoException)?.code === 'string'

/**
 * A register in a folder on disk. The methods are async because the interface is, but each runs its file
 * operations synchronously, as the app always has: one call cannot be interleaved with another in this
 * process, and a page is not slower than it was.
 * It has no revisions (`revisions` is false) and does not record who wrote: a folder has nowhere to keep
 * them, and a hidden state file inside `.register/` would be a file the convention does not have.
 * Every path is confined to the folder: one that goes above it, or
 * reaches outside through a link (the nearest existing part of the path is checked, so a new file under
 * a linked folder is caught too), throws PathEscapeError. Nothing outside this class needs to check.
 */
export class DiskFiles implements RegisterFiles {
  readonly label: string
  readonly revisions = false
  private readonly queue = new Exclusive()

  constructor(readonly root: string) {
    this.label = root
  }

  private abs(rel: string): string {
    return resolveInside(this.root, normalizePath(rel))
  }

  // A read of something that is not there is a FileNotFoundError; anything else (no permission) is the Node error.
  private reading<T>(rel: string, read: (abs: string) => T): T {
    const abs = this.abs(rel)
    try {
      return read(abs)
    } catch (e) {
      if (isErrno(e) && NOT_THERE.has(e.code!)) throw new FileNotFoundError(`${rel} is not in the register`)
      throw e
    }
  }

  async list(dir: string): Promise<DirEntry[]> {
    const base = normalizePath(dir)
    const names = this.reading(base, (abs) => fs.readdirSync(abs))
    const out: DirEntry[] = []
    for (const name of names) {
      let abs: string
      let st: fs.Stats
      try {
        abs = this.abs(base ? `${base}/${name}` : name)
        st = fs.statSync(abs)
        // A linked folder could point back up the tree, so it is not offered as a folder to walk.
        if (st.isDirectory() && fs.lstatSync(abs).isSymbolicLink()) continue
      } catch (e) {
        if (e instanceof PathEscapeError || isErrno(e)) continue
        throw e
      }
      out.push({ name, isDir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtimeMs: st.mtimeMs })
    }
    return out.sort(byName)
  }

  async readText(rel: string): Promise<string> {
    return this.reading(rel, (abs) => fs.readFileSync(abs, 'utf8'))
  }

  async readBytes(rel: string): Promise<Uint8Array> {
    return this.reading(rel, (abs) => fs.readFileSync(abs))
  }

  async stat(rel: string): Promise<FileStat | undefined> {
    const abs = this.abs(rel)
    try {
      const st = fs.statSync(abs)
      return { isDir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtimeMs: st.mtimeMs }
    } catch (e) {
      if (isErrno(e)) return undefined
      throw e
    }
  }

  async exists(rel: string): Promise<boolean> {
    try {
      return (await this.stat(rel)) !== undefined
    } catch (e) {
      if (e instanceof PathEscapeError) return false
      throw e
    }
  }

  // Not atomic against another process: the content is compared, then replaced. Within this process, exclusive keeps writers apart.
  async write(rel: string, content: string | Uint8Array, opts: WriteOptions = {}): Promise<WriteResult> {
    const abs = this.abs(rel)
    if (opts.ifRev !== undefined) throw new UnsupportedError('a folder on disk has no revisions')
    if (opts.ifHash !== undefined) {
      let current: string
      try {
        current = fs.readFileSync(abs, 'utf8')
      } catch (e) {
        if (isErrno(e) && NOT_THERE.has(e.code!)) throw new ConflictError(`${rel} is gone`)
        throw e
      }
      if (hashOf(current) !== opts.ifHash) throw new ConflictError(`${rel} has changed`)
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    const tmp = `${abs}.${process.pid}.${Date.now()}.tmp`
    try {
      fs.writeFileSync(tmp, content)
      fs.renameSync(tmp, abs)
    } catch (e) {
      fs.rmSync(tmp, { force: true })
      throw e
    }
    return {}
  }

  async append(rel: string, text: string, _opts: AppendOptions = {}): Promise<WriteResult> {
    const abs = this.abs(rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.appendFileSync(abs, text)
    return {}
  }

  async remove(rel: string, opts: RemoveOptions = {}): Promise<WriteResult> {
    const base = normalizePath(rel)
    if (base === '') throw new Error('the register root cannot be removed')
    if (opts.ifRev !== undefined) throw new UnsupportedError('a folder on disk has no revisions')
    const abs = this.abs(base)
    const st = fs.lstatSync(abs, { throwIfNoEntry: false })
    if (!st) throw new FileNotFoundError(`${rel} is not in the register`)
    if (opts.ifHash !== undefined) {
      if (st.isDirectory()) throw new ConflictError(`${rel} is a folder`)
      if (hashOf(fs.readFileSync(abs, 'utf8')) !== opts.ifHash) throw new ConflictError(`${rel} has changed`)
    }
    fs.rmSync(abs, { recursive: true })
    return {}
  }

  async currentRev(): Promise<number> {
    throw new UnsupportedError('a folder on disk has no revisions')
  }

  async changedSince(_rev: number): Promise<Change[]> {
    throw new UnsupportedError('a folder on disk has no revisions')
  }

  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.queue.run(fn)
  }
}

const shared = new Map<string, DiskFiles>()

/**
 * The one DiskFiles for a register folder in this process. The server, the watcher and the routes all use it,
 * so that `exclusive` keeps their writes and looks apart.
 */
export function diskFiles(root: string): DiskFiles {
  const key = path.resolve(root)
  let files = shared.get(key)
  if (!files) {
    files = new DiskFiles(root)
    shared.set(key, files)
  }
  return files
}
