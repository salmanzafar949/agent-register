// How one server process hears that ANOTHER server process committed a change.
//
// The event streams treat the bus only as a "look at the log again" signal; what they send is read from the event
// log by ID. So a bus for several processes only has to say "project P has events up to ID N" quickly, and a lost
// or repeated wake costs nothing but one extra read. Two ways to say it, chosen from the database in use:
//
//   PostgreSQL     `LISTEN/NOTIFY`. A unit of work calls `pg_notify` inside its transaction, so the notification is
//                  delivered when (and only if) it commits. Each process holds one listening connection of its own,
//                  outside the pool, and tells every local stream to look again when that connection comes back after
//                  a drop, because notifications sent in the gap are lost.
//   anything else  A poll: one query for every project's last event ID, about once a second, and only while this
//                  process has an open stream or webhook work waiting.
//
// Both use the in-process bus (core/bus.ts) underneath for local delivery. A process's own events are delivered
// locally at once, after the commit; the notification it sends carries its origin and is ignored by the sender,
// and the poll does not wake for an ID this process has published itself.
import { randomUUID } from 'node:crypto'
import { type EventBus, createEventBus } from '../core/bus'
import type { HistoryEvent } from '../core/history'
import type { Db } from '../sql/db'

export const NOTIFY_CHANNEL = 'agent_register_events'

/** The shortest poll interval allowed, and the default. */
export const MIN_POLL_MS = 200
export const DEFAULT_POLL_MS = 1000

export interface ClusterBus extends EventBus {
  readonly kind: 'local' | 'postgres' | 'poll'
  /** Called inside a unit of work's transaction with the last event ID it made. PostgreSQL sends its notification here. */
  announce(tx: Db, project: string, lastId: number): Promise<void>
  /** Told of every commit in any project, here or in another process. Returns a function that ends it. */
  onAny(fn: (project: string) => void): () => void
  /** Say that this process has work waiting that a commit elsewhere would change (the poll runs while any is held). Returns the release. */
  holdWake(): () => void
  /** Begin listening for other processes. */
  start(): Promise<void>
  /** Stop listeners and timers and release the connection. */
  close(): Promise<void>
}

/** What a remote wake hands to local subscribers: it carries only the last event ID of the project. */
export const wakeEvent = (id: number): HistoryEvent => ({ id: String(id), at: new Date().toISOString(), actor: '', type: 'changed', task: '', data: {} })

abstract class Base implements ClusterBus {
  abstract readonly kind: ClusterBus['kind']
  protected readonly local = createEventBus()
  private readonly counts = new Map<string, number>()
  private readonly any = new Set<(project: string) => void>()
  private holds = 0
  /** The highest event ID this process has published, per project. */
  protected readonly published = new Map<string, number>()
  protected closed = false

  /** The projects some local subscriber is waiting on. */
  protected projectsWithStreams(): string[] {
    return [...this.counts.keys()]
  }

  /** Whether anything in this process cares to hear of changes elsewhere. */
  protected get interested(): boolean {
    return this.counts.size > 0 || this.holds > 0
  }

  protected interestChanged(): void {}

  publish(project: string, event: HistoryEvent): void {
    const id = Number(event.id)
    if (Number.isFinite(id) && id > (this.published.get(project) ?? 0)) this.published.set(project, id)
    this.local.publish(project, event)
    this.fireAny(project)
  }

  subscribe(project: string, fn: (event: HistoryEvent) => void): () => void {
    const off = this.local.subscribe(project, fn)
    this.counts.set(project, (this.counts.get(project) ?? 0) + 1)
    this.interestChanged()
    let done = false
    return () => {
      if (done) return
      done = true
      off()
      const n = (this.counts.get(project) ?? 1) - 1
      if (n <= 0) this.counts.delete(project)
      else this.counts.set(project, n)
      this.interestChanged()
    }
  }

  onAny(fn: (project: string) => void): () => void {
    this.any.add(fn)
    return () => { this.any.delete(fn) }
  }

  holdWake(): () => void {
    this.holds++
    this.interestChanged()
    let done = false
    return () => {
      if (done) return
      done = true
      this.holds--
      this.interestChanged()
    }
  }

