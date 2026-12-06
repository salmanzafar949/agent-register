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
/** A conditional write or remove found the file different from what the caller read (its content hash or its revision). */
export class ConflictError extends Error {}
/** The implementation cannot do this: revisions on a folder on disk. Check `RegisterFiles.revisions` first. */
export class UnsupportedError extends Error {}

export interface FileStat {
  isDir: boolean
  /** Bytes for a file; 0 for a folder. */
  size: number
  /** When the file was last changed, in milliseconds since 1970. Claim expiry is worked out from it. */
  mtimeMs: number
  /** The register revision at which this file last changed. Only for a file, and only when `revisions` is true. */
  rev?: number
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
  /**
   * The revision (`FileStat.rev`) the caller read, or 0 for "the file must not be there". The write happens
   * only if the file is still at that revision, and throws ConflictError if not. When `ifHash` is also given,
   * both must hold. Throws UnsupportedError where `revisions` is false.
   */
  ifRev?: number
  /** Who is writing, as an identity string such as `claude/sz`. An implementation may record it; the disk does not. */
  by?: string
}

export interface AppendOptions {
  /** Who is writing. See WriteOptions.by. */
  by?: string
}

export type RemoveOptions = WriteOptions

/** What a write, append or remove did. `rev` is the register revision it made, where `revisions` is true. */
export interface WriteResult {
  rev?: number
}

/** A file that changed after some revision. A removed file is listed once, as `deleted`, with the revision of its removal. */
export interface Change {
  path: string
  rev: number
  deleted: boolean
  /** Who made the change, when the implementation recorded it. */
  by?: string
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
  write(path: string, content: string | Uint8Array, opts?: WriteOptions): Promise<WriteResult>
  /** Add text to the end of a file in one operation, making the file and its folders if they are missing. */
  append(path: string, text: string, opts?: AppendOptions): Promise<WriteResult>
  /**
   * Remove a file, or a folder and everything in it. Throws FileNotFoundError when it is not there, and
   * ConflictError when `ifHash` or `ifRev` is given and does not hold. The register's root cannot be removed.
   * Core never calls it; it lets a mirror of an agent's deletion be written.
   */
  remove(path: string, opts?: RemoveOptions): Promise<WriteResult>

  /**
   * True when this implementation numbers changes. The register then has one counter that goes up by one for
   * every file a write, append or remove changes, and each file remembers the revision at which it last changed.
   * False (a folder on disk) means `currentRev`, `changedSince` and `ifRev` throw UnsupportedError.
   */
  readonly revisions: boolean
  /** The register's current revision: 0 for a register nothing was written to. */
  currentRev(): Promise<number>
  /** Every file changed after revision `rev`, once each, with the revision of its last change, oldest first. */
  changedSince(rev: number): Promise<Change[]>

  /**
   * Run `fn` as one unit of work: no other writer or unit on this register runs between its first and last step.
   * Everything `fn` reads and writes through this object (or any object for the same register) belongs to the unit.
   * Where the store can (SQL), the unit is a transaction: if `fn` throws, none of its writes and no revision
   * bump remain. A disk or memory register has no rollback; there the unit only keeps others apart.
   * Units run one at a time (on disk and in memory in the order they were made). Nesting is supported: an `exclusive` call made inside `fn` (in the same
   * async flow) joins the running unit and does not wait. A call that escapes `fn`'s flow (work started and
   * not awaited) is outside the unit. Units guard against other processes only where the store does (SQL).
   */
  exclusive<T>(fn: () => Promise<T>): Promise<T>

  /**
   * Run `fn` as a consistent read: everything it reads is the register as of one revision, and a reader takes no
   * write lock, so a slow read never holds up a writer. A store that numbers changes checks the revision before and
   * after and reads again if a write landed between (and after a few tries falls back to `exclusive`). Optional: a
   * folder on disk has no revisions and does not offer it. Use `readConsistent`, which falls back to `exclusive`.
   */
  consistent?<T>(fn: () => Promise<T>): Promise<T>
}

/** A consistent read where the store offers one, otherwise a unit of work (which keeps writers apart). */
export function readConsistent<T>(files: RegisterFiles, fn: () => Promise<T>): Promise<T> {
  return files.consistent ? files.consistent(fn) : files.exclusive(fn)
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
