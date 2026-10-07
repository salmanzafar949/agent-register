import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { Child } from 'hono/jsx'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { EventBus } from '../core/bus'
import { makeCommitsBehind } from '../core/git'
import { INITIALS } from '../core/ids'
import { type Warning, checkHealth } from '../core/health'
import { registerRoot } from '../core/paths'
import { type Register, loadRegister } from '../core/register'
import { type Config, type Project, hasRegister, loadConfig } from '../projects'
import type { Watcher } from '../watcher'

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

/** The address of the page being drawn, for the layout: the project switcher links to the same section elsewhere. */
export const currentPath = (): string => renderingPath

/** Send a JSX page with the doctype in front. Pages are built from plain, synchronous components. */
export function page(c: Context, node: Child, status = 200): Response {
  // Rendering is synchronous, so nothing else can run between setting this and reading it.
  renderingPath = new URL(c.req.url).pathname
  try {
    return c.html(`<!doctype html>${String(node)}`, status as ContentfulStatusCode)
  } finally {
    renderingPath = '/'
  }
}

/** A project's register and its health warnings, read from disk for this request. */
export function readProject(project: Project, now: Date): { root: string; reg: Register; warnings: Warning[] } {
  const root = registerRoot(project.path)
  const reg = loadRegister(root)
  const warnings = checkHealth(reg, { now, commitsBehind: makeCommitsBehind(project.path) })
  return { root, reg, warnings }
}

export interface Opened {
  project: Project
  root: string
  reg: Register
  now: Date
  warnings: Warning[]
  config: Config
}

/** The project named by the `:p` route parameter. Throws a 404 when it is unknown or has no register. */
export function open(c: Context, deps: Deps): Opened {
  const config = loadConfig()
  const project = config.projects.find((p) => p.id === c.req.param('p'))
  if (!project) throw new HTTPException(404, { message: 'Project not found' })
  if (!hasRegister(project.path)) throw new HTTPException(404, { message: `No .register/ folder at ${project.path}` })
  const now = deps.now()
  return { project, now, config, ...readProject(project, now) }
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
