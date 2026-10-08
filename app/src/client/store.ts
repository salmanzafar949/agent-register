// What the client keeps on this machine, and where.
//
//   <home>/credentials.json        tokens, one per server, file mode 0600 (home is AGENT_REGISTER_HOME, or ~/.agent-register)
//   <project>/.register/.link.json  which server and project this folder mirrors. No token. It lives in the project so
//                                   that any tool can find it, and it is a dot file, which the loader and the health
//                                   checks already ignore.
//   <home>/client/<id>.json        per-folder sync state: the last revision seen, and for each path the revision and
//                                   hash the local copy is based on; open conflicts; the agent name chosen at link time.
//   <home>/client/<id>.lock        held while a sync runs on that folder.
//
// The state is not in the project because it describes this machine: two people with the same folder layout must not
// share it, and a copy of the project folder must not carry it away.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const LINK_FILE = '.link.json'
export const NOTES_FILE = 'SYNC-NOTES.md'
export const CONFLICTS_DIR = '.conflicts'

export type Env = Record<string, string | undefined>

export function homeDir(env: Env): string {
  return env.AGENT_REGISTER_HOME ? path.resolve(env.AGENT_REGISTER_HOME) : path.join(os.homedir(), '.agent-register')
}

/** A server address in one canonical form: scheme and host in lower case, no trailing slash, no query. */
export function normalizeServer(raw: string): string {
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`)
  } catch {
    throw new Error(`"${raw}" is not a server address. Use the form http://host:4747.`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`"${raw}" is not an http or https address.`)
  if (url.username || url.password) throw new Error('Do not put a user name or password in the server address.')
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

function writePrivate(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text, { mode: 0o600 })
  fs.chmodSync(tmp, 0o600)
  fs.renameSync(tmp, file)
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    return undefined
  }
}

// Credentials ----------------------------------------------------------------------------------------------

export interface Credential { token: string; person?: { name: string; code: string }; saved_at: string }
interface CredentialFile { servers: Record<string, Credential> }

const credentialsPath = (home: string): string => path.join(home, 'credentials.json')

export function loadCredentials(home: string): Record<string, Credential> {
  return readJson<CredentialFile>(credentialsPath(home))?.servers ?? {}
}

export function saveCredential(home: string, server: string, cred: Omit<Credential, 'saved_at'>): void {
  const servers = loadCredentials(home)
  servers[server] = { ...cred, saved_at: new Date().toISOString() }
  writePrivate(credentialsPath(home), `${JSON.stringify({ servers }, null, 2)}\n`)
}

export function removeCredential(home: string, server: string): boolean {
  const servers = loadCredentials(home)
  if (!(server in servers)) return false
  delete servers[server]
  writePrivate(credentialsPath(home), `${JSON.stringify({ servers }, null, 2)}\n`)
  return true
}

/** The token for a server: AGENT_REGISTER_TOKEN if set, otherwise the one `login` stored. */
export function tokenFor(env: Env, home: string, server: string): string | undefined {
  return env.AGENT_REGISTER_TOKEN?.trim() || loadCredentials(home)[server]?.token
}

// The link -------------------------------------------------------------------------------------------------

export interface Link { server: string; project: string }

export interface Folder {
  /** The project folder: the one that holds `.register/`. */
  root: string
  /** `<root>/.register`, with links resolved. */
  reg: string
}

const linkPath = (reg: string): string => path.join(reg, LINK_FILE)

/** The nearest folder at or above `start` that has a `.register/` folder. */
export function findFolder(start: string): Folder | undefined {
  let dir = path.resolve(start)
  for (;;) {
    const reg = path.join(dir, '.register')
    if (fs.statSync(reg, { throwIfNoEntry: false })?.isDirectory()) return { root: dir, reg: fs.realpathSync(reg) }
    const up = path.dirname(dir)
    if (up === dir) return undefined
    dir = up
  }
}

