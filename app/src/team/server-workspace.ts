// The server's Workspace: projects, their register files and the people who may use them live in a database.
// One SqlFiles per project per process (its queue of units of work belongs to the instance).
import type { Context, Hono } from 'hono'
import type { RegisterFiles } from '../core/files'
import type { Capabilities, Security, Viewer, Workspace, WorkspaceProject } from '../server/workspace'
import type { Db } from '../sql/db'
import { type Person, identityOf, isMember, projectsOf, resolveSession } from '../sql/people'
import { SqlFiles } from '../sql/sql-files'
import { RateLimiter } from './rate-limit'
import { apiRoutes } from './api'
import { readSession, renewSessionCookie, signInRoutes } from './web-auth'
import { GuardedFiles } from './write-guard'

export interface ServerWorkspaceOptions {
  allowedHosts?: Iterable<string>
  publicUrl?: URL
  now?: () => number
  /** Take the client address from the last X-Forwarded-For entry (behind the operator's own proxy). */
  trustProxy?: boolean
}

export const viewerOfPerson = (p: Person): Viewer => ({ name: p.name, code: p.code, identity: identityOf(p), personId: p.id })

export class ServerWorkspace implements Workspace {
  readonly mode = 'server'
  readonly caps: Capabilities = {
    folderPicker: false, addProject: false, removeProject: false, importMemory: false, setIdentity: false, gitCheck: false, watcher: false, signIn: true,
  }
  readonly security: Security
  private readonly cache = new Map<string, SqlFiles>()
  /** Failed sign-ins, and failed API tokens, per client address. */
  readonly signInLimiter: RateLimiter
  readonly tokenLimiter: RateLimiter

  constructor(readonly db: Db, private readonly opts: ServerWorkspaceOptions = {}) {
    const now = () => this.now
    this.signInLimiter = new RateLimiter({ max: 10, windowMs: 15 * 60_000, now })
    this.tokenLimiter = new RateLimiter({ max: 20, windowMs: 15 * 60_000, now })
    this.security = { allowedHosts: new Set([...(opts.allowedHosts ?? [])].map((h) => h.toLowerCase())), ...(opts.publicUrl ? { publicUrl: opts.publicUrl } : {}) }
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
      files = new SqlFiles(this.db, project)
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
    return new GuardedFiles(this.sqlFiles(id), this.db, id, { personId: viewer.personId, code: viewer.code, agent: 'board', by: viewer.identity }, 'board')
  }

  mountOpenRoutes(app: Hono): void {
    signInRoutes(app, this)
    apiRoutes(app, this)
  }
}