  /** Another process committed up to `id` in `project`: tell the local streams to look again. */
  protected remoteWake(project: string, id: number): void {
    if (this.closed) return
    this.local.publish(project, wakeEvent(id))
    this.fireAny(project)
  }

  protected wakeEverything(): void {
    for (const p of this.projectsWithStreams()) this.local.publish(p, wakeEvent(0))
    this.fireAny('')
  }

  private fireAny(project: string): void {
    for (const fn of [...this.any]) {
      try {
        fn(project)
      } catch (e) {
        console.error(e)
      }
    }
  }

  async announce(_tx: Db, _project: string, _lastId: number): Promise<void> {}
  async start(): Promise<void> {}
  async close(): Promise<void> {
    this.closed = true
  }
}

/** One process only: nothing to listen for. */
export class LocalClusterBus extends Base {
  readonly kind = 'local' as const
}

export interface PollOptions {
  /** Milliseconds between looks while something is waiting. At least MIN_POLL_MS. */
  intervalMs?: number
}

/** For a database without notify: look at every project's last event ID at an interval, while anything waits. */
export class PollBus extends Base {
  readonly kind = 'poll' as const
  private readonly seen = new Map<string, number>()
  private timer: NodeJS.Timeout | undefined
  private looking = false
  private readonly interval: number

  constructor(private readonly db: Db, opts: PollOptions = {}) {
    super()
    this.interval = Math.max(MIN_POLL_MS, opts.intervalMs ?? DEFAULT_POLL_MS)
  }

  /** Whether the poll timer is set: false while nothing in this process waits for a change. */
  get polling(): boolean {
    return this.timer !== undefined || this.looking
  }

