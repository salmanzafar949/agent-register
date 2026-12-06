// Where the server's projects, register files and people come from. The pages never read the project list, the
// disk or the identity directly: they ask a Workspace. LocalWorkspace is one person on one machine (plain
// folders, `~/.agent-register/projects.json`); the server's workspace (src/team/server-workspace.ts) reads
// projects, files and people from a database. Everything else in src/server/ is the same in both.
import type { Context, Hono } from 'hono'
import type { EventBus } from '../core/bus'
import { diskFiles } from '../core/disk-files'
import type { RegisterFiles } from '../core/files'
import type { HistoryEvent } from '../core/history'
import { makeCommitsBehind } from '../core/git'
import { INITIALS } from '../core/ids'
import { registerRoot } from '../core/paths'
import { type Config, hasRegister, loadConfig } from '../projects'

/** The person making a request. `identity` is what claims and history carry: `<name>/<code>`, or '' when there is no code. */
export interface Viewer {
  /** The name to show. '' when none is saved. */
  name: string
  /** The short code used in IDs in place of initials. '' when there is none. */
  code: string
  /** `<name>/<code>` with the name in lowercase and hyphens, or '' when nothing can be claimed or given an ID. */
  identity: string
  /** Who this is in the database, in server mode. */
  personId?: string
}

export const NOBODY: Viewer = { name: '', code: '', identity: '' }

/** One project as the pages list it. */
export interface WorkspaceProject {
  id: string
  name: string
  /** Where it is, for showing to a person: the folder on disk. Absent in server mode. */
  location?: string
  /** Why it cannot be opened, when it cannot. */
  unavailable?: string
}

/** What a way of running supports. A page that needs a capability is not registered, and nothing links to it, without it. */
export interface Capabilities {
  /** Browse the server's folders to add a project. */
  folderPicker: boolean
  /** Add a project by giving a folder. */
  addProject: boolean
  /** Take a project off the list (its files are not touched). */
  removeProject: boolean
  /** Create `.register/`, append to `.gitignore`, move `.memory/`. */
  importMemory: boolean
  /** The "You" form: the person chooses their own name. */
  setIdentity: boolean
  /** Compare memory with the project's Git history. */
  gitCheck: boolean
  /** Watch the files for changes made outside the app. */
  watcher: boolean
  /** The person signs in, and can sign out. */
  signIn: boolean
  /** The project's webhooks are listed on a page of their own, with buttons to turn them off and on and to send a test. */
  webhooks: boolean
}

export interface Security {
  /** Host names the server answers to besides loopback (lowercase, no port). */
  allowedHosts: ReadonlySet<string>
  /** The address people use, when it is not the one the server sees (a reverse proxy). */
  publicUrl?: URL
}

/** A project's ordered event log, for the streams. Event IDs are numbers that go up by one, so a reader resumes from the last it saw. */
export interface EventLog {
  /** Told after a unit of work commits. It says "look again"; the log, not the bus, is what is read. */
  readonly bus: EventBus
  /** The last event ID in the project: 0 when there is none. */
  tail(project: string): Promise<number>
  /** Events with an ID above `since`, oldest first. */
  after(project: string, since: number, limit: number): Promise<HistoryEvent[]>
}

/** Who watches a card, for the card page. */
export interface Watchers {
  subscribers: { name: string; code: string; agent: string }[]
  /** True when the viewer is watching as the board. */
  watching: boolean
}

/**
 * The card operations the board's buttons use when the server enforces locks (server mode). Each throws a CardRefusal
 * (core/cards.ts) with a code, an HTTP status and a message the page shows.
 */
export interface CardOps {
  take(viewer: Viewer, project: string, id: string): Promise<void>
  /** `override` is the holder of a live lock the viewer has confirmed they are releasing. */
  release(viewer: Viewer, project: string, id: string, override?: string): Promise<void>
  watch(viewer: Viewer, project: string, id: string): Promise<void>
  unwatch(viewer: Viewer, project: string, id: string): Promise<void>
  watchers(viewer: Viewer, project: string, id: string): Promise<Watchers>
}

/** One webhook as its page shows it: what it is, what became of the last delivery, and what failed lately. */
export interface WebhookView {
  id: string
  url: string
  enabled: boolean
  /** Why it is off, when the server or a person turned it off. */
  disabledReason: string | null
  types: string[] | null
  card: string | null
  createdAt: number
  createdBy: string
  /** Deliveries waiting to be sent or retried. */
  pending: number
  last: DeliveryView | undefined
  failures: DeliveryView[]
}

