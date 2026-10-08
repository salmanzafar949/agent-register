// The one interface between core and wherever a register's files are kept. Core reads and
// writes a register only through it, in terms of paths relative to the register root with
// forward slashes (`tasks/T-1-x.md`; '' is the root). A folder on disk is one implementation
// (disk-files.ts); a database that stores the same files as rows can be another.
//
// Every method is async so that an implementation over a network database fits.

export class PathEscapeError extends Error {}
/** A path that is not there. `code` is 'ENOENT', as on a Node error. */
export class FileNotFoundError extends Error {
  readonly code = 'ENOENT'
}
/** A conditional write found the file different from the content the caller read. */
export class ConflictError extends Error {}

export interface FileStat {
  isDir: boolean
  /** Bytes for a file; 0 for a folder. */
  size: number
  /** When the file was last changed, in milliseconds since 1970. Claim expiry is worked out from it. */
  mtimeMs: number
}

export interface DirEntry extends FileStat {
  /** The name alone, with no slash. */
  name: string
}

export interface WriteOptions {
  /**
   * The hash (`hashOf`) of the text the caller read. The write happens only if the file still has
   * exactly that content, and throws ConflictError if it has changed or is gone.
   */
  ifHash?: string
}

export interface RegisterFiles {
  /** Where these files are, for messages: the folder path on disk. */
  readonly label: string
  /**
   * The entries directly in a folder ('' is the root), in no particular order, dot files included.
   * Entries that cannot be read (a broken link, a link out of the register, a link to a folder) are
   * left out. Throws FileNotFoundError when the folder is not there.
   */
  list(dir: string): Promise<DirEntry[]>
  /** A file's content as UTF-8 text. Throws FileNotFoundError when it is not there. */
  readText(path: string): Promise<string>
  /** A file's content as bytes. Throws FileNotFoundError when it is not there. */
  readBytes(path: string): Promise<Uint8Array>
  /** A file or folder's size and modified time ('' is the root), or undefined when it is missing or cannot be read. */
  stat(path: string): Promise<FileStat | undefined>
  /** True when a file or folder is there and readable. False, never an error, for a path out of the register. */
  exists(path: string): Promise<boolean>
  /** Replace a whole file in one step, so a reader never sees half of it; missing folders on the way are made. */
  write(path: string, content: string | Uint8Array, opts?: WriteOptions): Promise<void>
  /** Add text to the end of a file in one operation, making the file and its folders if they are missing. */
  append(path: string, text: string): Promise<void>
}

/**
 * The path made canonical: forward slashes, no `.`, `..` or empty parts. Throws PathEscapeError for a path
 * that starts with `/`, contains a null byte or goes above the root. Every implementation applies this first.
 */
export function normalizePath(rel: string): string {
  if (rel.includes('\0')) throw new PathEscapeError('path contains a null byte')
  if (rel.startsWith('/')) throw new PathEscapeError(`${rel} is outside the register`)
  const out: string[] = []
  for (const part of rel.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.pop() === undefined) throw new PathEscapeError(`${rel} is outside the register`)
      continue
    }
    out.push(part)
  }
  return out.join('/')
}

/** stat, with a path out of the register read as missing. */
export async function statQuiet(files: RegisterFiles, rel: string): Promise<FileStat | undefined> {
  try {
    return await files.stat(rel)
  } catch (e) {
    if (e instanceof PathEscapeError) return undefined
    throw e
  }
}

/** The text of a file, or undefined when it is not there. */
export async function readTextIfExists(files: RegisterFiles, rel: string): Promise<string | undefined> {
  try {
    return await files.readText(rel)
  } catch (e) {
    if (e instanceof FileNotFoundError) return undefined
    throw e
  }
}

/** Entries in the order a sorted list of their names would have. */
export const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

const locks = new WeakMap<RegisterFiles, Promise<unknown>>()

/**
 * Run `fn` after every earlier `withLock` on the same files has finished. A write or a look at the register
 * that must not overlap another in this process goes through it; it does not guard against another process.
 * Not re-entrant: `fn` must not call withLock on the same files.
 */
export function withLock<T>(files: RegisterFiles, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(files) ?? Promise.resolve()).then(fn, fn)
  locks.set(files, run.catch(() => undefined))
  return run
}
