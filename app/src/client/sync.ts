// `register sync`: make `.register/` an exact, current mirror of the project on the team server.
//
// One run, in order, with the folder's lock held:
//
//   1. pull       ask for changes since the last revision seen and write them into the folder;
//   2. find       compare each local file with the hash it is based on (the new, the changed, the deleted);
//   3. push       send local changes, one batch per card, translating what a file-only agent did into card
//                 operations (take, release, refresh) -- see claims.ts. Index files and history are never sent;
//   4. pull       again, because one accepted write also changes index and history files on the server;
//   5. restore    put back any generated file (index, history) that was edited by hand;
//   6. settle     write the refusals down: `.register/.conflicts/` for what was attempted, `.register/SYNC-NOTES.md`
//                 for a summary an agent reads.
//
// Nothing here is lost when the server cannot be reached: the first thing a run does is ask who it is, and if that
// fails the run ends before it has touched a file. Anything that fails later leaves the local files as they were and
// the state as it was last saved; the next run starts from there, and a write that went through is recognised
// because the server's copy then has the same hash as the local one.
import fs from 'node:fs'
import { type Folder, type Link, type State, type Conflict, type FileBase, CONFLICTS_DIR, NOTES_FILE, acquireLock, loadState, saveState, stateId } from './store'
import { classifyPath, taskNameParts } from '../core/cards'
import { hashOf, parseDoc, str } from '../core/parse'
import { Api, ApiFailure, AuthError, OfflineError } from './api'
import { type ClaimPlan, asNewCard, claimOf, planClaim, rebaseAfterTake, takeoverLines, withClaim, withNotes } from './claims'
import { badCardName, explain, wrongInitials } from './explain'
import { Mirror, hashBytes, isGenerated, isLocalOnly, isPushable } from './mirror'
import { TASK_STATUSES } from '../core/register'

export interface Context {
  home: string
  folder: Folder
  link: Link
  api: Api
}

export interface Refusal { path: string; card: string; code: string; message: string; saved?: string }

export interface SyncReport {
  status: 'in-sync' | 'refused' | 'offline' | 'error'
  /** For `offline` and `error`: what happened. */
  message?: string
  server: string
  project: string
  by?: string
  /** The project revision after the last pull. */
  rev: number
  pulled: string[]
  removed: string[]
  pushed: string[]
  /** Card operations done for the agent: "took T-...". */
  actions: string[]
  refusals: Refusal[]
  /** New task files that were left where they are, not sent. */
  unpushed: Refusal[]
  /** Generated files (index, history) put back after a hand edit. Counted, never shown as a problem. */
  restoredGenerated: number
  /** True when another sync of this folder held the lock for the whole wait, so nothing was done. */
  busy?: boolean
}

export interface SyncOptions {
  /** How long to wait for another sync of this folder to finish. Default 30 seconds. */
  lockWaitMs?: number
  now?: () => number
}

const IDENTITY_TTL_MS = 10 * 60_000
const CONFLICT_TTL_MS = 24 * 3_600_000
const NOTES_MARK = '<!-- written by register sync; delete this file once you have read it -->'

const enc = (path: string): string => path.split('/').map(encodeURIComponent).join('/')
const text = (b: Uint8Array): string => Buffer.from(b).toString('utf8')

/** Syncs of one folder inside this process wait for each other; the lock file keeps other processes apart. */
const chains = new Map<string, Promise<unknown>>()
function inProcess<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).then(fn, fn)
  chains.set(key, run.catch(() => undefined))
  return run
}

export async function sync(ctx: Context, opts: SyncOptions = {}): Promise<SyncReport> {
  const id = stateId(ctx.folder.reg, ctx.link.server, ctx.link.project)
  return inProcess(id, async () => {
    const release = await acquireLock(ctx.home, id, opts.lockWaitMs ?? 30_000)
    const empty = emptyReport(ctx)
    if (!release) return { ...empty, status: 'error', busy: true, message: 'Another sync of this folder is still running.' }
    try {
      const st = loadState(ctx.home, id, ctx.folder.reg, ctx.link)
      const run = new Run(ctx, st, opts, empty)
      try {
        await run.go()
      } catch (e) {
        run.fail(e)
      } finally {
        saveState(ctx.home, id, st)
      }
      return run.report
    } finally {
      release()
    }
  })
}

const emptyReport = (ctx: Context): SyncReport => ({
  status: 'in-sync', server: ctx.link.server, project: ctx.link.project, rev: 0, pulled: [], removed: [], pushed: [], actions: [], refusals: [], unpushed: [], restoredGenerated: 0,
})

interface LocalChange {
  path: string
  op: 'put' | 'delete'
  bytes?: Uint8Array
  base?: FileBase
  isNew: boolean
}

interface Pending { change: LocalChange; bytes?: Uint8Array; ifRev: number }
interface Srv { path: string; bytes: Uint8Array; rev: number; hash: string; at: number }

