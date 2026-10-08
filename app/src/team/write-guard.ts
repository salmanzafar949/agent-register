// Every write to a project's files on the server passes through `authorizeWrite`: a write from the JSON API,
// and a write the board makes for a person. It is given who is writing (the person, and the agent they name),
// which project, which path and what kind of change. Today it allows everything a member may do. The rule that
// only the holder of a card's lock may write the card's files goes here (it needs the database, so `db` is passed).
import {
  type AppendOptions, type RegisterFiles, type RemoveOptions, type WriteOptions, type WriteResult, normalizePath,
} from '../core/files'
import type { Db } from '../sql/db'

export interface Writer {
  /** The person's ID in the database. */
  personId: string
  /** The person's short code. */
  code: string
  /** The agent the person's token is being used by (`claude-code`), or `board` for the person at the web page. */
  agent: string
  /** What is recorded as the author: `<agent>/<code>` for the API, `<name>/<code>` on the board. */
  by: string
}

export interface WriteRequest {
  db: Db
  writer: Writer
  project: string
  /** The path, as `normalizePath` returns it. */
  path: string
  /** `put` writes or replaces a file (or adds to it); `delete` removes a file or a folder. */
  op: 'put' | 'delete'
  /** Where the request came from. */
  via: 'api' | 'board'
}

export type WriteDecision = { allowed: true } | { allowed: false; code: string; message: string }

/** The one place that says whether a write may happen. Allows every write by a member for now. */
export async function authorizeWrite(_request: WriteRequest): Promise<WriteDecision> {
  return { allowed: true }
}

/** A write that `authorizeWrite` refused. `code` is stable; `message` says why in plain words. */
export class WriteRefusedError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

export async function requireWrite(request: WriteRequest): Promise<void> {
  const decision = await authorizeWrite(request)
  if (!decision.allowed) throw new WriteRefusedError(decision.code, decision.message)
}

/**
 * A project's files as one signed-in writer uses them: reads go straight through, and each write, append and
 * remove is checked by `authorizeWrite` and recorded under the writer's `by`. The board is given one of these in
 * server mode, so its writes are checked and attributed like the API's.
 */
export class GuardedFiles implements RegisterFiles {
  readonly revisions = true
  readonly label: string

  constructor(
    private readonly inner: RegisterFiles,
    private readonly db: Db,
    private readonly project: string,
    private readonly writer: Writer,
    private readonly via: 'api' | 'board',
  ) {
    this.label = inner.label
  }

  private check(path: string, op: 'put' | 'delete'): Promise<void> {
    return requireWrite({ db: this.db, writer: this.writer, project: this.project, path: normalizePath(path), op, via: this.via })
  }

  list(dir: string) { return this.inner.list(dir) }
  readText(path: string) { return this.inner.readText(path) }
  readBytes(path: string) { return this.inner.readBytes(path) }
  stat(path: string) { return this.inner.stat(path) }
  exists(path: string) { return this.inner.exists(path) }
  currentRev() { return this.inner.currentRev() }
  changedSince(rev: number) { return this.inner.changedSince(rev) }
  exclusive<T>(fn: () => Promise<T>): Promise<T> { return this.inner.exclusive(fn) }

  async write(path: string, content: string | Uint8Array, opts: WriteOptions = {}): Promise<WriteResult> {
    await this.check(path, 'put')
    return this.inner.write(path, content, { ...opts, by: opts.by ?? this.writer.by })
  }

  async append(path: string, text: string, opts: AppendOptions = {}): Promise<WriteResult> {
    await this.check(path, 'put')
    return this.inner.append(path, text, { ...opts, by: opts.by ?? this.writer.by })
  }

  async remove(path: string, opts: RemoveOptions = {}): Promise<WriteResult> {
    await this.check(path, 'delete')
    return this.inner.remove(path, { ...opts, by: opts.by ?? this.writer.by })
  }
}
