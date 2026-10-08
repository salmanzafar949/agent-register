// The `register` command. `runClient` takes the arguments and the host (environment, folder, where to write, standard
// input) and returns the exit code, so every command can be tested without starting a process.
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { Api, ApiFailure, AuthError, OfflineError } from './api'
import {
  ackInbox, heldCards, inboxLine, nextCard, problemLines, readInbox, refreshCards, refusalText, releaseCard, renderCard, syncAfter, takeCard, watch, whoAmI,
} from './cards'
import { runHook } from './hook'
import { runMcp } from './mcp'
import { EXIT, exitFor, reportJson, reportLines } from './report'
import {
  type Host, NotLinkedError, NotLoggedInError, UsageError, agentName, openSession, serverFor,
} from './session'
import {
  CONFLICTS_DIR, NOTES_FILE, findFolder, freshState, homeDir, loadCredentials, loadState, normalizeServer, readLink, removeCredential, removeLink,
  removeState, saveCredential, saveState, stateId, tokenFor, writeLink,
} from './store'
import { clearConflicts, openConflicts, pendingLocally, sync } from './sync'
import { watchFolder } from './watch'

const USAGE = `register: keeps a project's .register/ folder in step with a team server

Setup
  register login <server url>       store a token (from AGENT_REGISTER_TOKEN, or typed or piped on standard input)
  register logout [--server url] [--all]
  register whoami [--server url]
  register link <project id> [--server url] [--agent name]
                                    make this folder a mirror of a project (run in the project folder)
  register unlink                   stop mirroring; the files stay
  register status                   server, project, who you are, what you hold, what is waiting to be sent

Keeping in step
  register sync [--watch]           pull, push what you changed, pull again. Exit 0 in sync, 3 refused, 4 offline, 5 not linked
  register conflicts [--clear]      what the server refused and has not been read yet

Cards and news (each ends with a sync)
  register next [--tags a,b] [--sprint id]
  register take <id>
  register release <id> [--status "in review"]
  register refresh [<id>]
  register subscribe <id>   |   register unsubscribe <id>
  register inbox [--ack]

For agents
  register hook                     quiet sync, then prints news and refusals; prints nothing when there are none; always exits 0
  register mcp                      an MCP server on standard input and output

Options for most commands: --agent <name>  --dir <folder>  --json  --quiet
The agent name comes from --agent, then AGENT_REGISTER_AGENT, then the name chosen at link time, then "agent".
A lock belongs to the exact <agent>/<your code>, so one tool should always use one name.
Files: tokens in ~/.agent-register/credentials.json (or under AGENT_REGISTER_HOME), mode 0600.
Exit codes: 0 done, 1 failed, 2 used wrongly, 3 refused by the server, 4 server unreachable, 5 not linked.
`

const COMMON = {
  agent: { type: 'string' },
  dir: { type: 'string' },
  json: { type: 'boolean' },
  quiet: { type: 'boolean' },
  server: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const

function parse(args: string[], extra: Record<string, { type: 'string' | 'boolean'; short?: string }> = {}): { values: Record<string, any>; positionals: string[] } {
  try {
    return parseArgs({ args, allowPositionals: true, strict: true, options: { ...COMMON, ...extra } }) as { values: Record<string, any>; positionals: string[] }
  } catch (e) {
    throw new UsageError((e as Error).message)
  }
}

/** Read a token from the environment, or from standard input without echoing it. Never from an argument. */
async function readToken(host: Host): Promise<string> {
  const given = host.env.AGENT_REGISTER_TOKEN?.trim()
  if (given) return given
  const stdin = host.stdin
  if (!stdin) throw new UsageError('Give the token in AGENT_REGISTER_TOKEN, or pipe it in on standard input. It is never taken from an argument, so it does not land in your shell history.')
  if (stdin.isTTY && stdin.setRawMode) {
    host.io.err('Token (it is not shown as you type): ')
    stdin.setRawMode(true)
    stdin.resume()
    try {
      return await new Promise<string>((resolve, reject) => {
        let text = ''
        const onData = (chunk: Buffer) => {
          for (const ch of chunk.toString('utf8')) {
            if (ch === '\r' || ch === '\n') { stdin.removeListener('data', onData); resolve(text.trim()); return }
            if (ch === '\u0003') { stdin.removeListener('data', onData); reject(new UsageError('Cancelled.')); return }
            if (ch === '\u007f' || ch === '\b') text = text.slice(0, -1)
            else text += ch
          }
        }
        stdin.on('data', onData)
      })
    } finally {
      stdin.setRawMode(false)
      stdin.pause()
    }
  }
  const chunks: Buffer[] = []
  for await (const c of stdin) chunks.push(Buffer.from(c))
  const token = Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0]!.trim()
  if (!token) throw new UsageError('No token was given on standard input.')
  return token
}

