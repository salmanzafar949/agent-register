// What a command needs to run: where the folder is, which server and project it mirrors, who the caller is.
import { Api } from './api'
import { type Context } from './sync'
import { type Env, type Folder, type Link, findFolder, homeDir, loadState, normalizeServer, readLink, stateId, tokenFor } from './store'

export interface Io {
  out(line: string): void
  err(line: string): void
}

/** What every command is given by whoever runs it: the environment, the folder, where to write, and standard input. */
export interface Host {
  env: Env
  cwd: string
  io: Io
  stdin?: NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?: (on: boolean) => unknown }
}

/** The folder is not linked to a project. */
export class NotLinkedError extends Error {}
/** No token is stored for the server (and none is in the environment). */
export class NotLoggedInError extends Error {}
/** The command was used wrongly. */
export class UsageError extends Error {}

export interface SessionOptions {
  /** Start looking for the folder here instead of the current directory. */
  dir?: string
  agent?: string
  timeoutMs?: number
}

export interface Session extends Context {
  host: Host
  agent: string
  id: string
}

export const AGENT_NAME = /^[A-Za-z0-9-]{1,40}$/

/** The agent's name: the option, then AGENT_REGISTER_AGENT, then the one chosen at link time, then `agent`. */
export function agentName(host: Host, chosen: string | undefined, fromLink: string | undefined): string {
  const name = chosen ?? (host.env.AGENT_REGISTER_AGENT?.trim() || undefined) ?? fromLink ?? 'agent'
  if (!AGENT_NAME.test(name)) throw new UsageError(`The agent name "${name}" is not allowed: use letters, digits and hyphens, up to 40.`)
  return name.toLowerCase()
}

export function openSession(host: Host, o: SessionOptions = {}): Session {
  const folder: Folder | undefined = findFolder(o.dir ?? host.cwd)
  const link: Link | undefined = folder && readLink(folder.reg)
  if (!folder || !link) throw new NotLinkedError('This folder is not linked to a team project. Run `register link <project id>` in the project folder first.')
  const home = homeDir(host.env)
  const id = stateId(folder.reg, link.server, link.project)
  const token = tokenFor(host.env, home, link.server)
  if (!token) throw new NotLoggedInError(`You are not logged in to ${link.server}. Run \`register login ${link.server}\` (the token comes from the environment or standard input).`)
  const agent = agentName(host, o.agent, loadState(home, id, folder.reg, link).agent)
  return { host, home, folder, link, id, agent, api: new Api({ server: link.server, token, agent, ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) }) }
}

/** The server a command talks to when it is not in a linked folder: the option, the environment, the folder's link, or the only one logged in. */
export function serverFor(host: Host, option: string | undefined, linked: Link | undefined, known: string[]): string {
  const given = option ?? host.env.AGENT_REGISTER_SERVER
  if (given) return normalizeServer(given)
  if (linked) return linked.server
  if (known.length === 1) return known[0]!
  throw new UsageError(known.length ? `Say which server: --server <url> (logged in to ${known.join(', ')}).` : 'Say which server: --server <url>, or run `register login <url>` first.')
}
