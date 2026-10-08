// What the server is told by its environment, checked once at start with errors a person can act on.
import { LOCAL_HOSTS } from '../server/workspace'
import { DEFAULT_POLL_MS, MIN_POLL_MS } from './cluster-bus'

export class ConfigError extends Error {}

export interface ServerConfig {
  /** A SQLite file path or a `postgres://` URL. */
  db: string
  port: number
  host: string
  /** Host names to answer to besides loopback, lowercase, no port. */
  allowedHosts: string[]
  /** The address people use, when a proxy that ends TLS sits in front. */
  publicUrl?: URL
  /** Take the client address from the last `X-Forwarded-For` entry (the proxy's own), for rate limiting. */
  trustProxy: boolean
  /** Milliseconds between looks at the event log by a server without LISTEN/NOTIFY (SQLite), while a stream is open. */
  pollMs: number
  /** Let webhooks call private, loopback and link-local addresses. */
  webhookAllowPrivate: boolean
}

export const ENV_HELP = `Environment:
  AGENT_REGISTER_DB             a SQLite file path, or a postgres:// URL (required)
  PORT                          default 4747
  HOST                          default 127.0.0.1; set 0.0.0.0 on purpose to listen on every interface
  AGENT_REGISTER_ALLOWED_HOSTS  comma-separated host names the server answers to besides loopback;
                                required when HOST is not loopback
  AGENT_REGISTER_PUBLIC_URL     the address people use, e.g. https://board.example.com (sets Secure cookies)
  AGENT_REGISTER_TRUST_PROXY    1 to take the client address from X-Forwarded-For (only behind your own proxy)
  AGENT_REGISTER_POLL_MS        how often, in milliseconds, a server on SQLite looks for changes made by another
                                server process while a stream is open; default 1000, least 200
  AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE
                                1 to let webhooks call private, loopback and link-local addresses (receivers on
                                your own network); by default the server refuses them`

type Env = Record<string, string | undefined>

/** Loopback names and addresses: the host the server listens on without needing a list of allowed names. */
export const isLoopbackHost = (host: string): boolean => {
  const h = host.trim().toLowerCase()
  return h === 'localhost' || h === '::1' || h === '[::1]' || /^127(\.\d{1,3}){3}$/.test(h)
}

/** The poll interval, in milliseconds. */
export function loadPollMs(env: Env): number {
  const raw = (env.AGENT_REGISTER_POLL_MS ?? '').trim()
  if (raw === '') return DEFAULT_POLL_MS
  const n = Number(raw)
  if (!/^\d+$/.test(raw) || n < MIN_POLL_MS || n > 60_000) throw new ConfigError(`AGENT_REGISTER_POLL_MS must be a whole number of milliseconds from ${MIN_POLL_MS} to 60000, not "${raw}".`)
  return n
}

/** Whether webhooks may call private addresses. */
export function loadAllowPrivate(env: Env): boolean {
  const raw = (env.AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE ?? '').trim()
  if (raw !== '' && raw !== '0' && raw !== '1') throw new ConfigError('AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE is 1 or 0.')
  return raw === '1'
}

export function loadDbSpec(env: Env): string {
  const db = (env.AGENT_REGISTER_DB ?? '').trim()
  if (!db) throw new ConfigError('AGENT_REGISTER_DB is not set. Give it a SQLite file path (for example ./register.db) or a postgres:// URL.')
  if (/^postgres(ql)?:\/\//i.test(db)) {
    try {
      new URL(db)
    } catch {
      throw new ConfigError('AGENT_REGISTER_DB looks like a PostgreSQL URL but cannot be read as one.')
    }
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(db)) {
    throw new ConfigError('AGENT_REGISTER_DB must be a SQLite file path or a postgres:// URL; other kinds of address are not supported.')
  }
  return db
}

const HOSTNAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$|^\[[0-9a-f:]+\]$/

export function loadServerConfig(env: Env): ServerConfig {
  const db = loadDbSpec(env)

  const rawPort = (env.PORT ?? '').trim()
  const port = rawPort === '' ? 4747 : Number(rawPort)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError(`PORT must be a whole number from 1 to 65535, not "${rawPort}".`)

  const host = (env.HOST ?? '').trim() || '127.0.0.1'

  const allowedHosts = (env.AGENT_REGISTER_ALLOWED_HOSTS ?? '')
    .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
  for (const h of allowedHosts) {
    if (!HOSTNAME.test(h)) {
      throw new ConfigError(`AGENT_REGISTER_ALLOWED_HOSTS has "${h}", which is not a host name. List names only, with no scheme, port or path: board.example.com,localhost`)
    }
  }
  if (!isLoopbackHost(host) && allowedHosts.length === 0) {
    throw new ConfigError(
      `HOST is ${host}, which is not loopback, so AGENT_REGISTER_ALLOWED_HOSTS must list the host names people will use (comma-separated, no ports). ` +
      'Without it the server could not tell a real request from one aimed at it by another site.',
    )
  }

  let publicUrl: URL | undefined
  const rawPublic = (env.AGENT_REGISTER_PUBLIC_URL ?? '').trim()
  if (rawPublic) {
    try {
      publicUrl = new URL(rawPublic)
    } catch {
      throw new ConfigError(`AGENT_REGISTER_PUBLIC_URL "${rawPublic}" is not an address. Use the form https://board.example.com`)
    }
    if (publicUrl.protocol !== 'http:' && publicUrl.protocol !== 'https:') throw new ConfigError('AGENT_REGISTER_PUBLIC_URL must start with http:// or https://')
    if ((publicUrl.pathname !== '/' && publicUrl.pathname !== '') || publicUrl.search || publicUrl.hash || publicUrl.username) {
      throw new ConfigError('AGENT_REGISTER_PUBLIC_URL is an address only: scheme, host and port, with no path, query or login.')
    }
    const name = publicUrl.hostname
    if (!LOCAL_HOSTS.has(name) && !allowedHosts.includes(name)) {
      throw new ConfigError(`AGENT_REGISTER_PUBLIC_URL uses the host ${name}, which is not in AGENT_REGISTER_ALLOWED_HOSTS. Add it, or requests to it will be refused.`)
    }
  }

  const trust = (env.AGENT_REGISTER_TRUST_PROXY ?? '').trim()
  if (trust !== '' && trust !== '0' && trust !== '1') throw new ConfigError('AGENT_REGISTER_TRUST_PROXY is 1 or 0.')

  return { db, port, host, allowedHosts, ...(publicUrl ? { publicUrl } : {}), trustProxy: trust === '1', pollMs: loadPollMs(env), webhookAllowPrivate: loadAllowPrivate(env) }
}
