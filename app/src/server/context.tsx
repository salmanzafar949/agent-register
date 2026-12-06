import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { Child } from 'hono/jsx'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { EventBus } from '../core/bus'
import { type RegisterFiles, readConsistent } from '../core/files'
import { type Warning, checkHealth } from '../core/health'
import { type Register, loadRegister } from '../core/register'
import type { Watcher } from '../watcher'
import { type ProjectRow, projectRows } from './nav'
import { type Capabilities, NOBODY, type Viewer, type Workspace, type WorkspaceProject } from './workspace'

export { identity } from './workspace'

export interface Deps {
  now: () => Date
  /** Where history events are published and the events stream listens. Default: a bus of the app's own. */
  bus?: EventBus
  /** Told after each write, so that the events it made are published at once. Without one, nothing watches the files. */
  watcher?: Pick<Watcher, 'check' | 'refresh'>
  /** How often the events stream sends a comment line. */
  heartbeatMs?: number
  /** Where projects, files and people come from. Default: this machine's folders and project list. */
  workspace?: Workspace
}

/** YYYY-MM-DD in local time. */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** What the layout needs to draw a page, read before it is drawn: rendering is synchronous. */
export interface RenderState { path: string; rows: ProjectRow[]; viewer: Viewer; caps: Capabilities | undefined }

const EMPTY_STATE: RenderState = { path: '/', rows: [], viewer: NOBODY, caps: undefined }
let rendering: RenderState = EMPTY_STATE

/** The address of the page being drawn, for the layout: the project switcher links to the same section elsewhere. */
export const currentPath = (): string => rendering.path

/** What the project switcher shows, read before the page is drawn. */
export const currentRows = (): ProjectRow[] => rendering.rows

/** Who is looking at the page being drawn, and what the way of running it supports. */
export const currentViewer = (): Viewer => rendering.viewer
export const currentCaps = (): Capabilities | undefined => rendering.caps

/** The workspace and viewer the request was set up with (see createApp). */
export const workspaceOf = (c: Context): Workspace => c.get('workspace') as Workspace
export const viewerOf = (c: Context): Viewer => (c.get('viewer') as Viewer | undefined) ?? NOBODY

/**
 * Send a JSX page with the doctype in front. Pages are built from plain, synchronous components, so what
 * they need from the database or disk is read first: the project the request opened, and the switcher's counts.
 */
export async function page(c: Context, node: Child, status = 200): Promise<Response> {
  const opened = c.get('opened') as Opened | undefined
  const ws = c.get('workspace') as Workspace | undefined
  const viewer = viewerOf(c)
  const now = opened?.now ?? (c.get('now') as Date | undefined) ?? new Date()
  const rows = ws && c.get('viewer') ? await projectRows(ws, viewer, now, opened) : []
  // Rendering is synchronous, so nothing else can run between setting these and reading them.
  rendering = { path: new URL(c.req.url).pathname, rows, viewer, caps: ws?.caps }
  try {
    return c.html(`<!doctype html>${String(node)}`, status as ContentfulStatusCode)
  } finally {
    rendering = EMPTY_STATE
  }
}

/**
 * A project's register and its health warnings, read for this request. It is read between
 * writes, not during one, so a page never shows a write half done.
 */
export async function readProject(
  ws: Workspace, viewer: Viewer, project: WorkspaceProject, now: Date,
): Promise<{ root: string; files: RegisterFiles; reg: Register; warnings: Warning[] }> {
  const files = await ws.files(viewer, project.id)
  if (!files) throw new HTTPException(404, { message: 'Project not found' })
  // A read at one revision that takes no write lock: a slow page never holds up a writer.
  return readConsistent(files, async () => {
    const reg = await loadRegister(files)
    const warnings = await checkHealth(reg, { now, commitsBehind: ws.commitsBehind?.(project) })
    return { root: files.label, files, reg, warnings }
  })
}

export interface Opened {
  project: WorkspaceProject
  /** Where the register is, for showing to a person. Core reads and writes through `files`. */
  root: string
  files: RegisterFiles
  reg: Register
  now: Date
  warnings: Warning[]
  viewer: Viewer
  caps: Capabilities
}

/** The project named by the `:p` route parameter. Throws a 404 when it is unknown, not the viewer's, or has no register. */
export async function open(c: Context, deps: Deps): Promise<Opened> {
  const ws = workspaceOf(c)
  const viewer = viewerOf(c)
  const project = (await ws.projects(viewer)).find((p) => p.id === c.req.param('p'))
  if (!project) throw new HTTPException(404, { message: 'Project not found' })
  if (project.unavailable) throw new HTTPException(404, { message: project.location ? `No .register/ folder at ${project.location}` : project.unavailable })
  const now = deps.now()
  const opened: Opened = { project, now, viewer, caps: ws.caps, ...(await readProject(ws, viewer, project, now)) }
  c.set('opened', opened)
  return opened
}

/**
 * The files to use for a change the person has confirmed over someone else's live lock: where the server records
 * overrides, the events the change makes say whose lock it was. Plain files (local mode) are returned as they are.
 */
export function overriding(files: RegisterFiles, holder: string | undefined): RegisterFiles {
  const f = files as RegisterFiles & { overriding?: (holder: string) => RegisterFiles }
  return holder && f.overriding ? f.overriding(holder) : files
}

/** The text of a posted form's fields. A field that was not sent reads as ''; `has` tells the two apart. */
export interface FormFields { (key: string): string; has(key: string): boolean }

export async function formOf(c: Context): Promise<FormFields> {
  const body = await c.req.parseBody()
  const get = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : '')
  return Object.assign(get, { has: (key: string) => typeof body[key] === 'string' })
}

export const tagList = (s: string): string[] => s.split(',').map((t) => t.trim()).filter(Boolean)

/** Text from a form field as it is stored: \n line endings, and a line break at the end when there is any text. */
export function textOf(s: string): string {
  const text = s.replace(/\r\n?/g, '\n')
  return text === '' || text.endsWith('\n') ? text : `${text}\n`
}