  protected override interestChanged(): void {
    if (this.closed) return
    if (this.interested && !this.timer) this.schedule()
    if (!this.interested && this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  private schedule(): void {
    this.timer = setTimeout(() => { void this.tick() }, this.interval)
    this.timer.unref()
  }

  private async tick(): Promise<void> {
    this.timer = undefined
    if (this.closed || !this.interested) return
    try {
      await this.pollOnce()
    } catch {
      // a busy or unreachable database: look again at the next interval
    }
    if (!this.closed && this.interested) this.schedule()
  }

  /** One look. Wakes for each project whose last event ID moved past what was seen and what this process published. */
  async pollOnce(): Promise<void> {
    if (this.looking) return
    this.looking = true
    try {
      const rows = await this.db.all<{ id: string; event_seq: number }>('SELECT id, event_seq FROM projects')
      for (const r of rows) {
        const seq = Number(r.event_seq)
        const before = Math.max(this.seen.get(r.id) ?? 0, this.published.get(r.id) ?? 0)
        this.seen.set(r.id, seq)
        if (seq > before) this.remoteWake(r.id, seq)
      }
    } finally {
      this.looking = false
    }
  }

  override async close(): Promise<void> {
    await super.close()
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }
}

export interface ListenOptions {
  /** The connection string of the database; the listening connection is opened from it, outside any pool. */
  url: string
  /** Called with a line about a connection that dropped or could not be made. */
  log?: (line: string) => void
  /** The connection's application name in `pg_stat_activity`. Default `agent-register-listener`. */
  name?: string
  /** Wait before the first retry, and the longest wait. Defaults: 500 ms and 15 s. */
  retryMs?: number
  maxRetryMs?: number
}

interface PgClient {
  connect(): Promise<void>
  query(sql: string): Promise<unknown>
  on(event: string, fn: (...args: any[]) => void): unknown
  removeAllListeners(): unknown
  end(): Promise<void>
}

/** PostgreSQL: `LISTEN/NOTIFY` on one channel, with a payload of the project and its last event ID, never event contents. */
export class NotifyBus extends Base {
  readonly kind = 'postgres' as const
  readonly origin = randomUUID()
  private client: PgClient | undefined
  private retry: NodeJS.Timeout | undefined
  private attempt = 0
  /** Times the listener has been made again after a drop. */
  reconnects = 0
  private connected = false

  constructor(private readonly opts: ListenOptions) {
    super()
  }

  get listening(): boolean {
    return this.connected
  }

  override async announce(tx: Db, project: string, lastId: number): Promise<void> {
    await tx.run('SELECT pg_notify(?, ?)', [NOTIFY_CHANNEL, JSON.stringify({ p: project, id: lastId, o: this.origin })])
  }

  override async start(): Promise<void> {
    await this.connect(false)
  }

  private async connect(again: boolean): Promise<void> {
    if (this.closed) return
    const pg = (await import('pg')).default
    const client = new pg.Client({ connectionString: this.opts.url, application_name: this.opts.name ?? 'agent-register-listener', keepAlive: true }) as unknown as PgClient
    const lost = (why: string) => {
      if (this.client !== client) return
      this.client = undefined
      this.connected = false
      client.removeAllListeners()
      client.on('error', () => undefined)
      client.end().catch(() => undefined)
      this.opts.log?.(`The PostgreSQL listening connection was lost (${why}). Reconnecting.`)
      this.scheduleRetry()
    }
    client.on('error', (e: Error) => lost(e.message))
    client.on('end', () => lost('connection ended'))
    client.on('notification', (m: { channel: string; payload?: string }) => this.heard(m))
    try {
      await client.connect()
      await client.query(`LISTEN ${NOTIFY_CHANNEL}`)
    } catch (e) {
      client.removeAllListeners()
      client.on('error', () => undefined)
      await client.end().catch(() => undefined)
      if (!again) throw e
      this.opts.log?.(`Could not reconnect the PostgreSQL listener: ${(e as Error).message}`)
      this.attempt++
      this.scheduleRetry()
      return
    }
    if (this.closed) {
      client.removeAllListeners()
      await client.end().catch(() => undefined)
      return
    }
    this.client = client
    this.connected = true
    this.attempt = 0
    // Notifications sent while the connection was down are gone: every stream looks at the log again.
    if (again) {
      this.reconnects++
      this.wakeEverything()
    }
  }

  private scheduleRetry(): void {
    if (this.closed || this.retry) return
    const base = this.opts.retryMs ?? 500
    const wait = Math.min(this.opts.maxRetryMs ?? 15_000, base * 2 ** Math.min(this.attempt, 10))
    this.retry = setTimeout(() => {
      this.retry = undefined
      this.connect(true).catch(() => { this.attempt++; this.scheduleRetry() })
    }, wait * (0.75 + Math.random() * 0.5))
    this.retry.unref()
  }

  private heard(m: { channel: string; payload?: string }): void {
    if (m.channel !== NOTIFY_CHANNEL || !m.payload) return
    let p: { p?: unknown; id?: unknown; o?: unknown }
    try {
      p = JSON.parse(m.payload)
    } catch {
      return
    }
    if (typeof p.p !== 'string' || typeof p.id !== 'number') return
    // This process delivered its own events when it committed them.
    if (p.o === this.origin) return
    this.remoteWake(p.p, p.id)
  }

  override async close(): Promise<void> {
    await super.close()
    if (this.retry) clearTimeout(this.retry)
    this.retry = undefined
    const client = this.client
    this.client = undefined
    this.connected = false
    if (client) {
      client.removeAllListeners()
      client.on('error', () => undefined)
      await client.end().catch(() => undefined)
    }
  }
}

export interface ClusterOptions {
  /** PostgreSQL connection string, when the database is PostgreSQL. */
  postgresUrl?: string
  pollMs?: number
  log?: (line: string) => void
  /** For tests of the listener. */
  retryMs?: number
  listenerName?: string
}

/**
 * The bus for a server over this database: LISTEN/NOTIFY on PostgreSQL (the listening connection is opened by
 * `start()`), a poll on anything else.
 */
export function createClusterBus(db: Db, opts: ClusterOptions = {}): ClusterBus {
  if (db.dialect === 'postgres') {
    if (!opts.postgresUrl) throw new Error('A PostgreSQL bus needs the connection string for its listening connection.')
    return new NotifyBus({ url: opts.postgresUrl, ...(opts.log ? { log: opts.log } : {}), ...(opts.retryMs ? { retryMs: opts.retryMs } : {}), ...(opts.listenerName ? { name: opts.listenerName } : {}) })
  }
  return new PollBus(db, opts.pollMs === undefined ? {} : { intervalMs: opts.pollMs })
}
