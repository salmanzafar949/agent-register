import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { Child } from 'hono/jsx'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { EventBus } from '../core/bus'
import { diskFiles } from '../core/disk-files'
import { type RegisterFiles, withLock } from '../core/files'
import { makeCommitsBehind } from '../core/git'
import { INITIALS } from '../core/ids'
import { type Warning, checkHealth } from '../core/health'
import { registerRoot } from '../core/paths'
import { type Register, loadRegister } from '../core/register'
import { type Config, type Project, hasRegister, loadConfig } from '../projects'
import type { Watcher } from '../watcher'
import { type ProjectRow, projectRows, safeConfig } from './nav'

export interface Deps {
  now: () => Date
  /** Where history events are published and the events stream listens. Default: a bus of the app's own. */
  bus?: EventBus
  /** Told after each write, so that the events it made are published at once. Without one, nothing watches the files. */
  watcher?: Pick<Watcher, 'check' | 'refresh'>
  /** How often the events stream sends a comment line. */
  heartbeatMs?: number
}

/** YYYY-MM-DD in local time. */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

let renderingPath = '/'
let renderingRows: ProjectRow[] = []

/** The address of the page being drawn, for the layout: the project switcher links to the same section elsewhere. */
export const currentPath = (): string => renderingPath

/** What the project switcher shows, read before the page is drawn. */
export const currentRows = (): ProjectRow[] => renderingRows

/**
 * Send a JSX page with the doctype in front. Pages are built from plain, synchronous components, so what
 * they need from the disk is read first: the project the request opened, and the switcher's counts.
 */
export async function page(c: Context, node: Child, status = 200): Promise<Response> {
  const opened = c.get('opened') as Opened | undefined
  const rows = await projectRows(opened?.config ?? safeConfig(), opened?.now ?? (c.get('now') as Date | undefined) ?? new Date(), opened)
  // Rendering is synchronous, so nothing else can run between setting these and reading them.
  renderingPath = new URL(c.req.url).pathname
  renderingRows = rows
  try {
    return c.html(`<!doctype html>${String(node)}`, status as ContentfulStatusCode)
  } finally {
    renderingPath = '/'
    renderingRows = []
  }
}

/**
 * A project's register and its health warnings, read from disk for this request. It is read between
 * writes, not during one, so a page never shows a write half done.
 */
export async function readProject(project: Project, now: Date): Promise<{ root: string; files: RegisterFiles; reg: Register; warnings: Warning[] }> {
  const root = registerRoot(project.path)
  const files = diskFiles(root)
  return withLock(files, async () => {
    const reg = await loadRegister(files)
    const warnings = await checkHealth(reg, { now, commitsBehind: makeCommitsBehind(project.path) })
    return { root, files, reg, warnings }
  })
}

export interface Opened {
  project: Project
  /** The register folder, for showing to a person. Core reads and writes through `files`. */
  root: string
  files: RegisterFiles
  reg: Register
  now: Date
  warnings: Warning[]
  config: Config
}

/** The project named by the `:p` route parameter. Throws a 404 when it is unknown or has no register. */
export async function open(c: Context, deps: Deps): Promise<Opened> {
  const config = loadConfig()
  const project = config.projects.find((p) => p.id === c.req.param('p'))
  if (!project) throw new HTTPException(404, { message: 'Project not found' })
  if (!hasRegister(project.path)) throw new HTTPException(404, { message: `No .register/ folder at ${project.path}` })
  const now = deps.now()
  const opened: Opened = { project, now, config, ...(await readProject(project, now)) }
  c.set('opened', opened)
  return opened
}

/** The text of a posted form's fields. A field that was not sent reads as ''; `has` tells the two apart. */
export interface FormFields { (key: string): string; has(key: string): boolean }

export async function formOf(c: Context): Promise<FormFields> {
  const body = await c.req.parseBody()
  const get = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : '')
  return Object.assign(get, { has: (key: string) => typeof body[key] === 'string' })
}

export const tagList = (s: string): string[] => s.split(',').map((t) => t.trim()).filter(Boolean)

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

/** Text from a form field as it is stored: \n line endings, and a line break at the end when there is any text. */
export function textOf(s: string): string {
  const text = s.replace(/\r\n?/g, '\n')
  return text === '' || text.endsWith('\n') ? text : `${text}\n`
}
