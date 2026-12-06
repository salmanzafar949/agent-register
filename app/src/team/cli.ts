// The `register-server` command: everything an operator does to a server, as subcommands. `runCli` takes the
// arguments, the environment and where to write, and returns the exit code, so each command can be tested.
import fs from 'node:fs'
import path from 'node:path'
import { serve } from '@hono/node-server'
import { createApp } from '../server/app'
import type { Db } from '../sql/db'
import { migrate } from '../sql/migrate'
import { openDb } from '../sql/open'
import {
  PeopleError, addMember, addToken, createPerson, disablePerson, listMembers, listPeople, listTokens, purgeSessions, removeMember, revokeToken,
} from '../sql/people'
import { createProject, getProject } from '../sql/projects'
import { BackupError, backupTo, restoreFrom } from '../sql/backup'
import { isPostgresUrl } from '../sql/open'
import { exportToFolder, importFolder } from '../sql/transfer'
import { createClusterBus } from './cluster-bus'
import { ConfigError, ENV_HELP, type ServerConfig, loadAllowPrivate, loadDbSpec, loadServerConfig } from './config'
import { ServerWorkspace } from './server-workspace'
import { createSender } from './webhook-send'
import { WebhookWorker } from './webhook-worker'
import { WebhookError, addWebhook, deliveriesOf, getWebhook, listWebhooks, removeWebhook, sendPing, setWebhookEnabled } from './webhooks'

export interface Io {
  out(line: string): void
  err(line: string): void
}

class UsageError extends Error {}

const USAGE = `register-server: the Agent Register team server

Usage: register-server <command>

  migrate                                   bring the database schema up to date
  serve                                     start the server
  user add <name>                           add a person; prints their code and a token (once)
  user list
  user disable <code>
  token add <code> [label]                  make another token for a person (printed once)
  token revoke <token id>
  project add <id> <name>
  project list
  project member add <project> <code>
  project member remove <project> <code>
  project import <id> <register folder>     copy a .register/ folder into a project (made if missing)
  project export <id> <folder>              write a project out as a .register/ folder (the folder must be empty)
  backup <file>                             write everything (projects, files, people, tokens, events, webhooks) to one file
                                            ("-" writes to standard output: backup - > file)
  restore <file> [--force]                  read a backup into an empty database; --force replaces what is there
                                            ("-" reads standard input: restore - < file)
  webhook add <project> <url> [--types a,b] [--card <id>]
                                            post a project's events to an address; prints the signing secret (once)
  webhook list <project>
  webhook disable <id> | enable <id> | remove <id>
  webhook test <id>                         send a signed "ping" now and say what the receiver answered
  webhook deliveries <id>                   the latest deliveries to a webhook and what became of them

${ENV_HELP}
`

/** A project ID is used in addresses: lowercase letters, digits and hyphens. */
export const PROJECT_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/

const when = (ms: number | null): string => (ms === null ? 'never' : new Date(ms).toISOString().replace('T', ' ').slice(0, 19))

function pad(rows: string[][]): string[] {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length)))
  return rows.map((r) => r.map((cell, i) => (i === r.length - 1 ? cell : cell.padEnd(widths[i]!))).join('  ').trimEnd())
}

export interface RunningServer {
  port: number
  close(): Promise<void>
}

