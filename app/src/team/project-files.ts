// A project's files as the server uses them, and the one unit of work every write goes through.
//
// `ProjectFiles` wraps the project's `SqlFiles`. Reads go straight through. A write, an append or a remove (and
// any `exclusive` call, which is how core's writers group their steps) runs as ONE UNIT OF WORK, outermost call
// first, in one database transaction that holds the project's write lock:
//
//   1. lock the project and note its revision;
//   2. load the register and take a snapshot of every card (the state before);
//   3. run the work: each write is checked by `authorizeWrite` first, then written;
//   4. bring the index lines of every changed entry up to date;
//   5. take a snapshot again and diff it with the first: the differences are the events;
//   6. append each event to its card's history/<id>.ndjson, give it the project's next event ID, and store it in
//      the events table, with the revision the project reached;
//   7. commit. Only then are the events published on the bus. Work that must stand or fall with the events (a queued
//      webhook delivery, the notification other server processes hear) is done in step 6 through `committing`.
//
// If anything throws, the transaction rolls back and none of it happened: no file, no history line, no event.
// Because the unit lives here, in the object every server write is made on, no write path can skip it.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { EventBus } from '../core/bus'
import { refreshIndexFor } from '../core/cards'
import {
  type AppendOptions, type Change, type DirEntry, FileNotFoundError, type FileStat, type RegisterFiles, type RemoveOptions,
  type WriteOptions, type WriteResult, normalizePath, readTextIfExists,
} from '../core/files'
import { appendEvent } from '../core/history'
import { RegisterNotFoundError, loadRegister } from '../core/register'
import { type Snapshot, diffSnapshots, takeSnapshot } from '../core/snapshot'
import { classifyPath } from '../core/cards'
import { localDate } from '../server/context'
import type { Db } from '../sql/db'
import type { SqlFiles } from '../sql/sql-files'
import { type LoggedEvent, appendEvents } from './event-log'
import { type Writer, requireWrite } from './write-guard'

/** What a unit of work needs from the server. */
export interface UnitHost {
  readonly db: Db
  /** The server's clock, in milliseconds. */
  readonly now: number
  readonly bus: EventBus
  sqlFiles(project: string): SqlFiles
  /**
   * Called inside the unit's transaction with the events it made, after they are stored. What it writes commits with them
   * and is rolled back with them (queued webhook deliveries, the PostgreSQL notification).
   */
  committing?(tx: Db, project: string, events: LoggedEvent[]): Promise<void>
}

/**
 * Who is using the files and under which rule. `api`: the JSON API (the full write rule). `board`: a person at the
 * board (anything a member may do; the board asks for confirmation itself). `system`: the server's own card
 * operations, which have decided already.
 */
export type FileMode = 'api' | 'board' | 'system'

const inUnit = new AsyncLocalStorage<{ project: string }>()

export class ProjectFiles implements RegisterFiles {
  readonly revisions = true
  readonly label: string
  private readonly inner: SqlFiles

  /** `override` names the holder of a live lock the person at the board is acting over; it is recorded on every event of the unit. */
  constructor(
    private readonly host: UnitHost,
    readonly project: string,
    readonly writer: Writer,
    private readonly mode: FileMode,
    private readonly override?: string,
  ) {
    this.inner = host.sqlFiles(project)
    this.label = this.inner.label
  }

  /** The same files, with the board's confirmed override of `holder`'s live lock recorded on every event made. */
  overriding(holder: string): ProjectFiles {
    return new ProjectFiles(this.host, this.project, this.writer, this.mode, holder)
  }

  /** The database as this flow sees it: the unit's transaction inside a unit. */
  queries(): Db {
    return this.inner.queries()
  }