const isLoopback = (server: string): boolean => /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:|\/|$)/.test(server)

async function login(host: Host, args: string[]): Promise<number> {
  const { positionals } = parse(args)
  if (positionals.length !== 1) throw new UsageError('usage: register login <server url>')
  const server = normalizeServer(positionals[0]!)
  const token = await readToken(host)
  const me = await new Api({ server, token, agent: 'agent' }).json<{ person: { name: string; code: string } }>('GET', '/me')
  saveCredential(homeDir(host.env), server, { token, person: me.person })
  host.io.out(`Logged in to ${server} as ${me.person.name} (code ${me.person.code}). The token is stored in ${path.join(homeDir(host.env), 'credentials.json')} with mode 0600.`)
  if (server.startsWith('http://') && !isLoopback(server)) host.io.out('Note: this address is http, not https. The token crosses the network readable; put the server behind https before real use.')
  return EXIT.ok
}

function logout(host: Host, args: string[]): number {
  const o = parse(args, { all: { type: 'boolean' } })
  const home = homeDir(host.env)
  const known = Object.keys(loadCredentials(home))
  if (o.values.all) {
    for (const s of known) removeCredential(home, s)
    host.io.out(known.length ? `Logged out of ${known.join(', ')}.` : 'You were not logged in to any server.')
    return EXIT.ok
  }
  const folder = findFolder(o.values.dir ?? host.cwd)
  const server = serverFor(host, o.values.server, folder && readLink(folder.reg), known)
  host.io.out(removeCredential(home, server) ? `Logged out of ${server}.` : `You were not logged in to ${server}.`)
  return EXIT.ok
}

async function whoami(host: Host, args: string[]): Promise<number> {
  const o = parse(args)
  const home = homeDir(host.env)
  const folder = findFolder(o.values.dir ?? host.cwd)
  const server = serverFor(host, o.values.server, folder && readLink(folder.reg), Object.keys(loadCredentials(home)))
  const token = tokenFor(host.env, home, server)
  if (!token) throw new NotLoggedInError(`You are not logged in to ${server}. Run \`register login ${server}\`.`)
  const link = folder && readLink(folder.reg)
  const agent = agentName(host, o.values.agent, folder && link ? loadState(home, stateId(folder.reg, link.server, link.project), folder.reg, link).agent : undefined)
  const me = await new Api({ server, token, agent }).json<{ person: { name: string; code: string }; agent: string; by: string }>('GET', '/me')
  if (o.values.json) host.io.out(JSON.stringify({ server, person: me.person, agent: me.agent, by: me.by }))
  else host.io.out(`${me.person.name} (code ${me.person.code}) on ${server}. As an agent you are ${me.by}; a lock belongs to exactly that name.`)
  return EXIT.ok
}

