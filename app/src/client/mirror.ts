// The local copy of the register: which files in `.register/` are part of the mirror, how to read and write them, and how
// to tell quickly that one has not changed.
import fs from 'node:fs'
import path from 'node:path'
import { DiskFiles } from '../core/disk-files'
import { classifyPath } from '../core/cards'
import { hashOf } from '../core/parse'
import { type FileBase, NOTES_FILE } from './store'

/**
 * Paths that belong to the client and not to the register: any dot file or folder (the link, the conflicts folder, an
 * editor's scratch file), the notes file at the root, and the half-written files `DiskFiles` leaves for an instant.
 * They are never pushed and never overwritten by a pull.
 */
export function isLocalOnly(rel: string): boolean {
  return rel === NOTES_FILE || rel.split('/').some((s) => s.startsWith('.')) || /\.\d+\.\d+\.tmp$/.test(rel) || /~$/.test(rel)
}

/** The kinds of path the server makes itself. A local edit to one is thrown away. */
export const isGenerated = (rel: string): boolean => ['index', 'history'].includes(classifyPath(rel).kind)

/** The kinds the server accepts writes to. */
export const isPushable = (rel: string): boolean => ['task', 'memory', 'mistake', 'sprint', 'learning', 'artifact'].includes(classifyPath(rel).kind)

/** The same hash the server stores. */
export const hashBytes = (bytes: Uint8Array): string => hashOf(Buffer.from(bytes).toString('utf8'))

export interface Seen { size: number; mtimeMs: number }

export class Mirror {
  readonly files: DiskFiles

  constructor(readonly reg: string) {
    fs.mkdirSync(reg, { recursive: true })
    this.files = new DiskFiles(reg)
  }

  abs(rel: string): string {
    return path.join(this.reg, rel)
  }

  /** Every file of the mirror with its size and modified time. One directory listing per folder; nothing is read. */
  async scan(): Promise<Map<string, Seen>> {
    const out = new Map<string, Seen>()
    const walk = async (dir: string): Promise<void> => {
      for (const e of await this.files.list(dir)) {
        const rel = dir ? `${dir}/${e.name}` : e.name
        if (isLocalOnly(rel)) continue
        if (e.isDir) await walk(rel)
        else out.set(rel, { size: e.size, mtimeMs: e.mtimeMs })
      }
    }
    await walk('')
    return out
  }

  async stat(rel: string): Promise<Seen | undefined> {
    const st = await this.files.stat(rel)
    return st && !st.isDir ? { size: st.size, mtimeMs: st.mtimeMs } : undefined
  }

  async read(rel: string): Promise<Uint8Array | undefined> {
    try {
      return await this.files.readBytes(rel)
    } catch (e) {
      if ((e as { code?: string }).code === 'ENOENT') return undefined
      throw e
    }
  }

  /** The hash of a local file, without reading it when it still looks exactly as it did when `base` was recorded. */
  async hash(rel: string, seen: Seen, base?: FileBase): Promise<string | undefined> {
    if (base && base.size === seen.size && base.mtimeMs === seen.mtimeMs) return base.hash
    const bytes = await this.read(rel)
    return bytes && hashBytes(bytes)
  }

  /** Write a file whole and, when `at` is given, give it that modified time. Returns what the file looks like now. */
  async write(rel: string, bytes: Uint8Array, at?: number): Promise<Seen> {
    await this.files.write(rel, bytes)
    if (at !== undefined) fs.utimesSync(this.abs(rel), at / 1000, at / 1000)
    return (await this.stat(rel))!
  }

  /** Give a file a modified time, if it differs. Returns what the file looks like now. */
  async touch(rel: string, at: number): Promise<Seen> {
    const seen = (await this.stat(rel))!
    if (Math.abs(seen.mtimeMs - at) > 1) {
      fs.utimesSync(this.abs(rel), at / 1000, at / 1000)
      return (await this.stat(rel))!
    }
    return seen
  }

  async remove(rel: string): Promise<void> {
    fs.rmSync(this.abs(rel), { force: true })
    // An emptied folder is tidied away, up to the register's root.
    let dir = path.dirname(this.abs(rel))
    while (dir !== this.reg && path.dirname(dir) !== this.reg && dir.startsWith(this.reg)) {
      try { fs.rmdirSync(dir) } catch { break }
      dir = path.dirname(dir)
    }
  }
}