export interface DeliveryView {
  at: number
  /** 0 for a test ping. */
  eventId: number
  state: 'pending' | 'delivered' | 'failed'
  attempts: number
  status: number | null
  error: string | null
}

/** What the webhooks page may do. Adding and removing a webhook is for the operator, on the command line. */
export interface WebhookAdmin {
  list(viewer: Viewer, project: string): Promise<WebhookView[]>
  /** False when the project has no such webhook. */
  setEnabled(viewer: Viewer, project: string, id: string, enabled: boolean): Promise<boolean>
  /** Sends a signed ping now. Undefined when the project has no such webhook. */
  test(viewer: Viewer, project: string, id: string): Promise<{ ok: boolean; status?: number; error?: string } | undefined>
}

export interface Workspace {
  readonly mode: 'local' | 'server'
  readonly caps: Capabilities
  readonly security: Security
  /** Who is making this request; undefined when nobody is signed in (never, in local mode). */
  viewerOf(c: Context): Promise<Viewer | undefined>
  /** The projects this viewer may see, in the order to list them. */
  projects(viewer: Viewer): Promise<WorkspaceProject[]>
  /** A project's files, when the viewer may use it; undefined when it is unknown or not theirs (the two look the same). */
  files(viewer: Viewer, id: string): Promise<RegisterFiles | undefined>
  /** How many commits a commit is behind HEAD in the project's repository, where there is one to ask. */
  commitsBehind?(project: WorkspaceProject): ((commit: string) => number | null) | undefined
  /** Where the event streams read from. Absent in local mode, where the folder watcher publishes on the app's bus. */
  readonly events?: EventLog
  /** Locks the server enforces. Absent in local mode, where a claim is just text in the file. */
  readonly cardOps?: CardOps
  /** The webhooks of a project. Absent in local mode. */
  readonly webhooks?: WebhookAdmin
  /** Routes that need no session (sign-in, the JSON API). Mounted before the session check. Absent in local mode. */
  mountOpenRoutes?(app: Hono): void
}

/**
 * Who the person at the viewer is, as written to `claimed_by`: `<name>/<initials>`,
 * with the saved name in lowercase and hyphens for spaces, or `viewer` when no name
 * is saved. Empty when no usable initials are saved: nothing can be claimed or
 * given an ID without them.
 */
export function identity(config: Config): string {
  const initials = config.initials.trim().toLowerCase()
  if (!INITIALS.test(initials)) return ''
  const name = config.name.trim().toLowerCase().replace(/\s+/g, '-') || 'viewer'
  return `${name}/${initials}`
}

export function viewerOfConfig(config: Config): Viewer {
  const code = INITIALS.test(config.initials.trim().toLowerCase()) ? config.initials.trim().toLowerCase() : ''
  return { name: config.name.trim(), code, identity: identity(config) }
}

/** The config, or an empty one when the file cannot be read: a page must still draw. */
export function safeConfig(): Config {
  try {
    return loadConfig()
  } catch {
    return { initials: '', name: '', projects: [] }
  }
}

export const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** One person on their own machine: the project list in `projects.json`, the registers as folders. */
export class LocalWorkspace implements Workspace {
  readonly mode = 'local'
  readonly caps: Capabilities = {
    folderPicker: true, addProject: true, removeProject: true, importMemory: true, setIdentity: true, gitCheck: true, watcher: true, signIn: false, webhooks: false,
  }
  readonly security: Security = { allowedHosts: new Set() }

  async viewerOf(): Promise<Viewer> {
    return viewerOfConfig(safeConfig())
  }

  // Not safe on purpose: a project list that cannot be read is an error the page says so about.
  async projects(): Promise<WorkspaceProject[]> {
    return loadConfig().projects.map((p) => ({
      id: p.id, name: p.name, location: p.path, ...(hasRegister(p.path) ? {} : { unavailable: '.register/ not found' }),
    }))
  }

  async files(_viewer: Viewer, id: string): Promise<RegisterFiles | undefined> {
    const project = loadConfig().projects.find((p) => p.id === id)
    return project && hasRegister(project.path) ? diskFiles(registerRoot(project.path)) : undefined
  }

  commitsBehind(project: WorkspaceProject) {
    return project.location ? makeCommitsBehind(project.location) : undefined
  }
}