async function link(host: Host, args: string[]): Promise<number> {
  const o = parse(args)
  if (o.positionals.length !== 1) throw new UsageError('usage: register link <project id> [--server <url>] [--agent <name>]')
  const project = o.positionals[0]!
  const home = homeDir(host.env)
  const start = path.resolve(o.values.dir ?? host.cwd)
  const found = findFolder(start)
  const reg = found?.reg ?? path.join(start, '.register')
  const existing = found && readLink(found.reg)
  const server = serverFor(host, o.values.server, existing, Object.keys(loadCredentials(home)))
  const token = tokenFor(host.env, home, server)
  if (!token) throw new NotLoggedInError(`You are not logged in to ${server}. Run \`register login ${server}\` first.`)
  const agent = o.values.agent === undefined ? undefined : agentName(host, o.values.agent, undefined)
  const api = new Api({ server, token, agent: agent ?? 'agent' })
  const [{ projects }, me] = await Promise.all([api.json<{ projects: { id: string }[] }>('GET', '/projects'), api.json<{ person: { code: string } }>('GET', '/me')])
  if (!projects.some((p) => p.id === project)) {
    throw new UsageError(`${project} is not a project you are a member of on ${server}.${projects.length ? ` You are in: ${projects.map((p) => p.id).join(', ')}.` : ' You are not in any project; ask whoever runs the server to add you.'}`)
  }
  fs.mkdirSync(reg, { recursive: true })
  const real = fs.realpathSync(reg)
  const same = existing?.server === server && existing.project === project
  writeLink(real, { server, project })
  const id = stateId(real, server, project)
  const state = same ? loadState(home, id, real, { server, project }) : freshState(real, { server, project })
  if (agent) state.agent = agent
  saveState(home, id, state)
  host.io.out(`${same ? 'Linked again' : 'Linked'} ${real} to project ${project} on ${server}.`)
  host.io.out(`Your code on this server is "${me.person.code}": set \`Initials: ${me.person.code}\` in the project's AGENTS.md.`)
  host.io.out(`The agent name for this folder is "${agent ?? host.env.AGENT_REGISTER_AGENT ?? state.agent ?? 'agent'}"; a lock belongs to the exact <agent>/${me.person.code}, so use one name per tool.`)
  host.io.out('Next: register sync')
  return EXIT.ok
}

function unlink(host: Host, args: string[]): number {
  const o = parse(args)
  const folder = findFolder(o.values.dir ?? host.cwd)
  const l = folder && readLink(folder.reg)
  if (!folder || !l) throw new NotLinkedError('This folder is not linked to a team project.')
  removeLink(folder.reg)
  removeState(homeDir(host.env), stateId(folder.reg, l.server, l.project))
  host.io.out(`Unlinked ${folder.reg} from project ${l.project}. The files were left as they are.`)
  return EXIT.ok
}

async function status(host: Host, args: string[]): Promise<number> {
  const o = parse(args)
  const s = openSession(host, { ...(o.values.agent ? { agent: o.values.agent } : {}), ...(o.values.dir ? { dir: o.values.dir } : {}), timeoutMs: 8000 })
  const state = loadState(s.home, s.id, s.folder.reg, s.link)
  let me: { person: { name: string; code: string }; by: string } | undefined
  let reachable = true
  try {
    me = await whoAmI(s)
  } catch (e) {
    if (e instanceof OfflineError) reachable = false
    else if (!(e instanceof AuthError)) throw e
  }
  const by = me?.by ?? state.identity?.by
  const held = by ? await heldCards(s, by) : []
  const pending = await pendingLocally(s)
  const conflicts = openConflicts(s)
  const queued = [...pending.modified.map((p) => `${p} (changed)`), ...pending.added.map((p) => `${p} (new)`), ...pending.deleted.map((p) => `${p} (deleted)`)]
  if (o.values.json) {
    host.io.out(JSON.stringify({ server: s.link.server, project: s.link.project, reachable, by: by ?? null, revision: state.since, last_sync: state.lastSyncAt ?? null, holding: held, local_changes: pending, open_notes: conflicts.length }))
    return EXIT.ok
  }
  host.io.out(`Server:   ${s.link.server} (${reachable ? 'reachable' : 'cannot be reached'})`)
  host.io.out(`Project:  ${s.link.project}, mirrored in ${s.folder.reg}`)
  host.io.out(`You:      ${me ? `${me.person.name} (${me.person.code}), as ${me.by}` : by ? `as ${by} (not confirmed with the server)` : 'not known yet; run register sync'}`)
  host.io.out(`Revision: ${state.since}${state.lastSyncAt ? `, last synced ${state.lastSyncAt}` : ', never synced'}`)
  host.io.out(`Holding:  ${held.length ? held.join(', ') : 'no card'}`)
  host.io.out(`Waiting to be sent: ${queued.length ? `${queued.length}` : 'nothing'}`)
  for (const q of queued.slice(0, 20)) host.io.out(`  ${q}`)
  host.io.out(`Open notes: ${conflicts.length ? `${conflicts.length} (see .register/${NOTES_FILE})` : 'none'}`)
  return EXIT.ok
}