/** Open the database and listen. Resolves when the server is listening. */
export async function startServer(config: ServerConfig, io: Io): Promise<RunningServer> {
  const db = await openDb(config.db)
  const bus = createClusterBus(db, { postgresUrl: config.db, pollMs: config.pollMs, log: (line) => io.err(line) })
  const sender = createSender({ allowPrivate: config.webhookAllowPrivate })
  const workspace = new ServerWorkspace(db, { allowedHosts: config.allowedHosts, publicUrl: config.publicUrl, trustProxy: config.trustProxy, bus, sender })
  const app = createApp({ now: () => new Date(), workspace })
  const worker = new WebhookWorker(db, { sender, bus, onError: (e) => io.err(`Webhook worker: ${(e as Error).message}`) })
  const cleanup = async () => {
    await worker.stop()
    await bus.close()
    await db.close()
  }
  try {
    // Listening for other server processes comes before serving, so that no change made elsewhere is missed.
    await bus.start()
  } catch (e) {
    await cleanup()
    throw e
  }
  const server = await new Promise<ReturnType<typeof serve>>((resolve, reject) => {
    const s = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () => resolve(s))
    s.on('error', (err: NodeJS.ErrnoException) => reject(err.code === 'EADDRINUSE' ? new ConfigError(`Port ${config.port} is already in use. Set PORT to another one.`) : err))
  }).catch(async (e) => {
    await cleanup()
    throw e
  })
  worker.start()
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : config.port
  const purge = setInterval(() => { purgeSessions(db).catch(() => undefined) }, 3_600_000)
  purge.unref()
  const shown = config.host.includes(':') ? `[${config.host}]` : config.host
  io.out(`Agent Register server: http://${shown}:${port}  (database: ${/^postgres/i.test(config.db) ? 'PostgreSQL' : config.db})`)
  io.out(bus.kind === 'postgres'
    ? 'Other server processes on this database are heard through PostgreSQL LISTEN/NOTIFY.'
    : `Other server processes on this database are heard by looking every ${config.pollMs} ms while a stream or webhook is waiting.`)
  if (config.host === '0.0.0.0' || config.host === '::') io.out(`Listening on every interface. It answers to: localhost, ${config.allowedHosts.join(', ')}`)
  if (!config.publicUrl && config.host !== '127.0.0.1' && !/^(localhost|::1)$/.test(config.host)) {
    io.out('Note: AGENT_REGISTER_PUBLIC_URL is not set. Without https in front of it, tokens and cookies cross the network in the clear.')
  }
  return {
    port,
    async close() {
      clearInterval(purge)
      await new Promise<void>((resolve) => { server.close(() => resolve()); (server as { closeAllConnections?: () => void }).closeAllConnections?.() })
      await cleanup()
    },
  }
}

async function withDb<T>(env: Record<string, string | undefined>, fn: (db: Db) => Promise<T>): Promise<T> {
  const db = await openDb(loadDbSpec(env))
  try {
    return await fn(db)
  } finally {
    await db.close()
  }
}

const need = (args: string[], n: number, usage: string): void => {
  if (args.length < n) throw new UsageError(`usage: register-server ${usage}`)
}