  list(dir: string): Promise<DirEntry[]> { return this.inner.list(dir) }
  readText(path: string): Promise<string> { return this.inner.readText(path) }
  readBytes(path: string): Promise<Uint8Array> { return this.inner.readBytes(path) }
  stat(path: string): Promise<FileStat | undefined> { return this.inner.stat(path) }
  exists(path: string): Promise<boolean> { return this.inner.exists(path) }
  currentRev(): Promise<number> { return this.inner.currentRev() }
  changedSince(rev: number): Promise<Change[]> { return this.inner.changedSince(rev) }
  consistent<T>(fn: () => Promise<T>): Promise<T> { return this.inner.consistent(fn) }

  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (inUnit.getStore()?.project === this.project) return fn()
    return this.unit(fn)
  }

  // Core's writers record history themselves; in a unit the history is made from the diff, once, so theirs is dropped.
  private dropsHistory(path: string): boolean {
    return this.mode !== 'api' && classifyPath(path).kind === 'history'
  }

  private authorize(path: string, op: 'put' | 'delete', content?: Uint8Array): Promise<void> {
    if (this.mode === 'system') return Promise.resolve()
    return requireWrite({ files: this.inner, writer: this.writer, project: this.project, path, op, via: this.mode, ...(content ? { content } : {}) })
  }

  write(path: string, content: string | Uint8Array, opts: WriteOptions = {}): Promise<WriteResult> {
    const rel = normalizePath(path)
    return this.exclusive(async () => {
      if (this.dropsHistory(rel)) return {}
      const bytes = Buffer.from(content)
      await this.authorize(rel, 'put', bytes)
      return this.inner.write(rel, bytes, { ...opts, by: opts.by ?? this.writer.by })
    })
  }

  append(path: string, add: string, opts: AppendOptions = {}): Promise<WriteResult> {
    const rel = normalizePath(path)
    return this.exclusive(async () => {
      if (this.dropsHistory(rel)) return {}
      const old = (await readTextIfExists(this.inner, rel)) ?? ''
      await this.authorize(rel, 'put', Buffer.from(old + add))
      return this.inner.append(rel, add, { ...opts, by: opts.by ?? this.writer.by })
    })
  }

  remove(path: string, opts: RemoveOptions = {}): Promise<WriteResult> {
    const rel = normalizePath(path)
    return this.exclusive(async () => {
      await this.authorize(rel, 'delete')
      return this.inner.remove(rel, { ...opts, by: opts.by ?? this.writer.by })
    })
  }

  private async unit<T>(fn: () => Promise<T>): Promise<T> {
    const at = this.host.now
    const done = await this.inner.exclusive(() => inUnit.run({ project: this.project }, async () => {
      let startRev: number
      try {
        startRev = await this.inner.currentRev()
      } catch (e) {
        if (e instanceof FileNotFoundError) return { out: await fn(), events: [] as LoggedEvent[] }
        throw e
      }
      const before = await this.snapshot()
      const out = await fn()
      return { out, events: await this.finish(startRev, before, at) }
    }))
    // The transaction has committed. Only now does anything outside it hear of the change.
    for (const e of done.events) this.host.bus.publish(this.project, e)
    return done.out
  }

  private async snapshot(): Promise<Snapshot> {
    try {
      return takeSnapshot(await loadRegister(this.inner))
    } catch (e) {
      if (e instanceof RegisterNotFoundError) return {}
      throw e
    }
  }

  private async finish(startRev: number, before: Snapshot, at: number): Promise<LoggedEvent[]> {
    if ((await this.inner.currentRev()) === startRev) return []
    const changed = await this.inner.changedSince(startRev)
    await refreshIndexFor(this.inner, changed.map((c) => c.path), localDate(new Date(at)))
    const changes = diffSnapshots(before, await this.snapshot())
    if (changes.length === 0) return []
    const actor = this.writer.by
    const events = changes.map((c) => ({ at, actor, type: c.type, task: c.task, data: this.override ? { ...c.data, override: this.override } : c.data }))
    for (const e of events) await appendEvent(this.inner, e.task, { type: e.type, actor, at: new Date(at), data: e.data })
    const logged = await appendEvents(this.inner.queries(), this.project, events, await this.inner.currentRev())
    await this.host.committing?.(this.inner.queries(), this.project, logged)
    return logged
  }
}