async function syncCommand(host: Host, args: string[], signal?: AbortSignal): Promise<number> {
  const o = parse(args, { watch: { type: 'boolean' }, interval: { type: 'string' }, 'refresh-every': { type: 'string' }, debounce: { type: 'string' } })
  const s = openSession(host, { ...(o.values.agent ? { agent: o.values.agent } : {}), ...(o.values.dir ? { dir: o.values.dir } : {}) })
  if (o.values.watch) {
    const seconds = (v: string | undefined, name: string): number | undefined => {
      if (v === undefined) return undefined
      const n = Number(v)
      if (!(n > 0)) throw new UsageError(`--${name} is a number of seconds, more than 0.`)
      return n * 1000
    }
    const stop = new AbortController()
    const forward = () => stop.abort()
    signal?.addEventListener('abort', forward, { once: true })
    const onSignal = () => stop.abort()
    process.once('SIGINT', onSignal)
    process.once('SIGTERM', onSignal)
    try {
      const poll = seconds(o.values.interval, 'interval')
      const refresh = seconds(o.values['refresh-every'], 'refresh-every')
      const debounce = seconds(o.values.debounce, 'debounce')
      await watchFolder(s, { quiet: o.values.quiet === true, ...(poll ? { pollMs: poll } : {}), ...(refresh ? { refreshMs: refresh } : {}), ...(debounce ? { debounceMs: debounce } : {}) }, stop.signal)
    } catch (e) {
      if (e instanceof AuthError) { host.io.err(e.message); return EXIT.failed }
      throw e
    } finally {
      process.removeListener('SIGINT', onSignal)
      process.removeListener('SIGTERM', onSignal)
      signal?.removeEventListener('abort', forward)
    }
    return EXIT.ok
  }
  const report = await sync(s)
  if (o.values.json) host.io.out(JSON.stringify(reportJson(report)))
  else if (o.values.quiet) {
    for (const x of [...report.refusals, ...report.unpushed]) host.io.err(`register: ${x.message}`)
    if (report.status === 'error') host.io.err(`register: ${report.message}`)
  } else for (const l of reportLines(report)) (report.status === 'error' ? host.io.err : host.io.out)(l)
  return exitFor(report)
}

async function cardCommand(host: Host, which: string, args: string[]): Promise<number> {
  const o = parse(args, { tags: { type: 'string' }, sprint: { type: 'string' }, status: { type: 'string' }, ack: { type: 'boolean' } })
  const s = openSession(host, { ...(o.values.agent ? { agent: o.values.agent } : {}), ...(o.values.dir ? { dir: o.values.dir } : {}) })
  const id = o.positionals[0]
  const needId = (): string => {
    if (!id || o.positionals.length !== 1) throw new UsageError(`usage: register ${which} <card id>`)
    return id
  }
  const emit = (lines: string[], json: unknown) => { if (o.values.json) host.io.out(JSON.stringify(json)); else for (const l of lines) host.io.out(l) }
  switch (which) {
    case 'next': {
      const r = await nextCard(s, { ...(o.values.tags ? { tags: (o.values.tags as string).split(',').map((t: string) => t.trim()).filter(Boolean) } : {}), ...(o.values.sprint ? { sprint: o.values.sprint } : {}) })
      emit([...renderCard('Took', r), ...problemLines(r.sync)], { card: r.card, rules: r.rules, sync: reportJson(r.sync) })
      return r.sync.status === 'offline' ? EXIT.offline : EXIT.ok
    }
    case 'take': {
      const r = await takeCard(s, needId())
      emit([...renderCard('Took', r), ...problemLines(r.sync)], { card: r.card, rules: r.rules, sync: reportJson(r.sync) })
      return EXIT.ok
    }
    case 'release': {
      const r = await releaseCard(s, needId(), o.values.status)
      emit(r.card ? [`Released ${r.card.id}; its status is ${r.card.status}.`, ...r.notes, ...reportLines(r.sync).slice(1)] : reportLines(r.sync), { card: r.card, sync: reportJson(r.sync) })
      return r.sync.status === 'offline' ? EXIT.offline : EXIT.ok
    }
    case 'refresh': {
      const r = await refreshCards(s, id)
      emit([r.refreshed.length ? `Refreshed the lock on ${r.refreshed.join(', ')}.` : 'You hold no card, so there was nothing to refresh.', ...r.notes], r)
      return EXIT.ok
    }
    case 'subscribe':
    case 'unsubscribe': {
      const r = await watch(s, needId(), which === 'subscribe')
      emit([which === 'subscribe' ? `You are now watching ${id}.` : r.was ? `You are no longer watching ${id}.` : `You were not watching ${id}.`], { card: id, subscribed: which === 'subscribe' })
      return EXIT.ok
    }
    default: { // inbox
      const inbox = await readInbox(s)
      if (o.values.ack) await ackInbox(s, inbox.ack_through)
      const problems = await syncAfter(s)
      if (o.values.json) host.io.out(JSON.stringify({ ...inbox, acknowledged: o.values.ack === true }))
      else for (const l of [...(inbox.events.length ? [...inbox.events.map(inboxLine), ...(inbox.more ? ['(more are waiting; run again)'] : [])] : ['No changes on the cards you watch.']), ...problems]) host.io.out(l)
      return EXIT.ok
    }
  }
}