class Run {
  private readonly mirror: Mirror
  private readonly api: Api
  private who = { by: '', code: '', agent: '' }
  private diverged = new Map<string, { rev: number; hash: string }>()
  private mutated = false
  private readonly cleared = new Set<string>()
  private readonly stamp: string
  private readonly p: string
  private readonly announced = new Set<string>()

  constructor(private readonly ctx: Context, private readonly st: State, private readonly opts: SyncOptions, readonly report: SyncReport) {
    this.mirror = new Mirror(ctx.folder.reg)
    this.api = ctx.api
    this.p = `/p/${encodeURIComponent(ctx.link.project)}`
    this.stamp = new Date((opts.now ?? Date.now)()).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  }

  fail(e: unknown): void {
    if (e instanceof OfflineError) Object.assign(this.report, { status: 'offline', message: e.message })
    else if (e instanceof AuthError) { this.st.identity = undefined; Object.assign(this.report, { status: 'error', message: e.message }) }
    else if (e instanceof ApiFailure) Object.assign(this.report, { status: 'error', message: `${e.message} (${e.code})` })
    else Object.assign(this.report, { status: 'error', message: `Unexpected failure: ${(e as Error).message}` })
  }

  async go(): Promise<void> {
    this.who = await this.identity()
    this.report.by = this.who.by
    this.acknowledgeNotes()
    await this.pull()
    await this.forgetStaleNames()
    await this.pushAll(await this.localChanges())
    if (this.mutated) await this.pull()
    await this.restoreGenerated()
    await this.forgetStaleNames()
    this.settle()
    this.st.lastSyncAt = new Date((this.opts.now ?? Date.now)()).toISOString()
    this.report.status = this.report.refusals.length + this.report.unpushed.length > 0 ? 'refused' : 'in-sync'
  }

  // Who am I ------------------------------------------------------------------------------------------------

  private async identity(): Promise<{ by: string; code: string; agent: string }> {
    const now = (this.opts.now ?? Date.now)()
    const c = this.st.identity
    if (c && c.agent === this.api.agent && c.token === this.api.fingerprint() && now - c.checkedAt < IDENTITY_TTL_MS) return c
    const me = await this.api.json<{ person: { name: string; code: string }; agent: string; by: string }>('GET', '/me')
    this.st.identity = { by: me.by, agent: me.agent, code: me.person.code, name: me.person.name, checkedAt: now, token: this.api.fingerprint() }
    return this.st.identity
  }

  // One name per card -----------------------------------------------------------------------------------------

  /** The agent name this folder uses for a card: the one it took it with, or the session's. */
  private nameFor(card: string): string {
    return (card && this.st.names[card]) || this.api.agent
  }

  /** `<agent>/<code>` for a card: the exact name the server keys the lock on. */
  private byFor(card: string): string {
    return `${this.nameFor(card)}/${this.who.code}`
  }

  /** The connection to use for a card. When the folder took it under another name than the session's, that name is used, and said once. */
  private apiFor(card: string): Api {
    const name = card ? this.st.names[card] : undefined
    if (!name || name === this.api.agent) return this.api
    if (!this.announced.has(card)) {
      this.announced.add(card)
      this.report.actions.push(`using the name ${name} for ${card}, because this folder took it under that name`)
    }
    return this.api.as(name)
  }

  /** A name that no longer holds its card (released, taken over, finished by the board) is forgotten. */
  private async forgetStaleNames(): Promise<void> {
    for (const [card, name] of Object.entries(this.st.names)) {
      try {
        const file = Object.keys(this.st.files).find((f) => f.startsWith(`tasks/${card}-`) || f === `tasks/${card}.md`)
        if (!file) continue
        const srv = await this.getFile(file)
        if (!srv || claimOf(parseDoc(text(srv.bytes)).data).by !== `${name}/${this.who.code}`) delete this.st.names[card]
      } catch {
        // Offline or refused: the name stays until a later run can see.
      }
    }
  }

  private subject(path: string, card: string): { path: string; card: string; code: string } {
    return { path, card, code: this.who.code }
  }

  // Pull ----------------------------------------------------------------------------------------------------

  private async pull(): Promise<void> {
    const { st, mirror } = this
    this.diverged = new Map()
    for (;;) {
      const page = await this.api.json<{ project_rev: number; changes: { path: string; rev: number; deleted: boolean; hash?: string; size?: number; at: number }[]; more: boolean; next_since: number }>(
        'GET', `${this.p}/changes?since=${st.since}&limit=1000`)
      const want: string[] = []
      for (const c of page.changes) {
        if (isLocalOnly(c.path)) continue
        const base = st.files[c.path]
        const seen = await mirror.stat(c.path)
        if (c.deleted) {
          if (seen) {
            const modified = !base || (await mirror.hash(c.path, seen, base)) !== base.hash
            // A file changed here and removed there is kept, and goes back up as a new file.
            if (isGenerated(c.path) || !modified) { await mirror.remove(c.path); this.report.removed.push(c.path) }
          }
          delete st.files[c.path]
          continue
        }
        if (!seen) { want.push(c.path); continue }
        const hash = await mirror.hash(c.path, seen, base)
        if (hash === c.hash) {
          const now = await mirror.touch(c.path, c.at)
          st.files[c.path] = { rev: c.rev, hash: c.hash!, size: now.size, mtimeMs: now.mtimeMs }
          continue
        }
        const modified = !base || hash !== base.hash
        if (isGenerated(c.path) || !modified) want.push(c.path)
        else this.diverged.set(c.path, { rev: c.rev, hash: c.hash! })
      }
      if (want.length) await this.fetchInto(want, true)
      st.since = Math.max(st.since, page.next_since)
      this.report.rev = page.project_rev
      if (!page.more) break
    }
  }

