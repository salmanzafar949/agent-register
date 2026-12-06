import path from 'node:path'
import type { Context, Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { Child, PropsWithChildren } from 'hono/jsx'
import { subtaskProgress } from '../core/board'
import { type Warning, type WarningKind, checkNotes, claimState } from '../core/health'
import { type HistoryEvent, describeEvent, readHistory } from '../core/history'
import { list, str } from '../core/parse'
import { type RegisterFiles, normalizePath } from '../core/files'
import {
  type ArtifactFile, type Entry, type Register, blockedByParent, childrenOf, withoutChildrenList, effectiveSprint, memoryOf, parentOf, parentTaskOf, priorityOf,
  sprintOf, learningStatus, supersededIds,
} from '../core/register'
import { TEXT_FILE, search } from '../core/search'
import { MISTAKE_STATUSES, TASK_STATUSES } from '../core/write'
import { type Deps, type Opened, open, page, workspaceOf } from './context'
import type { Watchers } from './workspace'
import { inspectProject } from '../import'
import { liveClaimByOther } from './edit-routes'
import { ImportNotice } from './import-parts'
import { FileIcon, PlusIcon } from './icons'
import { Chip, Layout, type Section, type Tone, formatSize, plural, statusTone } from './layout'
import { renderMarkdown } from './markdown'

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
}
const MAX_SHOWN_BYTES = 1_000_000
// An HTML file larger than this opens as source; the reader can still ask to render it.
const MAX_RENDER_BYTES = 2_000_000
// A card on the artifacts page shows live HTML for this many files at most; the rest get an icon.
const MAX_LIVE_PREVIEWS = 12
const PREVIEW_BYTES = 2048
const PREVIEW_LINES = 12

// Policy for the rendered copy of an HTML artifact. It replaces the app's own policy on that route
// only. `sandbox` without `allow-same-origin` gives the document an opaque origin, even when the
// address is opened directly in a tab, so it can never act as the app; nothing may be fetched or posted.
const RENDER_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'"
const isHtml = (rel: string) => /\.html?$/i.test(rel)

function kindOf(rel: string): 'image' | 'html' | 'markdown' | 'text' | 'file' {
  const ext = path.extname(rel).toLowerCase()
  if (IMAGE_TYPES[ext]) return 'image'
  if (isHtml(rel)) return 'html'
  if (ext === '.md') return 'markdown'
  return TEXT_FILE.test(rel) ? 'text' : 'file'
}

// The first few lines of a text file, from its first bytes only. Undefined for a binary file. Only a file
// small enough to be shown is read, so the whole of it is never more than MAX_SHOWN_BYTES.
async function textPreview(files: RegisterFiles, rel: string): Promise<string | undefined> {
  let bytes: Uint8Array
  try {
    bytes = (await files.readBytes(rel)).subarray(0, PREVIEW_BYTES)
  } catch {
    return undefined
  }
  const buf = Buffer.from(bytes)
  if (buf.includes(0)) return undefined
  return buf.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).slice(0, PREVIEW_LINES).join('\n')
}
const SEARCH_LIMIT = 200

const enc = encodeURIComponent
const encPath = (p: string) => p.split('/').map(enc).join('/')
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort()

const WARNING_LABELS: Record<WarningKind, string> = {
  'expired-claim': 'Expired claim',
  'missing-file': 'Missing file',
  'not-indexed': 'Not indexed',
  'index-out-of-date': 'Index out of date',
  'broken-link': 'Broken link',
  'stale-memory': 'Stale memory',
  malformed: 'Malformed file',
  'duplicate-id': 'Duplicate ID',
  'one-way-link': 'One-way link',
  'empty-rule': 'Empty rule',
  'active-sprints': 'Two active sprints',
  'unfinished-child': 'Parent done early',
}
const WARNING_KINDS = Object.keys(WARNING_LABELS) as WarningKind[]
// Warnings that mean something is lost or unreadable, not just out of step.
const SEVERE: WarningKind[] = ['missing-file', 'malformed', 'broken-link', 'duplicate-id']
const warningTone = (kind: WarningKind): Tone => (SEVERE.includes(kind) ? 'bad' : 'warn')

/** The page URL for a register-relative file path. Paths with no page of their own go to the health page. */
export function hrefFor(projectId: string, reg: Register, filePath: string): string {
  const base = `/p/${enc(projectId)}`
  const task = reg.tasks.find((e) => e.path === filePath)
  if (task) return `${base}/tasks/${enc(task.id)}`
  const memory = reg.memory.find((e) => e.path === filePath)
  if (memory) return `${base}/memory/${enc(memory.id)}`
  const mistake = reg.mistakes.find((e) => e.path === filePath)
  if (mistake) return `${base}/mistakes/${enc(mistake.id)}`
  const learning = reg.learnings.find((e) => e.path === filePath)
  if (learning) return `${base}/learnings/${enc(learning.id)}`
  const sprint = reg.sprints.find((e) => e.path === filePath)
  if (sprint) return `${base}/sprints/${enc(sprint.id)}`
  if (reg.artifacts.some((a) => a.path === filePath)) return `${base}/${encPath(filePath)}`
  return `${base}/health`
}

const baseOf = (o: Opened) => `/p/${enc(o.project.id)}`

function find(entries: Entry[], id: string, what: string): Entry {
  const e = entries.find((x) => x.id === id)
  if (!e) throw new HTTPException(404, { message: `${what} ${id} not found` })
  return e
}

// A warning's `where` is an entry ID or a path, and a task and its memory file share
// an ID. These tell whether a warning under that ID is about the memory file.
function aboutMemory(o: Opened, w: Warning): boolean {
  if (w.kind === 'stale-memory') return true
  if (w.kind === 'broken-link') return w.detail === `task ${w.where} does not exist`
  if (w.kind !== 'index-out-of-date') return false
  // Only memory/index has an agent; only tasks/index has a title and a status.
  if (w.detail.startsWith('Index says agent ')) return true
  const said = /^Index says updated (.*?); the file says /.exec(w.detail)?.[1]
  if (said === undefined) return false
  // Both indexes carry a date, so see which one holds the date the warning quotes.
  const dateIn = (folder: 'tasks' | 'memory', entries: Entry[]) => {
    const e = entries.find((x) => x.id === w.where)
    return e && o.reg.indexes[folder].find((l) => l.path === e.path)?.updated
  }
  return dateIn('memory', o.reg.memory) === said && dateIn('tasks', o.reg.tasks) !== said
}

function warningsOf(o: Opened, e: Entry): Warning[] {
  return o.warnings.filter((w) =>
    w.where === e.path || (w.where === e.id && (e.kind === 'mistake' || e.kind === 'learning' || aboutMemory(o, w) === (e.kind === 'memory'))))
}

/** The warnings about a sprint. A sprint shares its ID with nothing else. */
export function sprintWarnings(o: Opened, s: Entry): Warning[] {
  return o.warnings.filter((w) => w.where === s.path || w.where === s.id)
}

