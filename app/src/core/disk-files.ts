import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  ConflictError, type DirEntry, FileNotFoundError, type FileStat, PathEscapeError, type RegisterFiles, type WriteOptions,
  byName, normalizePath,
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
 * A register in a folder on disk. Every path is confined to the folder: one that goes above it, or
 * reaches outside through a link (the nearest existing part of the path is checked, so a new file under
 * a linked folder is caught too), throws PathEscapeError. Nothing outside this class needs to check.
 */
export class DiskFiles implements RegisterFiles {
  readonly label: string

  constructor(readonly root: string) {
    this.label = root
  }

  private abs(rel: string): string {
    return resolveInside(this.root, normalizePath(rel))
  }

  // A read of something that is not there is a FileNotFoundError; anything else (no permission) is the Node error.
  private async reading<T>(rel: string, read: (abs: string) => Promise<T>): Promise<T> {
    const abs = this.abs(rel)
    try {
      return await read(abs)
    } catch (e) {
      if (isErrno(e) && NOT_THERE.has(e.code!)) throw new FileNotFoundError(`${rel} is not in the register`)
      throw e
    }
  }

  async list(dir: string): Promise<DirEntry[]> {
    const base = normalizePath(dir)
    const names = await this.reading(base, (abs) => fsp.readdir(abs))
    const out: DirEntry[] = []
    for (const name of names) {
      let abs: string
      let st: fs.Stats
      try {
        abs = this.abs(base ? `${base}/${name}` : name)
        st = await fsp.stat(abs)
        // A linked folder could point back up the tree, so it is not offered as a folder to walk.
        if (st.isDirectory() && (await fsp.lstat(abs)).isSymbolicLink()) continue
      } catch (e) {
        if (e instanceof PathEscapeError || isErrno(e)) continue
        throw e
      }
      out.push({ name, isDir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtimeMs: st.mtimeMs })
    }
    return out.sort(byName)
  }

  readText(rel: string): Promise<string> {
    return this.reading(rel, (abs) => fsp.readFile(abs, 'utf8'))
  }

  readBytes(rel: string): Promise<Uint8Array> {
    return this.reading(rel, (abs) => fsp.readFile(abs))
  }

  async stat(rel: string): Promise<FileStat | undefined> {
    const abs = this.abs(rel)
    try {
      const st = await fsp.stat(abs)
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

  // Not atomic against another process: the content is compared, then replaced. Within this process, withLock keeps writers apart.
  async write(rel: string, content: string | Uint8Array, opts: WriteOptions = {}): Promise<void> {
    const abs = this.abs(rel)
    if (opts.ifHash !== undefined) {
      let current: string
      try {
        current = await fsp.readFile(abs, 'utf8')
      } catch (e) {
        if (isErrno(e) && NOT_THERE.has(e.code!)) throw new ConflictError(`${rel} is gone`)
        throw e
      }
      if (hashOf(current) !== opts.ifHash) throw new ConflictError(`${rel} has changed`)
    }
    await fsp.mkdir(path.dirname(abs), { recursive: true })
    const tmp = `${abs}.${process.pid}.${Date.now()}.tmp`
    try {
      await fsp.writeFile(tmp, content)
      await fsp.rename(tmp, abs)
    } catch (e) {
      await fsp.rm(tmp, { force: true })
      throw e
    }
  }

  async append(rel: string, text: string): Promise<void> {
    const abs = this.abs(rel)
    await fsp.mkdir(path.dirname(abs), { recursive: true })
    await fsp.appendFile(abs, text)
  }
}

const shared = new Map<string, DiskFiles>()

/**
 * The one DiskFiles for a register folder in this process. The server, the watcher and the routes all use it,
 * so that `withLock` keeps their writes and looks apart.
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