  /** Read these paths from the server and write them here, with the server's modified time. */
  private async fetchInto(paths: string[], count: boolean): Promise<void> {
    let queue = [...new Set(paths)]
    while (queue.length) {
      const asked = queue.slice(0, 100)
      const res = await this.api.json<{ files: { path: string; rev: number; hash: string; size: number; at: number; content_base64: string }[]; missing: string[]; next: string[] | null }>(
        'POST', `${this.p}/files:read`, { paths: asked })
      for (const f of res.files) {
        const seen = await this.mirror.write(f.path, Buffer.from(f.content_base64, 'base64'), f.at)
        this.st.files[f.path] = { rev: f.rev, hash: f.hash, size: seen.size, mtimeMs: seen.mtimeMs }
        if (count) this.report.pulled.push(f.path)
      }
      queue = [...(res.next ?? []), ...queue.slice(100)]
    }
  }

  // What changed here ---------------------------------------------------------------------------------------

  private async localChanges(): Promise<LocalChange[]> {
    const { st, mirror } = this
    const seen = await mirror.scan()
    const out: LocalChange[] = []
    for (const [path, s] of seen) {
      if (!isPushable(path)) continue
      const base = st.files[path]
      const hash = await mirror.hash(path, s, base)
      if (base && hash === base.hash) {
        // Touched, not changed: the server's time is the one that counts.
        if (Math.abs(s.mtimeMs - base.mtimeMs) > 1) base.mtimeMs = (await mirror.touch(path, base.mtimeMs)).mtimeMs
        continue
      }
      const bytes = await mirror.read(path)
      if (bytes) out.push({ path, op: 'put', bytes, ...(base ? { base } : {}), isNew: !base })
    }
    for (const [path, base] of Object.entries(st.files)) {
      if (isPushable(path) && !seen.has(path)) out.push({ path, op: 'delete', base, isNew: false })
    }
    return out
  }

  // Push ----------------------------------------------------------------------------------------------------

  private async pushAll(changes: LocalChange[]): Promise<void> {
    // One group per card: its task file, its memory file and its artifacts. Others are alone.
    const groups = new Map<string, LocalChange[]>()
    for (const c of changes) {
      const k = classifyPath(c.path)
      let key = c.path
      if (k.kind === 'task' || k.kind === 'memory') key = `card:${taskNameParts(k.name!)?.id ?? k.name}`
      else if (k.kind === 'artifact') { const owner = c.path.split('/')[1]!; key = c.path.split('/').length > 2 ? `card:${taskNameParts(owner)?.id ?? owner}` : c.path }
      groups.set(key, [...(groups.get(key) ?? []), c])
    }
    // Groups with a task file first, parents before their subtasks; then notes and artifacts that only add to a card.
    const hasTask = (g: LocalChange[]) => g.some((c) => classifyPath(c.path).kind === 'task')
    const ordered = [...groups.entries()].sort(([ka, a], [kb, b]) => Number(hasTask(b)) - Number(hasTask(a)) || ka.length - kb.length || (ka < kb ? -1 : 1))
    for (const [key, g] of ordered) await this.pushGroup(key.startsWith('card:') ? key.slice(5) : '', g)
  }

  private cardOf(path: string): string {
    const k = classifyPath(path)
    if (k.kind === 'task' || k.kind === 'memory') return taskNameParts(k.name!)?.id ?? k.name!
    if (k.kind === 'artifact') return path.split('/')[1] ?? ''
    return k.name ?? path
  }

  private async pushGroup(card: string, g: LocalChange[]): Promise<unknown> {
    if (g.some((c) => this.diverged.has(c.path))) {
      const why = await this.divergedWhy(g, card)
      for (const c of g) await this.refuseLocally(c, 'conflict', why(c), card)
      return
    }
    const task = g.find((c) => classifyPath(c.path).kind === 'task')
    const rest = g.filter((c) => c !== task)
    if (!task && card && rest.some((c) => c.op === 'put' && classifyPath(c.path).kind === 'memory')) {
      if ((await this.pushMemoryOnly(card, rest)) !== 'held') return
    }
    if (!task || task.op === 'delete') return this.execute(g.map((c) => ({ change: c, bytes: c.bytes, ifRev: c.base?.rev ?? 0 })), card)
    if (task.isNew) return this.pushNewCard(card, task, rest)
    return this.pushExisting(card, task, rest)
  }

