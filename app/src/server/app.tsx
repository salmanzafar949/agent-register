import fs from 'node:fs'
import { type Context, Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { createEventBus } from '../core/bus'
import { PathEscapeError } from '../core/paths'
import { RegisterNotFoundError } from '../core/register'
import { NotFoundError } from '../core/write'
import { boardRoutes } from './board-routes'
import { browseRoutes } from './browse-routes'
import { type Deps, page } from './context'
import { editRoutes } from './edit-routes'
import { eventRoutes } from './event-routes'
import { importRoutes } from './import-routes'
import { Layout, SCRIPT_PATH } from './layout'
import { projectRoutes } from './project-routes'
import { LOCAL_HOSTS, LocalWorkspace, type Security, type Workspace } from './workspace'
import { readRoutes } from './read-routes'
import { sprintRoutes } from './sprint-routes'
import { webhookRoutes } from './webhook-routes'

// One script, the app's own, from the app's own origin: nothing inline, nothing from
// anywhere else. It may talk only to this origin (the events stream, and the page it is on).
const CSP =
  "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; frame-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

const SCRIPT = fs.readFileSync(new URL('./static/board.js', import.meta.url), 'utf8')

function parseHost(host: string): URL | undefined {
  try {
    return new URL(`http://${host}`)
  } catch {
    return undefined
  }
}

function sameOrigin(origin: string | undefined, host: string, security: Security): boolean {
  if (!origin) return false
  try {
    const o = new URL(origin)
    if (security.publicUrl && o.origin === security.publicUrl.origin) return true
    // https only where the server was told its address is https (a proxy ends TLS in front of it).
    const secure = security.publicUrl?.protocol === 'https:'
    return (o.protocol === 'http:' || (secure && o.protocol === 'https:')) && o.host === host
  } catch {
    return false
  }
}

/** Where the JSON API lives. It takes a token in a header, never a cookie, so it needs no Origin check. */
const API_PREFIX = '/api/v1/'

export function createApp(given: Deps = { now: () => new Date() }): Hono {
  const ws: Workspace = given.workspace ?? new LocalWorkspace()
  const deps: Deps = { ...given, workspace: ws }
  const app = new Hono()
  const allowedHosts = new Set([...LOCAL_HOSTS, ...ws.security.allowedHosts])

  app.use('*', async (c, next) => {
    // The time of this request, for the pages that have no project to take it from.
    ;(c as Context<any>).set('now', deps.now())
    ;(c as Context<any>).set('workspace', ws)
    c.header('Content-Security-Policy', CSP)
    c.header('X-Content-Type-Options', 'nosniff')
    // Not `no-referrer`: under it a browser sends `Origin: null` with a form post, and the
    // check below would refuse the app's own forms. No other site is sent a referrer either way.
    c.header('Referrer-Policy', 'same-origin')
    // Pages and API answers that belong to a signed-in person are never kept by a cache.
    if (ws.mode === 'server') c.header('Cache-Control', 'no-store')
    // A page on another site can point a host name at the server (DNS rebinding) or post
    // a form here. The first shows up as a foreign Host, the second as a foreign Origin.
    const url = new URL(c.req.url)
    const header = c.req.header('host')
    const host = header === undefined ? url : parseHost(header)
    if (!host || !allowedHosts.has(host.hostname) || !allowedHosts.has(url.hostname)) return c.text('Forbidden host', 403)
    const isApi = url.pathname.startsWith(API_PREFIX)
    if (!isApi && c.req.method !== 'GET' && c.req.method !== 'HEAD' && !sameOrigin(c.req.header('origin'), host.host, ws.security)) {
      return c.text('Cross-origin request rejected', 403)
    }
    // Before a write, look at what an agent may have changed in the files already, so that
    // history says who changed what in the order it happened.
    const isWrite = deps.watcher && c.req.method !== 'GET' && c.req.method !== 'HEAD'
    const project = isWrite ? /^\/p\/([^/]+)\//.exec(url.pathname) : null
    if (project) {
      try {
        await deps.watcher!.check(decodeURIComponent(project[1]))
      } catch (e) {
        console.error(e)
      }
    }
    await next()
    // A write has just been made, or refused. Tell the watcher now, so that the events
    // reach open boards at once and not when it next looks at the folder.
    if (deps.watcher && isWrite) {
      try {
        if (project) await deps.watcher.check(decodeURIComponent(project[1]))
        else await deps.watcher.refresh()
      } catch (e) {
        console.error(e)
      }
    }
  })

  // Checked for changes on each load, so an edit to the script is not hidden by a cached copy.
  app.get(SCRIPT_PATH, (c) => c.body(SCRIPT, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }))

  // Sign-in and the API: reachable without a session, each with its own check.
  ws.mountOpenRoutes?.(app)

  // Everything after this needs a person. In local mode that is always the one saved on this machine.
  app.use('*', async (c, next) => {
    const viewer = await ws.viewerOf(c)
    if (!viewer) {
      const url = new URL(c.req.url)
      if ((c.req.method === 'GET' || c.req.method === 'HEAD') && !url.pathname.endsWith('/events')) {
        return c.redirect(`/sign-in?next=${encodeURIComponent(`${url.pathname}${url.search}`)}`, 303)
      }
      return c.text('Sign in required', 401)
    }
    ;(c as Context<any>).set('viewer', viewer)
    await next()
  })

  eventRoutes(app, deps.bus ?? createEventBus(), deps.heartbeatMs)

  projectRoutes(app, deps)
  // Lists the machine's own folders: only for one person on their own machine.
  if (ws.caps.folderPicker) browseRoutes(app)
  // Before the read routes, so that /tasks/new is not taken for /tasks/:id.
  editRoutes(app, deps)
  boardRoutes(app, deps)
  sprintRoutes(app, deps)
  if (ws.caps.importMemory) importRoutes(app, deps)
  if (ws.caps.webhooks) webhookRoutes(app, deps)
  readRoutes(app, deps)

  const errorPage = (c: Context, status: number, message: string) =>
    page(c, (
      <Layout title="Error" crumb="Error">
        <div class="empty-state error-page">
          <span class="error-code">{status}</span>
          <h1>{message}</h1>
          <a class="btn ghost" href="/">Back to projects</a>
        </div>
      </Layout>
    ), status)

  app.notFound((c) => errorPage(c, 404, 'Page not found'))
  app.onError((err, c) => {
    if (err instanceof HTTPException) return errorPage(c, err.status, err.message)
    if (err instanceof PathEscapeError) return errorPage(c, 400, 'That path is outside the register')
    if (err instanceof NotFoundError || err instanceof RegisterNotFoundError) return errorPage(c, 404, err.message)
    console.error(err)
    return errorPage(c, 500, err.message)
  })

  return app
}