export function readLink(reg: string): Link | undefined {
  const v = readJson<Partial<Link>>(linkPath(reg))
  if (!v || typeof v.server !== 'string' || typeof v.project !== 'string') return undefined
  try {
    // A hand-written address (a trailing slash, capital letters) must find the same token and state as the one `link` wrote.
    return { server: normalizeServer(v.server), project: v.project }
  } catch {
    return undefined
  }
}

export function writeLink(reg: string, link: Link): void {
  fs.mkdirSync(reg, { recursive: true })
  fs.writeFileSync(linkPath(reg), `${JSON.stringify({ server: link.server, project: link.project }, null, 2)}\n`)
}

export function removeLink(reg: string): boolean {
  const p = linkPath(reg)
  if (!fs.existsSync(p)) return false
  fs.rmSync(p)
  return true
}

// State ----------------------------------------------------------------------------------------------------

/** What the local copy of a file is based on: the server's revision and the hash of the content then, and what the file looked like on disk. */
export interface FileBase { rev: number; hash: string; size: number; mtimeMs: number }

export interface Conflict {
  id: string
  at: string
  path: string
  card: string
  /** The server's error code, or `unpushed`. */
  code: string
  kind: 'refused' | 'unpushed'
  message: string
  /** Where the attempted content was saved, relative to `.register/`. */
  saved?: string
  /** True once `register hook` has shown it. */
  reported: boolean
}

export interface Identity { by: string; agent: string; code: string; name: string; checkedAt: number; token: string }

export interface State {
  version: 1
  server: string
  project: string
  folder: string
  /** The agent name chosen when the folder was linked. */
  agent?: string
  /** The last project revision whose changes were pulled. */
  since: number
  files: Record<string, FileBase>
  conflicts: Conflict[]
  /** For each card this folder has taken and not let go of: the agent name it was taken with. Later operations on it use that name. */
  names: Record<string, string>
  /** True while `.register/SYNC-NOTES.md` was written by us and has not been acknowledged. */
  notes: boolean
  identity?: Identity
  lastSyncAt?: string
}

export function stateId(reg: string, server: string, project: string): string {
  return crypto.createHash('sha256').update(`${reg}\0${server}\0${project}`).digest('hex').slice(0, 24)
}

const statePath = (home: string, id: string): string => path.join(home, 'client', `${id}.json`)

export function freshState(reg: string, link: Link): State {
  return { version: 1, server: link.server, project: link.project, folder: reg, since: 0, files: {}, conflicts: [], names: {}, notes: false }
}

export function loadState(home: string, id: string, reg: string, link: Link): State {
  const s = readJson<State>(statePath(home, id))
  if (!s || s.version !== 1 || s.server !== link.server || s.project !== link.project) return freshState(reg, link)
  return { ...freshState(reg, link), ...s }
}

export function saveState(home: string, id: string, state: State): void {
  writePrivate(statePath(home, id), JSON.stringify(state))
}

export function removeState(home: string, id: string): void {
  fs.rmSync(statePath(home, id), { force: true })
}

// The lock -------------------------------------------------------------------------------------------------

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Take the folder's lock, waiting up to `waitMs` for another process to let go. A lock whose process is gone, or that is
 * over two minutes old, is taken over. Returns a function that gives it up, or undefined if it could not be had in time.
 */
export async function acquireLock(home: string, id: string, waitMs: number): Promise<(() => void) | undefined> {
  const file = path.join(home, 'client', `${id}.lock`)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const deadline = Date.now() + waitMs
  for (;;) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600)
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }))
      fs.closeSync(fd)
      return () => { fs.rmSync(file, { force: true }) }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    const held = readJson<{ pid: number; at: number }>(file)
    if (!held || !alive(held.pid) || Date.now() - held.at > 120_000) {
      fs.rmSync(file, { force: true })
      continue
    }
    if (Date.now() >= deadline) return undefined
    await new Promise((r) => setTimeout(r, 50))
  }
}