  /** Why a file changed both here and there cannot be sent. */
  private async divergedWhy(g: LocalChange[], card: string): Promise<(c: LocalChange) => string> {
    const task = g.find((c) => classifyPath(c.path).kind === 'task')
    let extra = ''
    if (task) {
      const srv = await this.getFile(task.path)
      const holder = srv ? claimOf(parseDoc(text(srv.bytes)).data).by : ''
      if (holder && holder !== this.byFor(card)) extra = ` It is now held by ${holder}.`
    }
    return (c) => {
      if (!this.diverged.has(c.path)) return `${c.path} was not sent, because ${task ? task.path : 'a file of the same card'} changed on the server while you were changing it here.${extra}`
      return c.base
        ? `${c.path} was changed on the server while you were changing it here, so your version was not applied.${extra} Read the file again, then repeat your edit if it still applies.`
        : `${c.path} was here before this folder was first synced and differs from the server's copy. The server's copy is now in place.${extra}`
    }
  }

  private async pushNewCard(card: string, task: LocalChange, rest: LocalChange[]): Promise<unknown> {
    const name = task.path.slice(task.path.lastIndexOf('/') + 1, -3)
    const parts = taskNameParts(name)
    const L = parseDoc(text(task.bytes!))
    const problem = !parts ? badCardName(task.path, this.who.code) : !parts.parent && parts.code !== this.who.code ? wrongInitials(task.path, parts.id, parts.code, this.who.code) : ''
    if (problem) {
      for (const c of [task, ...rest]) this.report.unpushed.push({ path: c.path, card: parts?.id ?? card, code: 'unpushed', message: c === task ? problem : `${c.path} belongs to a card that has not been sent to the server yet (see ${task.path}).` })
      return
    }
    const claimed = !L.error && (str(L.data.claimed_by) !== '' || str(L.data.claimed_at) !== '')
    const created = claimed ? Buffer.from(asNewCard(text(task.bytes!))) : task.bytes!
    const made = await this.execute([{ change: task, bytes: created, ifRev: 0 }], card)
    if (!made) {
      for (const c of rest) await this.refuseLocally(c, 'card_not_found', `${c.path} belongs to ${card}, which the server did not accept, so it was not sent.`, card)
      return
    }
    if (!claimed) return this.execute(rest.map((c) => ({ change: c, bytes: c.bytes, ifRev: c.base?.rev ?? 0 })), card)
    // A new card the agent already marked as its own: create it open and unheld, then take it, then send the rest.
    const before = await this.getFile(task.path)
    if (!(await this.takeFor(card, task))) return
    const after = await this.getFile(task.path)
    if (!before || !after) return
    const desired = rebaseAfterTake(text(task.bytes!), parseDoc(text(before.bytes)).data, parseDoc(text(after.bytes)).data, L.data)
    await this.applyCard(card, task, rest, after, desired, undefined)
  }

  private async pushExisting(card: string, task: LocalChange, rest: LocalChange[]): Promise<void> {
    const srv = await this.getFile(task.path)
    if (!srv || srv.rev !== task.base!.rev) {
      for (const c of [task, ...rest]) await this.refuseLocally(c, 'conflict', `${c.path} was changed on the server while you were changing it here, so your version was not applied. Read the file again, then repeat your edit if it still applies.`, card)
      return
    }
    const L = parseDoc(text(task.bytes!))
    const S = parseDoc(text(srv.bytes))
    if (L.error || S.error) return this.applyCard(card, task, rest, srv, text(task.bytes!), undefined, true)
    const plan: ClaimPlan = planClaim(claimOf(S.data), claimOf(L.data), this.byFor(card))
    // Work on a card nobody holds, by an agent that never told the server it had taken it: do what it meant.
    const free = claimOf(S.data).by !== this.byFor(card) && !claimOf(L.data).by && (plan.kind === 'plain' || (plan.kind === 'normalize' && !plan.refresh))
    if (free && (await this.takeSendRelease(card, task, rest, srv, L.data)) !== 'held') return
    switch (plan.kind) {
      case 'plain':
        return this.applyCard(card, task, rest, srv, text(task.bytes!), undefined)
      case 'normalize':
        return this.applyCard(card, task, rest, srv, withClaim(text(task.bytes!), claimOf(S.data)), plan.refresh ? 'refresh' : undefined)
      case 'release': {
        const status = str(L.data.status)
        return this.applyCard(card, task, rest, srv, withClaim(text(task.bytes!), claimOf(S.data)), { release: TASK_STATUSES.includes(status) ? status : undefined })
      }
      case 'take': {
        const took = await this.takeFor(card, task)
        if (!took) { for (const c of rest) await this.refuseLocally(c, 'held', `${c.path} was not sent: ${card} could not be taken (see ${task.path}).`, card); return }
        const after = await this.getFile(task.path)
        if (!after) return
        return this.applyCard(card, task, rest, after, rebaseAfterTake(text(task.bytes!), S.data, parseDoc(text(after.bytes)).data, L.data), undefined)
      }
    }
  }