// The page for what a warning is about, when there is one.
function whereHref(o: Opened, w: Warning): string | undefined {
  const base = baseOf(o)
  if (w.where.includes('/')) {
    const href = hrefFor(o.project.id, o.reg, w.where)
    return href === `${base}/health` ? undefined : href
  }
  const has = (entries: Entry[]) => entries.some((e) => e.id === w.where)
  if (has(o.reg.memory) && (aboutMemory(o, w) || !has(o.reg.tasks))) return `${base}/memory/${enc(w.where)}`
  if (has(o.reg.tasks)) return `${base}/tasks/${enc(w.where)}`
  if (has(o.reg.mistakes)) return `${base}/mistakes/${enc(w.where)}`
  if (has(o.reg.learnings)) return `${base}/learnings/${enc(w.where)}`
  if (has(o.reg.sprints)) return `${base}/sprints/${enc(w.where)}`
  return undefined
}

export function Shell({ o, title, section, query, wide, live, action, children }: PropsWithChildren<{ o: Opened; title: string; section: Section; query?: string; wide?: boolean; live?: boolean; action?: Child }>) {
  return (
    <Layout title={`${title} · ${o.project.name}`} o={o} section={section} query={query} wide={wide} live={live} action={action}>
      {children}
    </Layout>
  )
}

export function Status({ value }: { value: unknown }) {
  const status = str(value)
  return <Chip tone={statusTone(status)} stage={TASK_STATUSES.includes(status) ? status : undefined}>{status || 'unknown'}</Chip>
}

export function Tags({ tags }: { tags: string[] }) {
  if (tags.length === 0) return <span class="muted">none</span>
  return <span class="chips">{tags.map((tag) => <Chip>{tag}</Chip>)}</span>
}

export function Body({ e, goal, body }: { e: Entry; goal?: boolean; body?: string }) {
  if (e.error) {
    return (
      <>
        <p class="note bad">This file is malformed: {e.error}. Showing it as raw text.</p>
        <pre class="raw">{e.raw}</pre>
      </>
    )
  }
  const text = body ?? e.body
  if (!text.trim()) return <p class="panel muted">This file has no text under its front matter.</p>
  return <div class={goal ? 'md goal' : 'md'} dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />
}

export function Notes({ warnings }: { warnings: Warning[] }) {
  return <>{warnings.map((w) => <p class={`note ${warningTone(w.kind) === 'bad' ? 'bad' : ''}`}><strong>{WARNING_LABELS[w.kind]}.</strong> {w.detail}</p>)}</>
}

function WarningCount({ n }: { n: number }) {
  return n > 0 ? <> <Chip tone="warn">{plural(n, 'warning')}</Chip></> : null
}

export function Claim({ o, t }: { o: Opened; t: Entry }) {
  const who = str(t.data.claimed_by)
  if (!who) return <span class="muted">unclaimed</span>
  const state = claimState(t, memoryOf(o.reg, t), o.now)
  return <><span class="who">{who}</span> <Chip tone={state === 'live' ? 'live' : 'warn'} name="lock">{state}</Chip></>
}

// What can be done to a task from its page. Claiming needs an identity, and a live
// claim held by someone else is never taken over, only released with a tick.
function TaskActions({ o, t, hasMemory }: { o: Opened; t: Entry; hasMemory: boolean }) {
  const href = `${baseOf(o)}/tasks/${enc(t.id)}`
  const me = o.viewer.identity
  const who = str(t.data.claimed_by)
  const other = liveClaimByOther(o, t)
  // A subtask cannot be taken while its parent is blocked.
  const held = blockedByParent(o.reg, t)
  return (
    <div class="stack">
      <div class="row actions">
        <a class="btn" href={`${href}/edit`}>Edit</a>
        {me && !other && !held && (
          <form method="post" action={`${href}/claim`}>
            <button type="submit" class="ghost" title={`Sets claimed_by to ${me} and claimed_at to now`}>
              {!who ? 'Claim' : who === me ? 'Refresh my claim' : 'Take over expired claim'}
            </button>
          </form>
        )}
        {who && (
          <form method="post" action={`${href}/release`} class="row">
            <button type="submit" class="ghost">Release claim</button>
            {other && <label class="check"><input type="checkbox" name="confirm" id="release-confirm" value="1" required /> {other} holds a live claim; release it anyway</label>}
          </form>
        )}
        <a class="btn ghost" href={`${baseOf(o)}/memory/${enc(t.id)}/edit`}>{hasMemory ? 'Edit memory' : 'Write memory'}</a>
        <a class="btn ghost" href={`${baseOf(o)}/mistakes/new?task=${enc(t.id)}`}>Record a mistake</a>
      </div>
      {!me && <p class="muted small">Set your name under You on the <a href="/">Projects page</a> to claim tasks and create entries.</p>}
    </div>
  )
}

/** Who is watching a card (server mode), and a button for the viewer to start or stop. */
function Watching({ o, t, watchers }: { o: Opened; t: Entry; watchers: Watchers }) {
  const href = `${baseOf(o)}/tasks/${enc(t.id)}`
  return (
    <div class="stack watchers">
      {watchers.subscribers.length === 0
        ? <span class="muted">nobody</span>
        : <ul class="watchers-list">{watchers.subscribers.map((s) => <li><span class="who">{s.agent === 'board' ? s.name : `${s.agent}/${s.code}`}</span>{s.agent === 'board' && <span class="muted small"> at the board</span>}</li>)}</ul>}
      {o.viewer.personId && (
        <form method="post" action={`${href}/${watchers.watching ? 'unwatch' : 'watch'}`}>
          <button type="submit" class="ghost">{watchers.watching ? 'Stop watching' : 'Watch'}</button>
        </form>
      )}
    </div>
  )
}

const HISTORY_SHOWN = 200

// A task's events, oldest first. A task whose ID cannot name a history file has none.
async function historyOf(files: RegisterFiles, t: Entry): Promise<HistoryEvent[]> {
  try {
    return await readHistory(files, t.id)
  } catch {
    return []
  }
}

// `2026-10-06T10:00:00Z` as `2026-10-06 10:00:00 UTC`; anything else as it was written.
const timeText = (at: string): string => (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(at) ? `${at.slice(0, 10)} ${at.slice(11, 19)} UTC` : at)

/** A task's history, newest first, in plain words. */
function Timeline({ events }: { events: HistoryEvent[] }) {
  if (events.length === 0) return <p class="panel muted timeline-empty">No history yet. Changes made here, and changes agents make to the files while the viewer is running, are listed here.</p>
  const shown = events.slice(-HISTORY_SHOWN).reverse()
  return (
    <>
      {events.length > shown.length && <p class="muted small">Showing the latest {shown.length} of {events.length} events. The rest are in the history file.</p>}
      <ol class="timeline">
        {shown.map((e) => {
          const type = String(e.type)
          // A claim or a release already names who did it.
          const named = type === 'claimed' || type === 'released'
          return (
            <li class="timeline-event" data-type={type}>
              <time class="timeline-time" datetime={e.at}>{timeText(e.at)}</time>
              <span class="timeline-text">{describeEvent(e)}</span>
              {!named && <span class="timeline-actor">by {str(e.actor) || 'unknown'}</span>}
            </li>
          )
        })}
      </ol>
    </>
  )
}