async function conflictsCommand(host: Host, args: string[]): Promise<number> {
  const o = parse(args, { clear: { type: 'boolean' } })
  const s = openSession(host, { ...(o.values.dir ? { dir: o.values.dir } : {}) })
  if (o.values.clear) {
    const n = await clearConflicts(s)
    host.io.out(n ? `Cleared ${n} note${n === 1 ? '' : 's'}. What was attempted is still saved under .register/${CONFLICTS_DIR}/.` : 'There were no notes.')
    return EXIT.ok
  }
  const list = openConflicts(s)
  if (o.values.json) host.io.out(JSON.stringify(list))
  else if (!list.length) host.io.out('No open notes.')
  else for (const c of list) host.io.out(`${c.kind === 'unpushed' ? 'Not sent' : 'Refused'}: ${c.message}${c.saved ? ` (your version: .register/${c.saved})` : ''}`)
  return EXIT.ok
}

/** Run one command. Returns the exit code. */
export async function runClient(args: string[], host: Host, signal?: AbortSignal): Promise<number> {
  const [cmd, ...rest] = args
  try {
    if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
      host.io.out(USAGE)
      return cmd ? EXIT.ok : EXIT.usage
    }
    if (rest.includes('--help') || rest.includes('-h')) {
      host.io.out(USAGE)
      return EXIT.ok
    }
    switch (cmd) {
      case 'login': return await login(host, rest)
      case 'logout': return logout(host, rest)
      case 'whoami': return await whoami(host, rest)
      case 'link': return await link(host, rest)
      case 'unlink': return unlink(host, rest)
      case 'status': return await status(host, rest)
      case 'sync': return await syncCommand(host, rest, signal)
      case 'conflicts': return await conflictsCommand(host, rest)
      case 'next': case 'take': case 'release': case 'refresh': case 'subscribe': case 'unsubscribe': case 'inbox':
        return await cardCommand(host, cmd, rest)
      case 'hook': {
        const o = parse(rest)
        return await runHook(host, { ...(o.values.agent ? { agent: o.values.agent } : {}), ...(o.values.dir ? { dir: o.values.dir } : {}) })
      }
      case 'mcp': {
        const o = parse(rest)
        if (!host.stdin) throw new UsageError('register mcp reads standard input.')
        await runMcp(host, { ...(o.values.agent ? { agent: o.values.agent } : {}), ...(o.values.dir ? { dir: o.values.dir } : {}) }, host.stdin, (line) => process.stdout.write(`${line}\n`))
        return EXIT.ok
      }
      default:
        host.io.err(`register: unknown command "${cmd}". Run \`register help\`.`)
        return EXIT.usage
    }
  } catch (e) {
    return fail(e, host)
  }
}

function fail(e: unknown, host: Host): number {
  if (e instanceof UsageError) { host.io.err(`register: ${e.message}`); return EXIT.usage }
  if (e instanceof NotLinkedError) { host.io.err(`register: ${e.message}`); return EXIT.notLinked }
  if (e instanceof NotLoggedInError) { host.io.err(`register: ${e.message}`); return EXIT.failed }
  if (e instanceof OfflineError) { host.io.err(`register: ${e.message} Nothing was changed here.`); return EXIT.offline }
  if (e instanceof AuthError) { host.io.err(`register: ${e.message}`); return EXIT.failed }
  const refusal = refusalText(e)
  if (refusal) { host.io.err(`register: ${refusal}`); return EXIT.refused }
  if (e instanceof ApiFailure) { host.io.err(`register: ${e.message} (${e.code})`); return EXIT.failed }
  host.io.err(`register: ${(e as Error).message}`)
  return EXIT.failed
}