  /** Ask the server to take a card for the caller. Resolves true, or the refusal; the name used is remembered. */
  private async tryTake(card: string): Promise<true | ApiFailure> {
    try {
      await this.apiFor(card).json('POST', `${this.p}/cards/${encodeURIComponent(card)}/take`)
      this.st.names[card] = this.nameFor(card)
      this.mutated = true
      return true
    } catch (e) {
      if (!(e instanceof ApiFailure) || e.status >= 500) throw e
      return e
    }
  }

  /** Take a card for the caller. On a refusal, the task file is restored and the refusal recorded; returns false. */
  private async takeFor(card: string, task: LocalChange): Promise<boolean> {
    const took = await this.tryTake(card)
    if (took === true) {
      this.report.actions.push(`took ${card} for ${this.byFor(card)}`)
      return true
    }
    await this.refuseWith(task, took.code, explain(took, this.subject(task.path, card)), card)
    return false
  }

  /**
   * Honest work on a card nobody holds: the agent changed the card's files without ever taking it (or took it in the file,
   * did the work and gave it up before the first sync). Take the card, send the changes with the claim as the server now
   * has it, then release it, so that what the agent meant is what the server holds. `task` is undefined when only the
   * memory changed. Returns `held` when someone else holds the card (nothing was done, and the changes go the plain way,
   * where the server refuses them and says who holds it), `refused` when the card cannot be taken (done, blocked through
   * its parent, malformed), and `done` otherwise.
   */
  private async takeSendRelease(card: string, task: LocalChange | undefined, rest: LocalChange[], srv: Srv, L: Record<string, unknown> | undefined): Promise<'held' | 'refused' | 'done'> {
    const memories = rest.filter((c) => c.op === 'put' && classifyPath(c.path).kind === 'memory')
    const beforeMemory = new Map<string, Srv | undefined>()
    for (const m of memories) beforeMemory.set(m.path, await this.getFile(m.path))
    const took = await this.tryTake(card)
    if (took !== true) {
      if (took.code === 'held') return 'held'
      for (const c of [...(task ? [task] : []), ...rest]) await this.refuseWith(c, took.code, `${explain(took, this.subject(c.path, card))} Your change to ${c.path} was not sent.`, card)
      return 'refused'
    }
    const refused = this.report.refusals.length
    const after = await this.getFile(srv.path)
    const was = parseDoc(text(srv.bytes)).data
    // A takeover of an expired lock puts a line in the memory file; the agent's version gets the line instead of clashing with it.
    const overrides = new Map<string, { bytes: Uint8Array; ifRev: number }>()
    for (const m of memories) {
      const now = await this.getFile(m.path)
      const before = beforeMemory.get(m.path)
      if (!now || now.rev === (m.base?.rev ?? 0) || (before?.rev ?? 0) !== (m.base?.rev ?? 0)) continue
      const mine = text(m.bytes!)
      const notes = takeoverLines(text(now.bytes)).filter((l) => !mine.includes(l))
      overrides.set(m.path, { bytes: notes.length ? Buffer.from(withNotes(mine, notes)) : m.bytes!, ifRev: now.rev })
    }
    const status = task && L ? str(L.status) : str(was.status)
    const release = { release: TASK_STATUSES.includes(status) ? status : undefined }
    if (task && after) {
      await this.applyCard(card, task, rest, after, withClaim(text(task.bytes!), claimOf(parseDoc(text(after.bytes)).data)), release, false, overrides, true)
    } else {
      const ops: Pending[] = rest.map((c) => ({ change: c, bytes: overrides.get(c.path)?.bytes ?? c.bytes, ifRev: overrides.get(c.path)?.ifRev ?? c.base?.rev ?? 0 }))
      await this.execute(ops, card)
      try {
        await this.apiFor(card).json('POST', `${this.p}/cards/${encodeURIComponent(card)}/release`, release.release ? { status: release.release } : {})
        delete this.st.names[card]
      } catch (e) {
        if (!(e instanceof ApiFailure) || e.status >= 500) throw e
        this.report.refusals.push({ path: srv.path, card, code: e.code, message: explain(e, this.subject(srv.path, card)) })
      }
    }
    const clean = this.report.refusals.length === refused
    this.report.actions.push(clean ? `took ${card}, sent your changes and released it` : `took ${card} for ${this.byFor(card)}; some of your changes were refused (see below)`)
    return 'done'
  }