function Subtasks({ o, t }: { o: Opened; t: Entry }) {
  const children = childrenOf(o.reg, t)
  if (children.length === 0) return null
  const progress = subtaskProgress(o.reg, t)
  return (
    <>
      <div class="row">
        <h2>Subtasks</h2>
        {progress && <Chip tone={progress.done === progress.total ? 'ok' : undefined} name="progress">{progress.done}/{progress.total} done</Chip>}
        {progress && progress.blocked > 0 && <Chip tone="warn" name="blocked-subtasks">{progress.blocked} blocked</Chip>}
      </div>
      <ul class="subtasks">
        {children.map((child) => child.task ? (
          <li class="subtask-card" data-id={child.id} data-stage={child.task.data.status ? str(child.task.data.status) : undefined}>
            <a class="mono small" href={`${baseOf(o)}/tasks/${enc(child.id)}`}>{child.id}</a>
            <span class="subtask-title">{child.title}</span>
            <span class="chips">
              <Status value={child.task.data.status} />
              {blockedByParent(o.reg, child.task) && <Chip tone="warn" name="blocked-by-parent">blocked by parent</Chip>}
            </span>
            <span class="small"><Claim o={o} t={child.task} /></span>
          </li>
        ) : (
          <li class="subtask-card is-inline" data-id={child.id}>
            <span class="mono small">{child.id}</span>
            <span class="subtask-title">{child.title || <span class="muted">untitled</span>}</span>
            <span class="muted small">a line in this task, with no file or status of its own</span>
          </li>
        ))}
      </ul>
    </>
  )
}