async function run(args: string[], env: Record<string, string | undefined>, io: Io): Promise<number> {
  const [cmd, sub, ...rest] = args
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    io.out(USAGE)
    return 0
  }

  if (cmd === 'migrate') {
    const db = await openDb(loadDbSpec(env), { migrate: false })
    try {
      const applied = await migrate(db)
      io.out(applied.length === 0 ? 'The database schema is up to date.' : `Applied migrations: ${applied.join(', ')}.`)
      return 0
    } finally {
      await db.close()
    }
  }

  if (cmd === 'serve') {
    const server = await startServer(loadServerConfig(env), io)
    await new Promise<void>((resolve) => {
      for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { server.close().finally(resolve) })
    })
    return 0
  }

  if (cmd === 'backup') {
    if (!sub || rest.length > 0) throw new UsageError('usage: register-server backup <file>   (or "-" to write to standard output)')
    const toStdout = sub === '-'
    if (toStdout && process.stdout.isTTY) throw new UsageError('A backup is binary. Send it to a file: register-server backup - > backup.arbak')
    const spec = loadDbSpec(env)
    if (!isPostgresUrl(spec) && spec !== ':memory:' && !fs.existsSync(spec)) throw new BackupError(`There is no database file at ${spec}.`)
    const db = await openDb(spec, { migrate: false })
    try {
      const { counts } = await backupTo(db, toStdout ? process.stdout : sub)
      // On standard output the backup itself is the output, so the account of it goes to standard error.
      const say = toStdout ? io.err : io.out
      say(toStdout ? 'Backed up to standard output' : `Backed up to ${path.resolve(sub)}`)
      for (const l of pad(Object.entries(counts).map(([t, n]) => [t, String(n)]))) say(`  ${l}`)
      say('The file holds token hashes and webhook signing secrets. Keep it as private as the database.')
      return 0
    } finally {
      await db.close()
    }
  }

  if (cmd === 'restore') {
    const flags = rest.filter((a) => a.startsWith('-'))
    if (!sub || (sub.startsWith('-') && sub !== '-') || rest.length !== flags.length || flags.some((f) => f !== '--force')) {
      throw new UsageError('usage: register-server restore <file> [--force]   (or "-" to read standard input)')
    }
    if (sub === '-' && process.stdin.isTTY) throw new UsageError('Give the backup on standard input: register-server restore - < backup.arbak')
    const db = await openDb(loadDbSpec(env))
    try {
      const { counts } = await restoreFrom(db, sub === '-' ? process.stdin : sub, { force: flags.length > 0 })
      io.out(sub === '-' ? 'Restored from standard input' : `Restored from ${path.resolve(sub)}`)
      for (const l of pad(Object.entries(counts).map(([t, n]) => [t, String(n)]))) io.out(`  ${l}`)
      io.out('Everyone has to sign in again on the web (sessions are not backed up). Tokens still work.')
      return 0
    } finally {
      await db.close()
    }
  }

  if (cmd === 'user') {
    if (sub === 'add') {
      const name = rest.join(' ')
      if (!name.trim()) throw new UsageError('usage: register-server user add <name>')
      return withDb(env, async (db) => {
        const person = await createPerson(db, name)
        const { token, id } = await addToken(db, person.code, 'first token')
        io.out(`Added ${person.name}`)
        io.out(`  code:      ${person.code}`)
        io.out(`  token id:  ${id}`)
        io.out(`  token:     ${token}`)
        io.out('Copy the token now. It is not stored and cannot be shown again; make another with "token add".')
        return 0
      })
    }
    if (sub === 'list') {
      return withDb(env, async (db) => {
        const people = await listPeople(db)
        if (people.length === 0) io.out('No people yet. Add one with: register-server user add <name>')
        else for (const l of pad([['CODE', 'NAME', 'STATE', 'ADDED'], ...people.map((p) => [p.code, p.name, p.disabled ? 'disabled' : 'active', when(p.createdAt)])])) io.out(l)
        return 0
      })
    }
    if (sub === 'disable') {
      need(rest, 1, 'user disable <code>')
      return withDb(env, async (db) => {
        const p = await disablePerson(db, rest[0]!)
        io.out(`Disabled ${p.name} (${p.code}). Their tokens and sessions no longer work.`)
        return 0
      })
    }
    throw new UsageError('usage: register-server user add <name> | list | disable <code>')
  }

  if (cmd === 'token') {
    if (sub === 'add') {
      need(rest, 1, 'token add <code> [label]')
      return withDb(env, async (db) => {
        const { token, id, person } = await addToken(db, rest[0]!, rest.slice(1).join(' '))
        io.out(`Token for ${person.name} (${person.code})`)
        io.out(`  token id:  ${id}`)
        io.out(`  token:     ${token}`)
        io.out('Copy the token now. It is not stored and cannot be shown again.')
        return 0
      })
    }
    if (sub === 'revoke') {
      need(rest, 1, 'token revoke <token id>')
      return withDb(env, async (db) => {
        if (!(await revokeToken(db, rest[0]!))) throw new PeopleError('unknown_token', `There is no token ${rest[0]}.`)
        io.out(`Revoked ${rest[0]}.`)
        return 0
      })
    }
    if (sub === 'list') {
      return withDb(env, async (db) => {
        const tokens = await listTokens(db, rest[0])
        for (const l of pad([['TOKEN ID', 'PERSON', 'LABEL', 'STATE', 'LAST USED'], ...tokens.map((t) => [t.id, t.code, t.label, t.revoked ? 'revoked' : 'active', when(t.lastUsedAt)])])) io.out(l)
        return 0
      })
    }
    throw new UsageError('usage: register-server token add <code> [label] | revoke <token id> | list [code]')
  }

  if (cmd === 'project') {
    if (sub === 'add') {
      need(rest, 2, 'project add <id> <name>')
      const [id, ...nameWords] = rest
      if (!PROJECT_ID.test(id!)) throw new UsageError('A project ID is lowercase letters, digits and hyphens (1 to 40 characters), for example "web-app".')
      return withDb(env, async (db) => {
        if (!(await createProject(db, id!, nameWords.join(' ')))) throw new Error(`Project ${id} already exists.`)
        io.out(`Added project ${id}. Give people access with: register-server project member add ${id} <code>`)
        return 0
      })
    }
    if (sub === 'list') {
      return withDb(env, async (db) => {
        const rows = await db.all<{ id: string; name: string; rev: number }>('SELECT id, name, rev FROM projects ORDER BY id')
        if (rows.length === 0) io.out('No projects yet. Add one with: register-server project add <id> <name>')
        else {
          const lines: string[][] = [['ID', 'NAME', 'REVISION', 'MEMBERS']]
          for (const r of rows) lines.push([r.id, r.name, String(r.rev), (await listMembers(db, r.id)).map((p) => p.code).join(',') || '-'])
          for (const l of pad(lines)) io.out(l)
        }
        return 0
      })
    }
    if (sub === 'member') {
      const [action, project, code] = rest
      if ((action !== 'add' && action !== 'remove') || !project || !code) throw new UsageError('usage: register-server project member add|remove <project> <code>')
      return withDb(env, async (db) => {
        if (action === 'add') {
          io.out((await addMember(db, project, code)) ? `Added ${code} to ${project}.` : `${code} is already a member of ${project}.`)
        } else {
          io.out((await removeMember(db, project, code)) ? `Removed ${code} from ${project}.` : `${code} was not a member of ${project}.`)
        }
        return 0
      })
    }
    if (sub === 'import') {
      need(rest, 2, 'project import <id> <register folder>')
      const [id, folder] = rest as [string, string]
      if (!PROJECT_ID.test(id)) throw new UsageError('A project ID is lowercase letters, digits and hyphens (1 to 40 characters).')
      // A project's root is accepted too: its .register/ is what is copied.
      const root = path.resolve(folder)
      const inner = path.join(root, '.register')
      const source = !fs.existsSync(path.join(root, 'tasks')) && fs.statSync(inner, { throwIfNoEntry: false })?.isDirectory() ? inner : root
      return withDb(env, async (db) => {
        const n = await importFolder(db, id, source, 'register-server:import')
        io.out(`Imported ${n} files from ${source} into project ${id}.`)
        return 0
      })
    }
    if (sub === 'export') {
      need(rest, 2, 'project export <id> <folder>')
      return withDb(env, async (db) => {
        if (!(await getProject(db, rest[0]!))) throw new Error(`There is no project ${rest[0]}.`)
        const n = await exportToFolder(db, rest[0]!, rest[1]!)
        io.out(`Exported ${n} files from project ${rest[0]} to ${path.resolve(rest[1]!)}.`)
        return 0
      })
    }
    throw new UsageError('usage: register-server project add | list | member add|remove | import | export')
  }

  if (cmd === 'webhook') {
    const allowPrivate = loadAllowPrivate(env)
    if (sub === 'add') {
      const [project, url, ...flags] = rest
      if (!project || !url) throw new UsageError('usage: register-server webhook add <project> <url> [--types a,b] [--card <id>]')
      let types: string[] | undefined
      let card: string | undefined
      for (let i = 0; i < flags.length; i++) {
        const f = flags[i]!
        const eq = f.indexOf('=')
        const name = eq > 0 ? f.slice(0, eq) : f
        const value = eq > 0 ? f.slice(eq + 1) : flags[++i]
        if ((name !== '--types' && name !== '--card') || !value) throw new UsageError('usage: register-server webhook add <project> <url> [--types a,b] [--card <id>]')
        if (name === '--types') types = value.split(',').map((t) => t.trim()).filter(Boolean)
        else card = value
      }
      return withDb(env, async (db) => {
        const w = await addWebhook(db, { project, url, ...(types ? { types } : {}), ...(card ? { card } : {}), createdBy: 'register-server', now: Date.now(), allowPrivate })
        io.out(`Added webhook ${w.id} to project ${w.project}`)
        io.out(`  address:  ${w.url}`)
        io.out(`  events:   ${w.types ? w.types.join(', ') : 'all'}${w.card ? `, card ${w.card} and its subtasks` : ''}`)
        io.out(`  secret:   ${w.secret}`)
        io.out('Copy the secret now. It signs every request and is not shown again. Check it works with: register-server webhook test ' + w.id)
        return 0
      })
    }
    if (sub === 'list') {
      need(rest, 1, 'webhook list <project>')
      return withDb(env, async (db) => {
        const hooks = await listWebhooks(db, rest[0]!)
        if (hooks.length === 0) io.out(`Project ${rest[0]} has no webhooks. Add one with: register-server webhook add ${rest[0]} <url>`)
        else {
          const rows: string[][] = [['ID', 'STATE', 'ADDRESS', 'EVENTS', 'CARD', 'LAST']]
          for (const w of hooks) {
            const [last] = await deliveriesOf(db, w.id, 1, 'tried')
            rows.push([w.id, w.enabled ? 'on' : 'off', w.url, w.types ? w.types.join(',') : 'all', w.card ?? '-',
              last ? `${last.state} ${last.lastStatus ?? last.lastError ?? ''}`.trim() : 'nothing sent'])
          }
          for (const l of pad(rows)) io.out(l)
          for (const w of hooks) if (!w.enabled && w.disabledReason) io.out(`${w.id} is off: ${w.disabledReason}`)
        }
        return 0
      })
    }
    if (sub === 'disable' || sub === 'enable') {
      need(rest, 1, `webhook ${sub} <id>`)
      return withDb(env, async (db) => {
        if (!(await setWebhookEnabled(db, rest[0]!, sub === 'enable'))) throw new WebhookError(`There is no webhook ${rest[0]}.`)
        io.out(sub === 'enable' ? `Turned on ${rest[0]}. Events from now on are sent; ones made while it was off are not.` : `Turned off ${rest[0]}. Nothing more is sent to it.`)
        return 0
      })
    }
    if (sub === 'remove') {
      need(rest, 1, 'webhook remove <id>')
      return withDb(env, async (db) => {
        if (!(await removeWebhook(db, rest[0]!))) throw new WebhookError(`There is no webhook ${rest[0]}.`)
        io.out(`Removed ${rest[0]} and its delivery history.`)
        return 0
      })
    }
    if (sub === 'test') {
      need(rest, 1, 'webhook test <id>')
      return withDb(env, async (db) => {
        const w = await getWebhook(db, rest[0]!)
        if (!w) throw new WebhookError(`There is no webhook ${rest[0]}.`)
        const r = await sendPing(db, createSender({ allowPrivate }), w, Date.now())
        io.out(r.ok ? `Delivered: the receiver answered ${r.status}.` : `Failed: ${r.error ?? 'no answer'}`)
        return r.ok ? 0 : 1
      })
    }
    if (sub === 'deliveries') {
      need(rest, 1, 'webhook deliveries <id>')
      return withDb(env, async (db) => {
        if (!(await getWebhook(db, rest[0]!))) throw new WebhookError(`There is no webhook ${rest[0]}.`)
        const list = await deliveriesOf(db, rest[0]!, 30)
        if (list.length === 0) io.out('Nothing has been queued for this webhook yet.')
        else {
          const rows: string[][] = [['WHEN', 'EVENT', 'STATE', 'TRIES', 'RESULT']]
          for (const d of list) rows.push([when(d.updatedAt), d.eventId === 0 ? 'ping' : String(d.eventId), d.state, String(d.attempts), `${d.lastStatus ?? ''} ${d.lastError ?? ''}`.trim() || '-'])
          for (const l of pad(rows)) io.out(l)
        }
        return 0
      })
    }
    throw new UsageError('usage: register-server webhook add | list | disable | enable | remove | test | deliveries')
  }

  throw new UsageError(`Unknown command "${cmd}". Run "register-server help".`)
}

/** Run one command. Returns the exit code: 0 done, 1 failed, 2 used wrongly. Errors are written to `io.err`, never thrown. */
export async function runCli(args: string[], env: Record<string, string | undefined>, io: Io): Promise<number> {
  try {
    return await run(args, env, io)
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(e.message)
      return 2
    }
    if (e instanceof ConfigError || e instanceof PeopleError || e instanceof WebhookError || e instanceof BackupError) {
      io.err(e.message)
      return 1
    }
    io.err((e as Error).message || String(e))
    return 1
  }
}