  /** Only the memory changed, and the card is free: the same, with the card's task file as the server has it. */
  private async pushMemoryOnly(card: string, rest: LocalChange[]): Promise<'held' | 'refused' | 'done'> {
    const file = Object.keys(this.st.files).find((f) => f.startsWith(`tasks/${card}-`) || f === `tasks/${card}.md`)
    const srv = file ? await this.getFile(file) : undefined
    if (!file || !srv) return 'held'
    const S = parseDoc(text(srv.bytes))
    if (S.error || claimOf(S.data).by === this.byFor(card)) return 'held'
    return this.takeSendRelease(card, undefined, rest, { ...srv, path: file }, undefined)
  }

  /**
   * Send a card's task file (as `desired`, to replace the server's `srv`) with the rest of its group, then do `after`:
   * release the card (with the status the file now has) or refresh its lock.
   */
  private async applyCard(card: string, task: LocalChange, rest: LocalChange[], srv: Srv, desired: string, after: 'refresh' | { release: string | undefined } | undefined, raw = false, overrides?: Map<string, { bytes: Uint8Array; ifRev: number }>, quiet = false): Promise<void> {
    const ops: Pending[] = []
    const desiredBytes = Buffer.from(desired)
    if (hashBytes(desiredBytes) !== srv.hash || raw) ops.push({ change: task, bytes: desiredBytes, ifRev: srv.rev })
    else await this.adopt(task, srv)
    for (const c of rest) ops.push({ change: c, bytes: overrides?.get(c.path)?.bytes ?? c.bytes, ifRev: overrides?.get(c.path)?.ifRev ?? c.base?.rev ?? 0 })
    const refused = this.report.refusals.length
    if (ops.length) await this.execute(ops, card)
    const taskRefused = this.report.refusals.slice(refused).some((r) => r.path === task.path)
    if (taskRefused || !after) return
    try {
      if (after === 'refresh') {
        await this.apiFor(card).json('POST', `${this.p}/cards/${encodeURIComponent(card)}/refresh`)
        this.report.actions.push(`refreshed the lock on ${card}`)
      } else {
        await this.apiFor(card).json('POST', `${this.p}/cards/${encodeURIComponent(card)}/release`, after.release ? { status: after.release } : {})
        delete this.st.names[card]
        if (!quiet) this.report.actions.push(`released ${card}`)
      }
      this.mutated = true
    } catch (e) {
      if (!(e instanceof ApiFailure) || e.status >= 500) throw e
      // The file the agent left says "released"; the server still says "held". Put the server's version back.
      await this.refuseWith(task, e.code, explain(e, this.subject(task.path, card)), card)
    }
  }

  /** The local task file differs from the server's only in ways the translation undid: make it the server's. */
  private async adopt(c: LocalChange, srv: Srv): Promise<void> {
    const now = await this.mirror.read(c.path)
    if (now && c.bytes && hashBytes(now) === hashBytes(c.bytes)) await this.mirror.write(c.path, srv.bytes, srv.at)
    const seen = (await this.mirror.stat(c.path))!
    this.st.files[c.path] = { rev: srv.rev, hash: srv.hash, size: seen.size, mtimeMs: seen.mtimeMs }
  }

  /**
   * Send these as one batch. Resolves true when all were accepted. If the batch is refused and holds more than one
   * operation, each is tried alone, so that an acceptable part is not lost with a refused one.
   */
  private async execute(ops: Pending[], card: string): Promise<boolean> {
    if (ops.length === 0) return true
    const sent = await this.batch(ops, card)
    if (sent === true) return true
    if (ops.length === 1) { await this.refuseFrom(ops[0]!, sent, card); return false }
    let all = true
    for (const op of ops) {
      const one = await this.batch([op], card)
      if (one !== true) { await this.refuseFrom(op, one, card); all = false }
    }
    return all
  }

  private async batch(ops: Pending[], card: string): Promise<true | ApiFailure> {
    try {
      const res = await this.apiFor(card).json<{ results: { op: string; path: string; rev: number; hash?: string }[] }>('POST', `${this.p}/batch`, {
        ops: ops.map((o) => (o.change.op === 'put'
          ? { op: 'put', path: o.change.path, content_base64: Buffer.from(o.bytes!).toString('base64'), if_rev: o.ifRev }
          : { op: 'delete', path: o.change.path, if_rev: o.ifRev })),
      })
      for (const [i, r] of res.results.entries()) await this.accept(ops[i]!, r)
      return true
    } catch (e) {
      if (e instanceof ApiFailure && e.status < 500) return e
      throw e
    }
  }

  private async accept(o: Pending, r: { rev: number; hash?: string }): Promise<void> {
    const { st, mirror } = this
    const c = o.change
    this.mutated = true
    this.cleared.add(c.path)
    this.report.pushed.push(c.path)
    if (c.op === 'delete') { delete st.files[c.path]; return }
    const pushed = o.bytes!
    const now = await mirror.read(c.path)
    // The file as sent may differ from the file as written here (the claim was put right). If the agent has not touched it since, make it the same.
    if (now && c.bytes && hashBytes(now) === hashBytes(c.bytes) && hashBytes(now) !== r.hash) await mirror.write(c.path, pushed)
    const seen = await mirror.stat(c.path)
    const after = await mirror.read(c.path)
    const hash = r.hash ?? hashBytes(pushed)
    // A file that is not what was sent (edited again, or gone) is given a size that cannot match, so its hash is looked at next time.
    const same = seen !== undefined && after !== undefined && hashBytes(after) === hash
    st.files[c.path] = { rev: r.rev, hash, size: same ? seen.size : -1, mtimeMs: same ? seen.mtimeMs : -1 }
  }

