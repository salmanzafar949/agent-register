// The server's Workspace: projects, their register files and the people who may use them live in a database.
// One SqlFiles per project per process (its queue of units of work belongs to the instance).
import type { Context, Hono } from 'hono'
import type { RegisterFiles } from '../core/files'
import { type EventBus, createEventBus } from '../core/bus'
import type { CardOps, Capabilities, EventLog, Security, Viewer, Watchers, WebhookAdmin, Workspace, WorkspaceProject } from '../server/workspace'
import type { Db } from '../sql/db'
import { type Person, identityOf, isMember, projectsOf, resolveSession } from '../sql/people'
import { SqlFiles } from '../sql/sql-files'
import { RateLimiter } from './rate-limit'
import type { ClusterBus } from './cluster-bus'
import { type Sender, createSender } from './webhook-send'
import { webhookAdminOf } from './webhook-admin'
import { enqueueDeliveries } from './webhooks'
import { apiRoutes } from './api'
import { readSession, renewSessionCookie, signInRoutes } from './web-auth'
import { unwatchCard, releaseCard, takeCard, watchCard } from './card-ops'
import { type LoggedEvent, eventLogOf, isWatching, subscribersOf } from './event-log'
import { ProjectFiles, type UnitHost } from './project-files'
import type { Writer } from './write-guard'

export interface ServerWorkspaceOptions {
  allowedHosts?: Iterable<string>
  publicUrl?: URL
  now?: () => number
  /** Take the client address from the last X-Forwarded-For entry (behind the operator's own proxy). */
  trustProxy?: boolean
  /** Where committed events are published. Default: a bus for this process. With a ClusterBus, other server processes hear of them too. */
  bus?: EventBus | ClusterBus
  /** Sends webhook requests. Default: one that refuses private addresses. */
  sender?: Sender
  /** How often an event stream sends a comment line (and looks at the log again). Default 20 seconds. */
  heartbeatMs?: number
}

/** The person at the board, as a writer: their identity is `<name>/<code>` and their agent is `board`. */
export const boardWriter = (viewer: Viewer): Writer => ({ personId: viewer.personId ?? '', code: viewer.code, agent: 'board', by: viewer.identity })

export const viewerOfPerson = (p: Person): Viewer => ({ name: p.name, code: p.code, identity: identityOf(p), personId: p.id })

export class ServerWorkspace implements Workspace, UnitHost {
  readonly mode = 'server'
  readonly caps: Capabilities = {
    folderPicker: false, addProject: false, removeProject: false, importMemory: false, setIdentity: false, gitCheck: false, watcher: false, signIn: true, webhooks: true,
  }
  readonly security: Security
  /** Told after each unit of work commits (see project-files.ts). The event streams wake up on it. */
  readonly bus: EventBus
  readonly events: EventLog
  readonly cardOps: CardOps
  readonly webhooks: WebhookAdmin
  readonly sender: Sender
  private readonly cache = new Map<string, SqlFiles>()
  /** Failed sign-ins, and failed API tokens, per client address. */
  readonly signInLimiter: RateLimiter
  readonly tokenLimiter: RateLimiter

  constructor(readonly db: Db, private readonly opts: ServerWorkspaceOptions = {}) {
    const now = () => this.now
    this.signInLimiter = new RateLimiter({ max: 10, windowMs: 15 * 60_000, now })
    this.tokenLimiter = new RateLimiter({ max: 20, windowMs: 15 * 60_000, now })
    this.bus = opts.bus ?? createEventBus()
    this.events = eventLogOf(db, this.bus)
    this.cardOps = this.boardCardOps()
    this.sender = opts.sender ?? createSender()
    this.webhooks = webhookAdminOf(db, this.sender, () => this.now)
    this.security = { allowedHosts: new Set([...(opts.allowedHosts ?? [])].map((h) => h.toLowerCase())), ...(opts.publicUrl ? { publicUrl: opts.publicUrl } : {}) }
  }

  /** Inside each unit of work's transaction: queue the webhook deliveries, and have other server processes told. */
  async committing(tx: Db, project: string, events: LoggedEvent[]): Promise<void> {
    if (events.length === 0) return
    await enqueueDeliveries(tx, project, events, this.now)
    const bus = this.bus as Partial<ClusterBus>
    await bus.announce?.(tx, project, Number(events[events.length - 1]!.id))
  }

  get heartbeatMs(): number | undefined {
    return this.opts.heartbeatMs
  }

  get trustProxy(): boolean {
    return this.opts.trustProxy === true
  }

  get now(): number {
    return this.opts.now ? this.opts.now() : Date.now()
  }

  /** Cookies are marked Secure when the address people use is https. */
  get secureCookies(): boolean {
    return this.security.publicUrl?.protocol === 'https:'
  }

  /** The project's SqlFiles, the same object for every request in this process. */
  sqlFiles(project: string): SqlFiles {
    let files = this.cache.get(project)
    if (!files) {
      files = new SqlFiles(this.db, project, { now: () => this.now })
      this.cache.set(project, files)
    }
    return files
  }

  async viewerOf(c: Context): Promise<Viewer | undefined> {
    const cookie = readSession(c)
    if (!cookie) return undefined
    const found = await resolveSession(this.db, cookie, this.now)
    if (!found) return undefined
    if (found.renewed) renewSessionCookie(c, this, cookie, found.renewed.expiresAt)
    return viewerOfPerson(found.person)
  }

  async projects(viewer: Viewer): Promise<WorkspaceProject[]> {
    if (!viewer.personId) return []
    return (await projectsOf(this.db, viewer.personId)).map((p) => ({ id: p.id, name: p.name }))
  }

  async files(viewer: Viewer, id: string): Promise<RegisterFiles | undefined> {
    if (!viewer.personId || !(await isMember(this.db, id, viewer.personId))) return undefined
    return new ProjectFiles(this, id, boardWriter(viewer), 'board')
  }

  // The board's buttons: the same functions the API calls, with the person as the writer and `board` as the agent.
  private boardCardOps(): CardOps {
    const writer = (viewer: Viewer): Writer => boardWriter(viewer)
    return {
      take: async (viewer, project, id) => { await takeCard(this, project, writer(viewer), id) },
      release: async (viewer, project, id, override) => { await releaseCard(this, project, writer(viewer), id, { board: override ? { override } : {} }) },
      watch: (viewer, project, id) => watchCard(this, project, writer(viewer), id),
      unwatch: async (viewer, project, id) => { await unwatchCard(this, project, writer(viewer), id) },
      watchers: async (viewer, project, id): Promise<Watchers> => ({
        subscribers: (await subscribersOf(this.db, project, id)).map((s) => ({ name: s.name, code: s.code, agent: s.agent })),
        watching: viewer.personId ? await isWatching(this.db, project, viewer.personId, 'board', id) : false,
      }),
    }
  }

  mountOpenRoutes(app: Hono): void {
    // For a container's health check or a load balancer: no sign-in, and nothing in the answer about projects or
    // people. The only question it asks is whether the database answers.
    app.get('/healthz', async (c) => {
      try {
        await this.db.get('SELECT 1 AS ok')
        return c.json({ status: 'ok' })
      } catch {
        return c.json({ status: 'unavailable' }, 503)
      }
    })
    signInRoutes(app, this)
    apiRoutes(app, this)
  }
}