function TaskTable({ o, tasks, empty }: { o: Opened; tasks: Entry[]; empty: string }) {
  return (
    <div class="tablewrap">
      <table class="rowcards">
        <thead>
          <tr><th>ID</th><th>Title</th><th>Status</th><th>Claim</th><th class="opt">Tags</th><th class="opt">Updated</th></tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr>
              <td class="mono id"><a href={`${baseOf(o)}/tasks/${enc(t.id)}`}>{t.id}</a></td>
              <td class="main">
                {t.title}
                {t.error && <> <Chip tone="bad">malformed</Chip></>}
                <WarningCount n={warningsOf(o, t).length} />
              </td>
              <td><Status value={t.data.status} /></td>
              <td><Claim o={o} t={t} /></td>
              <td class="opt"><span class="chips">{list(t.data.tags).map((tag) => <Chip>{tag}</Chip>)}</span></td>
              <td class="mono nowrap opt">{str(t.data.updated)}</td>
            </tr>
          ))}
          {tasks.length === 0 && <tr><td colspan={6} class="empty">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

function WarningTable({ o, rows }: { o: Opened; rows: Warning[] }) {
  return (
    <div class="tablewrap">
      <table class="stacked">
        <thead><tr><th>Warning</th><th>Where</th><th>Detail</th></tr></thead>
        <tbody>
          {rows.map((w) => {
            const href = whereHref(o, w)
            return (
              <tr>
                <td><Chip tone={warningTone(w.kind)}>{WARNING_LABELS[w.kind]}</Chip></td>
                <td class={w.where.includes('/') ? 'mono where wrap' : 'mono id'}>{href ? <a href={href}>{w.where}</a> : w.where}</td>
                <td class="main wrap">{w.detail}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Select({ name, label, value, options }: { name: string; label: string; value: string; options: string[] }) {
  // A value that is in the address but not in the list is kept, so the form shows what is applied.
  const all = value && !options.includes(value) ? [...options, value] : options
  return (
    <label>{label}
      <select name={name} id={`filter-${name}`}>
        <option value="">any</option>
        {all.map((opt) => <option value={opt} selected={opt === value}>{opt}</option>)}
      </select>
    </label>
  )
}

export function Stat({ n, label, href, tone, stage }: { n: number; label: string; href?: string; tone?: Tone; stage?: string }) {
  const cls = ['stat', tone, n === 0 ? 'zero' : ''].filter(Boolean).join(' ')
  const inner = <><b>{n}</b><span>{label}</span></>
  return href ? <a class={cls} href={href} data-stage={stage}>{inner}</a> : <div class={cls} data-stage={stage}>{inner}</div>
}

/**
 * The artifact file named by the rest of the request path, after `skip` leading
 * segments. The path is decoded once, confined to the register, and must be a file
 * under artifacts/.
 */
async function artifactFile(c: Context, o: Opened, skip: number): Promise<{ rel: string; size: number }> {
  let asked: string
  try {
    asked = decodeURIComponent(new URL(c.req.url).pathname.split('/').slice(skip + 1).join('/'))
  } catch {
    throw new HTTPException(400, { message: 'That path cannot be read' })
  }
  const rel = normalizePath(asked)
  const st = await o.files.stat(rel)
  if (!rel.startsWith('artifacts/') || !st || st.isDir) {
    throw new HTTPException(404, { message: 'File not found' })
  }
  return { rel, size: st.size }
}

// What a task's `artifacts` field and its artifacts folder hold: the files, and the listed paths that match no file.
function artifactsOf(reg: Register, t: Entry): { files: ArtifactFile[]; missing: string[] } {
  const listed = list(t.data.artifacts).map((p) => p.replace(/\/+$/, ''))
  const under = (a: ArtifactFile, p: string) => a.path === p || a.path.startsWith(`${p}/`)
  return {
    files: reg.artifacts.filter((a) => (t.id && a.taskId === t.id) || listed.some((p) => under(a, p))),
    missing: listed.filter((p) => !reg.artifacts.some((a) => under(a, p))),
  }
}

export function readRoutes(app: Hono, deps: Deps): void {
  app.get('/p/:p', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    const statusOf = (t: Entry) => str(t.data.status)
    const other = o.reg.tasks.filter((t) => !TASK_STATUSES.includes(statusOf(t))).length
    const claimed = o.reg.tasks.filter((t) => str(t.data.claimed_by))
    const recent = [...o.reg.tasks]
      .sort((a, b) => str(b.data.updated).localeCompare(str(a.data.updated)) || b.mtimeMs - a.mtimeMs)
      .slice(0, 5)
    const activeMistakes = o.reg.mistakes.filter((m) => str(m.data.status) === 'active').length
    return page(c, (
      <Shell o={o} title="Overview" section="overview" live>
        <div class="stack">
          <h1>{o.project.name}</h1>
          <p class="muted small mono wrap">{o.root}</p>
        </div>
        <ImportNotice query={new URL(c.req.url).searchParams} />
        {o.caps.importMemory && o.project.location && inspectProject(o.project.location).memory && (
          <p class="muted small">A <span class="mono">.memory/</span> folder is still in the project root. <a href={`${base}/import-memory`}>Move .memory/ into the register</a></p>
        )}
        <h2>Tasks by status</h2>
        {o.reg.tasks.length > 0 && (
          <div class="stack">
            <div class="ticks" role="img" aria-label={`${plural(o.reg.tasks.length, 'task')}, one mark each: ${TASK_STATUSES.map((s) => `${o.reg.tasks.filter((t) => statusOf(t) === s).length} ${s}`).join(', ')}`}>
              {TASK_STATUSES.flatMap((s) => o.reg.tasks.filter((t) => statusOf(t) === s).map(() => <span class="tick" data-stage={s} />))}
            </div>
          </div>
        )}
        <div class="stats">
          {TASK_STATUSES.map((s) => (
            <Stat n={o.reg.tasks.filter((t) => statusOf(t) === s).length} label={s} href={`${base}/tasks?status=${enc(s)}`} stage={s} />
          ))}
          {other > 0 && <Stat n={other} label="other status" href={`${base}/tasks`} />}
        </div>
        <div class="stats">
          <Stat n={claimed.length} label={claimed.length === 1 ? 'claimed task' : 'claimed tasks'} tone="live" />
          <Stat n={activeMistakes} label={activeMistakes === 1 ? 'active mistake' : 'active mistakes'} href={`${base}/mistakes?status=active`} />
          <Stat n={o.reg.memory.length} label={o.reg.memory.length === 1 ? 'memory file' : 'memory files'} href={`${base}/memory`} />
          <Stat n={o.reg.artifacts.length} label={o.reg.artifacts.length === 1 ? 'artifact' : 'artifacts'} href={`${base}/artifacts`} />
          <Stat n={o.warnings.length} label={o.warnings.length === 1 ? 'warning' : 'warnings'} href={`${base}/health`} tone={o.warnings.length ? 'warn' : 'ok'} />
        </div>
        <h2>Claimed now</h2>
        <TaskTable o={o} tasks={claimed} empty="No task is claimed." />
        <h2>Recently updated</h2>
        <TaskTable o={o} tasks={recent} empty="No tasks yet." />
        <h2>Health</h2>
        {o.warnings.length === 0
          ? <p><Chip tone="ok">no warnings</Chip></p>
          : <WarningTable o={o} rows={o.warnings.slice(0, 5)} />}
        {o.warnings.length > 5 && <p><a href={`${base}/health`}>All {o.warnings.length} warnings</a></p>}
      </Shell>
    ))
  })

  app.get('/p/:p/tasks', async (c) => {
    const o = await open(c, deps)
    const status = c.req.query('status') ?? ''
    const tag = c.req.query('tag') ?? ''
    const claimedBy = c.req.query('claimed_by') ?? ''
    const tasks = o.reg.tasks.filter((t) =>
      (!status || str(t.data.status) === status) &&
      (!tag || list(t.data.tags).includes(tag)) &&
      (!claimedBy || str(t.data.claimed_by) === claimedBy))
    const filtered = Boolean(status || tag || claimedBy)
    return page(c, (
      <Shell o={o} title="Tasks" section="tasks" live action={<a class="btn" href={`${baseOf(o)}/tasks/new`}><PlusIcon />New task</a>}>
        <div class="head">
          <h1>Tasks</h1>
          <Chip name="count">{filtered ? `${tasks.length} of ${o.reg.tasks.length}` : plural(tasks.length, 'task')}</Chip>
        </div>
        <form method="get" class="row end">
          <Select name="status" label="Status" value={status} options={TASK_STATUSES} />
          <Select name="tag" label="Tag" value={tag} options={uniq(o.reg.tasks.flatMap((t) => list(t.data.tags)))} />
          <Select name="claimed_by" label="Claimed by" value={claimedBy} options={uniq(o.reg.tasks.map((t) => str(t.data.claimed_by)))} />
          <button type="submit" class="ghost">Filter</button>
          {filtered && <a href={`${baseOf(o)}/tasks`}>Clear</a>}
        </form>
        <TaskTable o={o} tasks={tasks} empty={filtered ? 'No tasks match.' : 'No tasks yet.'} />
      </Shell>
    ))
  })

  app.get('/p/:p/tasks/:id', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const memory = o.reg.memory.find((m) => m.id === t.id)
    const artifacts = artifactsOf(o.reg, t)
    // A task lists its mistakes by path; older registers list the ID.
    const listed = list(t.data.mistakes)
    const linked = o.reg.mistakes.filter((m) => listed.includes(m.path) || listed.includes(m.id) || str(m.data.task) === t.id)
    const unknown = listed.filter((item) => !o.reg.mistakes.some((m) => item === m.path || item === m.id))
    const tags = list(t.data.tags)
    const matching = o.reg.mistakes.filter((m) =>
      !linked.includes(m) && str(m.data.status) === 'active' && list(m.data.tags).some((tag) => tags.includes(tag)))
    // A task lists the learnings it produced by path; a learning also names its task.
    const learned = list(t.data.learnings)
    const learnings = o.reg.learnings.filter((l) => learned.includes(l.path) || learned.includes(l.id) || str(l.data.task) === t.id)
    const unknownLearnings = learned.filter((item) => !o.reg.learnings.some((l) => item === l.path || item === l.id))
    const mistakeLine = (m: Entry) => (
      <div><a class="mono" href={`${base}/mistakes/${enc(m.id)}`}>{m.id}</a> <Status value={m.data.status} /><br /><span class="small">{m.title}</span></div>
    )
    const parentId = parentOf(t)
    const parent = parentTaskOf(o.reg, t)
    const held = blockedByParent(o.reg, t)
    const sprintId = effectiveSprint(o.reg, t)
    const sprint = o.reg.sprints.find((s) => s.id === sprintId)
    const priority = priorityOf(t)
    const history = await historyOf(o.files, t)
    const ops = workspaceOf(c).cardOps
    const watchers = ops ? await ops.watchers(o.viewer, o.project.id, t.id) : undefined
    return page(c, (
      <Shell o={o} title={t.title} section="tasks" live>
        <p class="crumb"><a href={`${base}/tasks`}>Tasks</a> / <span class="mono">{t.id}</span></p>
        {parentId && (
          <p class="muted small card-parent">
            Subtask of {parent
              ? <><a class="mono" href={`${base}/tasks/${enc(parentId)}`}>{parentId}</a>: {parent.title}</>
              : <><span class="mono">{parentId}</span> <Chip tone="bad">not found</Chip></>}
          </p>
        )}
        <div class="head">
          <h1>{t.title}</h1>
          <Status value={t.data.status} />
          {held && <Chip tone="warn" name="blocked-by-parent">blocked by parent</Chip>}
        </div>
        {held && (
          <p class="note blocked-by-parent">
            Blocked by its parent <a class="mono" href={`${base}/tasks/${enc(parentId)}`}>{parentId}</a>, which is blocked. Its own status is{' '}
            <Status value={t.data.status} /> and it goes back to that, with nothing to change, when the parent is unblocked. It cannot be claimed until then.
          </p>
        )}
        <Notes warnings={warningsOf(o, t)} />
        {!t.error && <TaskActions o={o} t={t} hasMemory={Boolean(memory)} />}
        <div class="split">
          <div class="stack">
            <Body e={t} body={!t.error && childrenOf(o.reg, t).length > 0 ? withoutChildrenList(t.body) : undefined} />
            {!t.error && !str(t.data.parent) && (
              <form method="post" action={`${base}/tasks/${enc(t.id)}/children`} class="row end">
                <label class="grow">Add a child: follow-up work that belongs to this task<input type="text" name="title" id="child-title" required /></label>
                <button type="submit" class="ghost">Add child</button>
              </form>
            )}
            {!t.error && <Subtasks o={o} t={t} />}
            <h2>History</h2>
            <Timeline events={history} />
          </div>
          <dl class="panel">
            <dt>Claim</dt><dd><Claim o={o} t={t} /></dd>
            {watchers && <><dt>Watching</dt><dd><Watching o={o} t={t} watchers={watchers} /></dd></>}
            {str(t.data.claimed_at) && <><dt>Claimed at</dt><dd class="mono">{str(t.data.claimed_at)}</dd></>}
            <dt>Tags</dt><dd><Tags tags={tags} /></dd>
            <dt>Sprint</dt>
            <dd>{!sprintId ? <span class="muted">backlog</span>
              : sprint ? <a href={`${base}/sprints/${enc(sprint.id)}`}>{sprint.title}</a>
              : <><span class="mono">{sprintId}</span> <Chip tone="bad">not found</Chip></>}
              {sprintId && !sprintOf(t) && <> <span class="muted small">from its parent</span></>}</dd>
            <dt>Priority</dt>
            <dd>{priority === 'normal' ? 'normal' : <Chip tone={priority === 'high' ? 'bad' : undefined} name="priority">{priority}</Chip>}</dd>
            <dt>Updated</dt><dd class="mono">{str(t.data.updated) || <span class="muted">unknown</span>}</dd>
            <dt>Memory</dt>
            <dd>{memory
              ? <><a href={`${base}/memory/${enc(t.id)}`}>{memory.path}</a>{memory.phase && <> <Chip tone="live">{memory.phase}</Chip></>}</>
              : <span class="muted">not written yet</span>}</dd>
            <dt>Artifacts</dt>
            <dd>
              {artifacts.files.length + artifacts.missing.length === 0 && <span class="muted">none</span>}
              {artifacts.files.map((a) => <div><a href={`${base}/${encPath(a.path)}`}>{a.path.replace(`artifacts/${t.id}/`, '')}</a></div>)}
              {artifacts.missing.map((p) => <div><span class="mono">{p}</span> <Chip tone="bad">not found</Chip></div>)}
            </dd>
            <dt>Mistakes</dt>
            <dd>
              {linked.length + unknown.length === 0 && <span class="muted">none</span>}
              {linked.map(mistakeLine)}
              {unknown.map((item) => <div><span class="mono">{item}</span> <Chip tone="bad">not found</Chip></div>)}
            </dd>
            {learnings.length + unknownLearnings.length > 0 && (
              <>
                <dt>Learnings</dt>
                <dd>
                  {learnings.map((l) => (
                    <div><a class="mono" href={`${base}/learnings/${enc(l.id)}`}>{l.id}</a> <Status value={l.error ? 'malformed' : learningStatus(o.reg, l)} /><br /><span class="small">{l.title}</span></div>
                  ))}
                  {unknownLearnings.map((item) => <div><span class="mono">{item}</span> <Chip tone="bad">not found</Chip></div>)}
                </dd>
              </>
            )}
            {matching.length > 0 && (
              <>
                <dt>Rules that apply</dt>
                <dd>
                  <div class="muted small">Active mistakes from other tasks that share a tag with this one.</div>
                  {matching.map(mistakeLine)}
                </dd>
              </>
            )}
            <dt>File</dt><dd class="mono small">{t.path}</dd>
          </dl>
        </div>
      </Shell>
    ))
  })

  app.get('/p/:p/memory', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    return page(c, (
      <Shell o={o} title="Memory" section="memory">
        <div class="head"><h1>Memory</h1><Chip>{plural(o.reg.memory.length, 'file')}</Chip></div>
        <div class="tablewrap">
          <table class="rowcards">
            <thead>
              <tr><th>Task</th><th>Title</th><th>Phase</th><th>Agent</th><th class="opt">Commit</th><th class="opt">Updated</th></tr>
            </thead>
            <tbody>
              {o.reg.memory.map((m) => {
                const task = o.reg.tasks.find((t) => t.id === m.id)
                return (
                  <tr>
                    <td class="mono id"><a href={`${base}/memory/${enc(m.id)}`}>{m.id}</a></td>
                    <td class="main">
                      {task ? task.title : <span class="muted">task not found</span>}
                      {m.error && <> <Chip tone="bad">malformed</Chip></>}
                      <WarningCount n={warningsOf(o, m).length} />
                    </td>
                    <td>{m.phase ? <Chip tone="live">{m.phase}</Chip> : <span class="muted">–</span>}</td>
                    <td class="wrap">{str(m.data.agent)}</td>
                    <td class="mono opt">{str(m.data.commit).slice(0, 12)}</td>
                    <td class="mono nowrap opt">{str(m.data.updated)}</td>
                  </tr>
                )
              })}
              {o.reg.memory.length === 0 && <tr><td colspan={6} class="empty">No memory files yet. An agent writes one per task, at memory/&lt;task id&gt;.md.</td></tr>}
            </tbody>
          </table>
        </div>
      </Shell>
    ))
  })

  app.get('/p/:p/memory/:id', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    const m = find(o.reg.memory, c.req.param('id'), 'Memory for')
    const task = o.reg.tasks.find((t) => t.id === m.id)
    return page(c, (
      <Shell o={o} title={`Memory ${m.id}`} section="memory" action={task && !m.error ? <a class="btn" href={`${base}/memory/${enc(m.id)}/edit`}>Edit</a> : undefined}>
        <p class="crumb"><a href={`${base}/memory`}>Memory</a> / <span class="mono">{m.id}</span></p>
        <div class="head">
          <h1>{task ? task.title : m.id}</h1>
          {m.phase && <Chip tone="live">{m.phase}</Chip>}
        </div>
        <p class="muted small">
          Memory for task {task ? <a class="mono" href={`${base}/tasks/${enc(m.id)}`}>{m.id}</a> : <><span class="mono">{m.id}</span>, which is not in the register</>}.
          {' '}Written by {str(m.data.agent) || 'an unnamed agent'} on {str(m.data.updated) || 'an unknown date'}
          {str(m.data.commit) && <> at commit <span class="mono">{str(m.data.commit)}</span></>}.
        </p>
        <Notes warnings={warningsOf(o, m)} />
        <Body e={m} />
        <p class="muted small mono">{m.path}</p>
      </Shell>
    ))
  })

  app.get('/p/:p/mistakes', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    const status = c.req.query('status') ?? ''
    const tag = c.req.query('tag') ?? ''
    const rows = o.reg.mistakes.filter((m) =>
      (!status || str(m.data.status) === status) && (!tag || list(m.data.tags).includes(tag)))
    const filtered = Boolean(status || tag)
    return page(c, (
      <Shell o={o} title="Mistakes" section="mistakes" action={<a class="btn" href={`${base}/mistakes/new`}><PlusIcon />Record a mistake</a>}>
        <div class="head">
          <h1>Mistakes</h1>
          <Chip name="count">{filtered ? `${rows.length} of ${o.reg.mistakes.length}` : plural(rows.length, 'mistake')}</Chip>
        </div>
        <form method="get" class="row end">
          <Select name="status" label="Status" value={status} options={MISTAKE_STATUSES} />
          <Select name="tag" label="Tag" value={tag} options={uniq(o.reg.mistakes.flatMap((m) => list(m.data.tags)))} />
          <button type="submit" class="ghost">Filter</button>
          {filtered && <a href={`${base}/mistakes`}>Clear</a>}
        </form>
        <div class="tablewrap">
          <table class="rowcards">
            <thead>
              <tr><th>ID</th><th>Rule for next time</th><th>Status</th><th>Task</th><th class="opt">Tags</th><th class="opt">Date</th></tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const taskId = str(m.data.task)
                return (
                  <tr>
                    <td class="mono id"><a href={`${base}/mistakes/${enc(m.id)}`}>{m.id}</a></td>
                    <td class="main">
                      {m.title}
                      {m.error && <> <Chip tone="bad">malformed</Chip></>}
                      <WarningCount n={warningsOf(o, m).length} />
                    </td>
                    <td><Status value={m.data.status} /></td>
                    <td class="mono id">{o.reg.tasks.some((t) => t.id === taskId) ? <a href={`${base}/tasks/${enc(taskId)}`}>{taskId}</a> : taskId}</td>
                    <td class="opt"><span class="chips">{list(m.data.tags).map((t) => <Chip>{t}</Chip>)}</span></td>
                    <td class="mono nowrap opt">{str(m.data.date)}</td>
                  </tr>
                )
              })}
              {rows.length === 0 && <tr><td colspan={6} class="empty">{filtered ? 'No mistakes match.' : 'No mistakes recorded.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </Shell>
    ))
  })

  app.get('/p/:p/mistakes/:id', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    const m = find(o.reg.mistakes, c.req.param('id'), 'Mistake')
    const taskId = str(m.data.task)
    const task = o.reg.tasks.find((t) => t.id === taskId)
    const sup = str(m.data.superseded_by)
    return page(c, (
      <Shell o={o} title={m.id} section="mistakes" action={!m.error ? <a class="btn" href={`${base}/mistakes/${enc(m.id)}/edit`}>Edit</a> : undefined}>
        <p class="crumb"><a href={`${base}/mistakes`}>Mistakes</a> / <span class="mono">{m.id}</span></p>
        <div class="head">
          <h1>{m.title}</h1>
          <Status value={m.data.status} />
        </div>
        <Notes warnings={warningsOf(o, m)} />
        <div class="split">
          <div class="stack"><Body e={m} /></div>
          <dl class="panel">
            <dt>Task</dt>
            <dd>{task
              ? <><a class="mono" href={`${base}/tasks/${enc(taskId)}`}>{taskId}</a><br /><span class="small">{task.title}</span></>
              : taskId ? <><span class="mono">{taskId}</span> <Chip tone="bad">not found</Chip></> : <span class="muted">none</span>}</dd>
            <dt>Tags</dt><dd><Tags tags={list(m.data.tags)} /></dd>
            <dt>Date</dt><dd class="mono">{str(m.data.date) || <span class="muted">unknown</span>}</dd>
            {sup && (
              <>
                <dt>Superseded by</dt>
                <dd>{o.reg.mistakes.some((x) => x.id === sup)
                  ? <a class="mono" href={`${base}/mistakes/${enc(sup)}`}>{sup}</a>
                  : <><span class="mono">{sup}</span> <Chip tone="bad">not found</Chip></>}</dd>
              </>
            )}
            {str(m.data.promoted_to) && <><dt>Promoted to</dt><dd>{str(m.data.promoted_to)}</dd></>}
            <dt>File</dt><dd class="mono small">{m.path}</dd>
          </dl>
        </div>
      </Shell>
    ))
  })

  // Learnings are read here and written as files by agents: there is no page that adds or changes one.
  app.get('/p/:p/learnings', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    const status = c.req.query('status') ?? ''
    const tag = c.req.query('tag') ?? ''
    const superseded = supersededIds(o.reg)
    const statusOfLearning = (l: Entry) => (superseded.has(l.id) ? 'superseded' : 'active')
    const rows = o.reg.learnings.filter((l) =>
      (!status || statusOfLearning(l) === status) && (!tag || list(l.data.tags).includes(tag)))
    const filtered = Boolean(status || tag)
    return page(c, (
      <Shell o={o} title="Learnings" section="learnings">
        <div class="head">
          <h1>Learnings</h1>
          <Chip name="count">{filtered ? `${rows.length} of ${o.reg.learnings.length}` : plural(rows.length, 'learning')}</Chip>
        </div>
        <form method="get" class="row end">
          <Select name="status" label="Status" value={status} options={['active', 'superseded']} />
          <Select name="tag" label="Tag" value={tag} options={uniq(o.reg.learnings.flatMap((l) => list(l.data.tags)))} />
          <button type="submit" class="ghost">Filter</button>
          {filtered && <a href={`${base}/learnings`}>Clear</a>}
        </form>
        <div class="tablewrap">
          <table class="rowcards">
            <thead>
              <tr><th>ID</th><th>What is true</th><th>Status</th><th>Task</th><th class="opt">Tags</th><th class="opt">Date</th></tr>
            </thead>
            <tbody>
              {rows.map((l) => {
                const taskId = str(l.data.task)
                return (
                  <tr>
                    <td class="mono id"><a href={`${base}/learnings/${enc(l.id)}`}>{l.id}</a></td>
                    <td class="main">
                      {l.title}
                      {l.error && <> <Chip tone="bad">malformed</Chip></>}
                      <WarningCount n={warningsOf(o, l).length} />
                    </td>
                    <td><Status value={statusOfLearning(l)} /></td>
                    <td class="mono id">{o.reg.tasks.some((t) => t.id === taskId) ? <a href={`${base}/tasks/${enc(taskId)}`}>{taskId}</a> : taskId}</td>
                    <td class="opt"><span class="chips">{list(l.data.tags).map((t) => <Chip>{t}</Chip>)}</span></td>
                    <td class="mono nowrap opt">{str(l.data.date)}</td>
                  </tr>
                )
              })}
              {rows.length === 0 && <tr><td colspan={6} class="empty">{filtered ? 'No learnings match.' : 'No learnings recorded.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </Shell>
    ))
  })

  app.get('/p/:p/learnings/:id', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    const l = find(o.reg.learnings, c.req.param('id'), 'Learning')
    const taskId = str(l.data.task)
    const task = o.reg.tasks.find((t) => t.id === taskId)
    const replaces = list(l.data.supersedes)
    const replacedBy = o.reg.learnings.filter((x) => !x.error && list(x.data.supersedes).includes(l.id))
    const link = (id: string) => (o.reg.learnings.some((x) => x.id === id)
      ? <div><a class="mono" href={`${base}/learnings/${enc(id)}`}>{id}</a></div>
      : <div><span class="mono">{id}</span> <Chip tone="bad">not found</Chip></div>)
    return page(c, (
      <Shell o={o} title={l.id} section="learnings">
        <p class="crumb"><a href={`${base}/learnings`}>Learnings</a> / <span class="mono">{l.id}</span></p>
        <div class="head">
          <h1>{l.title}</h1>
          <Status value={learningStatus(o.reg, l)} />
        </div>
        <Notes warnings={warningsOf(o, l)} />
        <div class="split">
          <div class="stack"><Body e={l} /></div>
          <dl class="panel">
            <dt>Task</dt>
            <dd>{task
              ? <><a class="mono" href={`${base}/tasks/${enc(taskId)}`}>{taskId}</a><br /><span class="small">{task.title}</span></>
              : taskId ? <><span class="mono">{taskId}</span> <Chip tone="bad">not found</Chip></> : <span class="muted">none</span>}</dd>
            <dt>Tags</dt><dd><Tags tags={list(l.data.tags)} /></dd>
            <dt>Date</dt><dd class="mono">{str(l.data.date) || <span class="muted">unknown</span>}</dd>
            {replaces.length > 0 && <><dt>Supersedes</dt><dd>{replaces.map(link)}</dd></>}
            {replacedBy.length > 0 && <><dt>Superseded by</dt><dd>{replacedBy.map((x) => link(x.id))}</dd></>}
            <dt>File</dt><dd class="mono small">{l.path}</dd>
          </dl>
        </div>
      </Shell>
    ))
  })

  app.get('/p/:p/artifacts', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    // The listed paths that match no file are shown too, as cards that say so.
    const files = new Set(o.reg.artifacts.map((a) => a.path))
    const gone = o.reg.indexes.artifacts.filter((l) => l.path.startsWith('artifacts/') && !files.has(l.path))
    const taskOf = (p: string) => (p.split('/').length > 2 ? p.split('/')[1] : '')
    // Files directly under artifacts/ have no task; they come last.
    const groups = [...new Set([...o.reg.artifacts.map((a) => a.taskId), ...gone.map((l) => taskOf(l.path))])]
      .sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b))
    // What the cards show of text files is read first, because the cards are drawn without waiting.
    const previews = new Map<string, string | undefined>()
    for (const a of o.reg.artifacts) {
      const k = kindOf(a.path)
      if ((k === 'markdown' || k === 'text') && a.size <= MAX_SHOWN_BYTES) previews.set(a.path, await textPreview(o.files, a.path))
    }
    let live = 0
    const card = (p: string, size: number | undefined, taskId: string) => {
      const line = o.reg.indexes.artifacts.find((l) => l.path === p)
      const name = p.slice(taskId ? `artifacts/${taskId}/`.length : 'artifacts/'.length)
      const kind = kindOf(p)
      const ext = path.extname(p).replace('.', '').toLowerCase()
      const meta = (
        <div class="acard-body">
          {size === undefined ? <span class="acard-name">{name}</span> : <a class="acard-name" href={`${base}/${encPath(p)}`}>{name}</a>}
          <div class="acard-meta">
            {size === undefined ? <Chip tone="bad">not found</Chip> : <Chip>{kind === 'markdown' ? 'Markdown' : kind === 'html' ? 'HTML' : kind === 'image' ? 'Image' : kind === 'text' ? 'Text' : 'File'}</Chip>}
            {size !== undefined && <span class="mono muted nowrap">{formatSize(size)}</span>}
            {line?.status && <Chip>{line.status}</Chip>}
          </div>
          {line?.title && <span class="acard-title muted">{line.title}</span>}
        </div>
      )
      let preview: Child
      let text: string | undefined
      if (size === undefined) preview = <div class="aprev missing"><FileIcon /><span class="mono">missing</span></div>
      else if (kind === 'image') preview = <div class="aprev"><img src={`${base}/raw/${encPath(p)}`} alt="" loading="lazy" /></div>
      else if (kind === 'html' && size <= MAX_RENDER_BYTES && live < MAX_LIVE_PREVIEWS) {
        live++
        preview = (
          <div class="aprev live">
            <iframe sandbox="allow-scripts" src={`${base}/render/${encPath(p)}`} loading="lazy" tabindex={-1} aria-hidden="true" title="" referrerpolicy="no-referrer" />
          </div>
        )
      } else if ((kind === 'markdown' || kind === 'text') && size <= MAX_SHOWN_BYTES && (text = previews.get(p)) !== undefined) {
        preview = <div class="aprev text"><pre>{text}</pre></div>
      } else preview = <div class="aprev missing"><FileIcon /><span class="mono">{ext ? `.${ext}` : 'file'}</span></div>
      return <div class={size === undefined ? 'acard gone' : 'acard'}>{preview}{meta}</div>
    }
    return page(c, (
      <Shell o={o} title="Artifacts" section="artifacts">
        <div class="head"><h1>Artifacts</h1><Chip>{plural(o.reg.artifacts.length, 'file')}</Chip></div>
        {groups.length === 0 && <p class="empty-state">No artifacts yet. Agents save what a task produces under artifacts/&lt;task id&gt;/.</p>}
        {groups.map((taskId) => {
          const task = o.reg.tasks.find((t) => t.id === taskId)
          return (
            <div class="stack">
              <h2>
                {!taskId ? 'Not under a task folder'
                  : task ? <><a class="mono" href={`${base}/tasks/${enc(taskId)}`}>{taskId}</a> <span class="muted">{task.title}</span></>
                  : <><span class="mono">{taskId}</span> <Chip tone="warn">no such task</Chip></>}
              </h2>
              <div class="agrid">
                {o.reg.artifacts.filter((a) => a.taskId === taskId).map((a) => card(a.path, a.size, taskId))}
                {gone.filter((l) => taskOf(l.path) === taskId).map((l) => card(l.path, undefined, taskId))}
              </div>
            </div>
          )
        })}
      </Shell>
    ))
  })

  app.get('/p/:p/artifacts/*', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    const { rel, size } = await artifactFile(c, o, 2)
    const name = path.basename(rel)
    const ext = path.extname(rel).toLowerCase()
    const rawHref = `${base}/raw/${encPath(rel)}`
    const here = `${base}/${encPath(rel)}`
    const parts = rel.split('/')
    const taskId = parts.length > 2 ? parts[1] : ''
    const isText = ext === '.md' || TEXT_FILE.test(rel)
    const html = isHtml(rel)
    // An HTML file is shown rendered, in a sandboxed frame, unless the reader asks for the source
    // or the file is very large.
    const asked = c.req.query('view')
    const rendered = html && (asked === 'render' || (asked !== 'source' && size <= MAX_RENDER_BYTES))
    const source = async (): Promise<Child> => {
      if (size > MAX_SHOWN_BYTES) return <p class="panel muted">This file is too large to show here ({formatSize(size)}). Download it instead.</p>
      return <pre class="raw file">{await o.files.readText(rel)}</pre>
    }
    let view: Child
    if (rendered) {
      const renderHref = `${base}/render/${encPath(rel)}`
      view = (
        <>
          <div class="viewbar">
            <nav class="viewsw" aria-label="View">
              <a href={here} aria-current={asked === 'source' ? undefined : 'true'}>Rendered</a>
              <a href={`${here}?view=source`}>Source</a>
            </nav>
          </div>
          <p class="muted small">This page is shown in a sandbox that cannot reach the register or the network.</p>
          <iframe class="render" sandbox="allow-scripts" src={renderHref} title={`${name}, rendered`} loading="lazy" referrerpolicy="no-referrer" />
        </>
      )
    } else if (html) {
      view = (
        <>
          <div class="viewbar">
            <nav class="viewsw" aria-label="View">
              <a href={`${here}?view=render`}>Rendered</a>
              <a href={`${here}?view=source`} aria-current="true">Source</a>
            </nav>
          </div>
          <p class="muted small">
            {size > MAX_RENDER_BYTES ? <>This file is large ({formatSize(size)}), so the source is shown first. <a href={`${here}?view=render`}>Render it anyway</a>. </> : null}
            Rendered, the page is shown in a sandbox that cannot reach the register or the network.
          </p>
          {await source()}
        </>
      )
    } else if (IMAGE_TYPES[ext]) view = <img class="shot" src={rawHref} alt={name} />
    else if (isText && size > MAX_SHOWN_BYTES) view = <p class="panel muted">This file is too large to show here ({formatSize(size)}). Download it instead.</p>
    else if (ext === '.md') view = <div class="md artifact" dangerouslySetInnerHTML={{ __html: renderMarkdown(await o.files.readText(rel)) }} />
    else if (isText) view = <pre class="raw file">{await o.files.readText(rel)}</pre>
    else view = <p class="panel muted">This file type is not shown here. Download it instead.</p>
    return page(c, (
      <Shell o={o} title={name} section="artifacts" wide action={<a class="btn ghost" href={rawHref}>{IMAGE_TYPES[ext] ? 'Open image' : 'Download'}</a>}>
        <p class="crumb">
          <a href={`${base}/artifacts`}>Artifacts</a>
          {taskId && <> / {o.reg.tasks.some((t) => t.id === taskId) ? <a class="mono" href={`${base}/tasks/${enc(taskId)}`}>{taskId}</a> : <span class="mono">{taskId}</span>}</>}
        </p>
        <div class="head">
          <h1>{name}</h1>
          <Chip name="count">{formatSize(size)}</Chip>
        </div>
        {view}
        <p class="muted small mono wrap">{rel}</p>
      </Shell>
    ))
  })

  // An HTML artifact as a document, for the frame on the artifact view and nowhere else. Its policy
  // (above) gives it an opaque origin and no way out, so nothing in it can act as this app.
  app.get('/p/:p/render/*', async (c) => {
    const o = await open(c, deps)
    const { rel } = await artifactFile(c, o, 3)
    if (!isHtml(rel)) throw new HTTPException(404, { message: 'File not found' })
    // Only into a frame. A sandboxed page that is the whole tab can still send that tab
    // to another site, so a browser asking for anything but a frame gets the artifact
    // view instead. Clients that do not say what they are fetching for (curl, tests) are
    // not browsers showing the page, so they are served.
    const dest = c.req.header('Sec-Fetch-Dest')
    if (dest !== undefined && dest !== 'iframe') return c.redirect(`/p/${encodeURIComponent(c.req.param('p'))}/${encPath(rel)}`, 303)
    c.header('Content-Security-Policy', RENDER_CSP)
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('Cache-Control', 'no-store')
    return c.body(new Uint8Array(await o.files.readBytes(rel)), 200, { 'Content-Type': 'text/html; charset=utf-8' })
  })

  // The bytes of an artifact. Only images are sent with a type a browser will show;
  // anything else is a download, so an HTML or SVG artifact never runs in the page's origin.
  app.get('/p/:p/raw/*', async (c) => {
    const o = await open(c, deps)
    const { rel } = await artifactFile(c, o, 3)
    const type = IMAGE_TYPES[path.extname(rel).toLowerCase()]
    const headers: Record<string, string> = type
      ? { 'Content-Type': type }
      : {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${path.basename(rel).replace(/[^\w.-]/g, '_')}"`,
      }
    return c.body(new Uint8Array(await o.files.readBytes(rel)), 200, headers)
  })

  app.get('/p/:p/search', async (c) => {
    const o = await open(c, deps)
    const q = c.req.query('q') ?? ''
    const hits = await search(o.reg, q, SEARCH_LIMIT)
    return page(c, (
      <Shell o={o} title="Search" section="search" query={q}>
        <h1>Search</h1>
        <form method="get" class="row">
          <input type="search" name="q" id="search-q" value={q} aria-label="Search text" />
          <button type="submit">Search</button>
        </form>
        {q.trim()
          ? <p class="muted small">{plural(hits.length, 'matching line')} for “{q.trim()}”{hits.length >= SEARCH_LIMIT && `, showing the first ${SEARCH_LIMIT}`}</p>
          : <p class="muted">Searches the text of tasks, memory, mistakes, sprints and text artifacts. Upper and lower case are treated the same.</p>}
        {hits.length > 0 && (
          <div class="tablewrap">
            <table class="stacked">
              <thead><tr><th>File and line</th><th>Text</th></tr></thead>
              <tbody>
                {hits.map((h) => (
                  <tr>
                    <td class="mono wrap"><a href={hrefFor(o.project.id, o.reg, h.path)}>{h.path}</a>:{h.line}</td>
                    <td class="main wrap">{h.snippet}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Shell>
    ))
  })

  app.get('/p/:p/health', async (c) => {
    const o = await open(c, deps)
    const base = baseOf(o)
    const asked = c.req.query('kind') ?? ''
    const kind = WARNING_KINDS.find((k) => k === asked)
    const rows = kind ? o.warnings.filter((w) => w.kind === kind) : o.warnings
    const notes = checkNotes(o.reg)
    const count = (k: WarningKind) => o.warnings.filter((w) => w.kind === k).length
    return page(c, (
      <Shell o={o} title="Health" section="health">
        <div class="head">
          <h1>Health</h1>
          {o.warnings.length > 0 ? <Chip tone="warn">{plural(o.warnings.length, 'warning')}</Chip> : <Chip tone="ok">No warnings</Chip>}
        </div>
        {o.warnings.length === 0 ? (
          <p class="empty-state">
            Checked {plural(o.reg.tasks.length, 'task')}, {plural(o.reg.memory.length, 'memory file')}, {plural(o.reg.mistakes.length, 'mistake')},
            {' '}{plural(o.reg.sprints.length, 'sprint')} and {plural(o.reg.artifacts.length, 'artifact')} against their indexes and links. Nothing is wrong.
          </p>
        ) : (
          <>
            <div class="chips">
              <a class="chip" href={`${base}/health`} aria-current={kind ? undefined : 'true'}>All {o.warnings.length}</a>
              {WARNING_KINDS.filter((k) => count(k) > 0).map((k) => (
                <a class={`chip ${warningTone(k)}`} href={`${base}/health?kind=${k}`} aria-current={k === kind ? 'true' : undefined}>
                  {WARNING_LABELS[k]} {count(k)}
                </a>
              ))}
            </div>
            <WarningTable o={o} rows={rows} />
          </>
        )}
        {notes.length > 0 && (
          <>
            <h2 class="muted">Notes</h2>
            <p class="muted small">Written in the older register format. These still work and are not warnings.</p>
            <ul class="quiet">{notes.map((n) => <li>{n}</li>)}</ul>
          </>
        )}
      </Shell>
    ))
  })
}