  // Refusals ------------------------------------------------------------------------------------------------

  private refuseFrom(o: Pending, err: ApiFailure, card: string): Promise<void> {
    return this.refuseWith(o.change, err.code, explain(err, this.subject(o.change.path, card || this.cardOf(o.change.path))), card, o.bytes)
  }

  private refuseLocally(c: LocalChange, code: string, message: string, card: string): Promise<void> {
    return this.refuseWith(c, code, message, card)
  }

  /** Save what was attempted, put the server's version back, and write down why. */
  private async refuseWith(c: LocalChange, code: string, message: string, card: string, attempted?: Uint8Array): Promise<void> {
    let saved: string | undefined
    const bytes = c.bytes ?? attempted
    if (c.op === 'put' && bytes) saved = await this.saveAttempt(c.path, c.bytes ?? bytes)
    await this.restore(c.path)
    const refusal: Refusal = { path: c.path, card: card || this.cardOf(c.path), code, message, ...(saved ? { saved } : {}) }
    this.report.refusals.push(refusal)
  }

  private async saveAttempt(path: string, bytes: Uint8Array): Promise<string> {
    let rel = `${CONFLICTS_DIR}/${path}.${this.stamp}`
    for (let n = 2; await this.mirror.files.exists(rel); n++) rel = `${CONFLICTS_DIR}/${path}.${this.stamp}-${n}`
    await this.mirror.files.write(rel, bytes)
    return rel
  }

  /** Make the local file the server's file again; a file the server does not have is removed here. */
  private async restore(path: string): Promise<void> {
    const srv = await this.getFile(path)
    if (!srv) {
      await this.mirror.remove(path)
      delete this.st.files[path]
      return
    }
    const seen = await this.mirror.write(path, srv.bytes, srv.at)
    this.st.files[path] = { rev: srv.rev, hash: srv.hash, size: seen.size, mtimeMs: seen.mtimeMs }
  }

  private async getFile(path: string): Promise<Srv | undefined> {
    try {
      const r = await this.api.call('GET', `${this.p}/files/${enc(path)}`)
      return { path, bytes: r.bytes, rev: Number(r.headers.get('x-register-rev')), hash: r.headers.get('x-register-hash') ?? hashOf(text(r.bytes)), at: Number(r.headers.get('x-register-changed-at')) || Date.now() }
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 404) return undefined
      throw e
    }
  }

  // Generated files -----------------------------------------------------------------------------------------

  /** Index files and history are the server's. A hand edit to one is undone, quietly. */
  private async restoreGenerated(): Promise<void> {
    const { st, mirror } = this
    const seen = await mirror.scan()
    const back: string[] = []
    for (const [path, base] of Object.entries(st.files)) {
      if (!isGenerated(path)) continue
      const s = seen.get(path)
      if (!s || (await mirror.hash(path, s, base)) !== base.hash) back.push(path)
    }
    for (const path of seen.keys()) {
      // The contents page is the one generated file a person or the installer makes before the server
      // has one (it has none until the first learning). It is left alone until the server's arrives.
      if (path === 'index') continue
      if (isGenerated(path) && !st.files[path]) await mirror.remove(path)
    }
    if (back.length) await this.fetchInto(back, false)
    this.report.restoredGenerated = back.length
  }

  // Notes ---------------------------------------------------------------------------------------------------

  /** An agent that deletes the notes file (or rewrites it) has read it. */
  private acknowledgeNotes(): void {
    if (!this.st.notes) return
    const file = this.mirror.abs(NOTES_FILE)
    const body = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    if (!body.startsWith(NOTES_MARK)) {
      this.st.conflicts = this.st.conflicts.filter((c) => c.kind !== 'refused')
      this.st.notes = false
    }
  }

  private settle(): void {
    const { st } = this
    const now = (this.opts.now ?? Date.now)()
    const at = new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z')
    const old = st.conflicts
    const kept = old.filter((c) => c.kind === 'refused' && !this.cleared.has(c.path) && now - Date.parse(c.at) < CONFLICT_TTL_MS)
    const fresh: Conflict[] = this.report.refusals.map((r, i) => ({ id: `${at}#${i}#${r.path}`, at, path: r.path, card: r.card, code: r.code, kind: 'refused', message: r.message, ...(r.saved ? { saved: r.saved } : {}), reported: false }))
    const unpushed: Conflict[] = this.report.unpushed.map((r) => {
      const same = old.find((c) => c.kind === 'unpushed' && c.path === r.path && c.message === r.message)
      return { id: same?.id ?? `${at}#u#${r.path}`, at: same?.at ?? at, path: r.path, card: r.card, code: 'unpushed', kind: 'unpushed', message: r.message, reported: same?.reported ?? false }
    })
    st.conflicts = [...kept, ...fresh, ...unpushed]
    const file = this.mirror.abs(NOTES_FILE)
    if (st.conflicts.length) {
      fs.writeFileSync(file, notesText(st.conflicts))
      st.notes = true
    } else if (st.notes) {
      fs.rmSync(file, { force: true })
      st.notes = false
    }
  }
}

/** The summary an agent reads. Plain markdown with no front matter, so nothing treats it as register content. */
export function notesText(conflicts: Conflict[]): string {
  const lines = [NOTES_MARK, '', '# Sync notes', '',
    'The team server did not accept some changes made in this folder. Files listed as refused are back to the server\'s version; what was attempted is saved under `.register/.conflicts/`. Files listed as not sent are still here, unchanged.', '']
  for (const c of conflicts) {
    lines.push(`## ${c.card || c.path} (${c.at})`, '', `- file: \`${c.path}\``, `- ${c.kind === 'unpushed' ? 'not sent' : 'refused'}: ${c.message}`)
    if (c.saved) lines.push(`- your attempt is saved in \`.register/${c.saved}\``)
    lines.push('')
  }
  lines.push('Read this, act on it, then delete this file.', '')
  return lines.join('\n')
}

export interface Pending3 { modified: string[]; added: string[]; deleted: string[] }

/** What differs between the local files and what they are based on, without changing anything. Index files and history are not counted: they are the server's. */
export async function pendingLocally(ctx: Context): Promise<Pending3> {
  const st = loadState(ctx.home, stateId(ctx.folder.reg, ctx.link.server, ctx.link.project), ctx.folder.reg, ctx.link)
  const mirror = new Mirror(ctx.folder.reg)
  const seen = await mirror.scan()
  const out: Pending3 = { modified: [], added: [], deleted: [] }
  for (const [path, s] of seen) {
    if (!isPushable(path)) continue
    const base = st.files[path]
    if (!base) out.added.push(path)
    else if ((await mirror.hash(path, s, base)) !== base.hash) out.modified.push(path)
  }
  for (const path of Object.keys(st.files)) if (isPushable(path) && !seen.has(path)) out.deleted.push(path)
  return out
}

const idOf = (ctx: Context): string => stateId(ctx.folder.reg, ctx.link.server, ctx.link.project)

/** The refusals and unsent files still on record for this folder. */
export function openConflicts(ctx: Context): Conflict[] {
  return loadState(ctx.home, idOf(ctx), ctx.folder.reg, ctx.link).conflicts
}

/** The agent name this folder took each card with, for the cards it has not let go of. */
export function recordedNames(ctx: Context): Record<string, string> {
  return { ...loadState(ctx.home, idOf(ctx), ctx.folder.reg, ctx.link).names }
}

/** Remember (or, with no name, forget) the agent name a card was taken with. */
export async function recordName(ctx: Context, card: string, name: string | undefined): Promise<void> {
  return inProcess(idOf(ctx), async () => {
    const release = await acquireLock(ctx.home, idOf(ctx), 10_000)
    if (!release) return
    try {
      const st = loadState(ctx.home, idOf(ctx), ctx.folder.reg, ctx.link)
      if (name) st.names[card] = name
      else delete st.names[card]
      saveState(ctx.home, idOf(ctx), st)
    } finally {
      release()
    }
  })
}

/** The notes nobody has been shown yet, marked as shown. Used by `register hook`, which prints each once. */
export async function takeUnreported(ctx: Context, waitMs = 2000): Promise<Conflict[]> {
  return inProcess(idOf(ctx), async () => {
    const release = await acquireLock(ctx.home, idOf(ctx), waitMs)
    if (!release) return []
    try {
      const st = loadState(ctx.home, idOf(ctx), ctx.folder.reg, ctx.link)
      const fresh = st.conflicts.filter((c) => !c.reported)
      if (fresh.length) {
        for (const c of fresh) c.reported = true
        saveState(ctx.home, idOf(ctx), st)
      }
      return fresh
    } finally {
      release()
    }
  })
}

/** Forget every open note and remove the notes file. The saved attempts under `.conflicts/` stay. */
export async function clearConflicts(ctx: Context): Promise<number> {
  return inProcess(idOf(ctx), async () => {
    const release = await acquireLock(ctx.home, idOf(ctx), 10_000)
    if (!release) return 0
    try {
      const st = loadState(ctx.home, idOf(ctx), ctx.folder.reg, ctx.link)
      const n = st.conflicts.length
      st.conflicts = []
      if (st.notes) fs.rmSync(new Mirror(ctx.folder.reg).abs(NOTES_FILE), { force: true })
      st.notes = false
      saveState(ctx.home, idOf(ctx), st)
      return n
    } finally {
      release()
    }
  })
}
