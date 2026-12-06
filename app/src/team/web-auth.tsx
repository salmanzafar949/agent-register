// Signing in on the web: paste a token, get a session cookie. The cookie is HttpOnly, SameSite=Strict, Path=/,
// and Secure when the address people use is https. Only the cookie's hash is stored (see sql/people.ts).
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { formOf, page } from '../server/context'
import { Layout } from '../server/layout'
import { authenticateToken, createSession, endSession } from '../sql/people'
import type { ServerWorkspace } from './server-workspace'

export const SESSION_COOKIE = 'agr_session'

/** The largest form post the pages accept in server mode. */
const FORM_LIMIT = 4 * 1024 * 1024

export const readSession = (c: Context): string | undefined => getCookie(c, SESSION_COOKIE)

function cookieAttributes(ws: ServerWorkspace, expiresAt: number) {
  return {
    httpOnly: true,
    sameSite: 'Strict' as const,
    path: '/',
    secure: ws.secureCookies,
    maxAge: Math.max(0, Math.floor((expiresAt - ws.now) / 1000)),
  }
}

export function setSessionCookie(c: Context, ws: ServerWorkspace, token: string, expiresAt: number): void {
  setCookie(c, SESSION_COOKIE, token, cookieAttributes(ws, expiresAt))
}

/** A session in use was renewed: send the cookie again with its new end. */
export const renewSessionCookie = setSessionCookie

/** The address of the client, for rate limiting. Behind a proxy of the operator's own, the last X-Forwarded-For entry is the proxy's view of it. */
export function clientAddress(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = c.req.header('x-forwarded-for')
    const last = forwarded?.split(',').pop()?.trim()
    if (last) return last
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming
  return incoming?.socket?.remoteAddress ?? 'unknown'
}

/** Where to go after signing in: a path on this server, never another site. */
export function safeNext(next: string | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\') || /[\r\n\t]/.test(next)) return '/'
  if (next.startsWith('/sign-in') || next.startsWith('/api/')) return '/'
  return next
}

function SignIn({ error, next }: { error?: string; next: string }) {
  return (
    <Layout title="Sign in" bare>
      <h1>Sign in</h1>
      <p class="muted">Paste your access token. Whoever runs this server made it for you with <span class="mono">register-server</span>.</p>
      {error && <p class="note bad" role="alert">{error}</p>}
      <form method="post" action="/sign-in">
        <input type="hidden" name="next" value={next} />
        <label>Token
          <input type="password" name="token" id="token" autocomplete="off" autocapitalize="off" spellcheck={false} required autofocus />
        </label>
        <button type="submit">Sign in</button>
      </form>
    </Layout>
  )
}

export function signInRoutes(app: Hono, ws: ServerWorkspace): void {
  // Form posts to the pages are small; a huge one is refused before it is read.
  app.use('*', async (c, next) => {
    if (c.req.method === 'POST' && !new URL(c.req.url).pathname.startsWith('/api/')) {
      return bodyLimit({ maxSize: FORM_LIMIT, onError: (cc) => cc.text('That request is too large', 413) })(c, next)
    }
    await next()
  })

  app.get('/sign-in', async (c) => {
    const next = safeNext(c.req.query('next'))
    if (await ws.viewerOf(c)) return c.redirect(next, 303)
    return page(c, <SignIn next={next} />)
  })

  app.post('/sign-in', async (c) => {
    const f = await formOf(c)
    const next = safeNext(f('next'))
    const address = clientAddress(c, ws.trustProxy)
    const wait = ws.signInLimiter.retryAfterMs(address)
    if (wait > 0) {
      c.header('Retry-After', String(Math.ceil(wait / 1000)))
      return page(c, <SignIn next={next} error="Too many failed attempts. Wait a while, then try again." />, 429)
    }
    const found = await authenticateToken(ws.db, f('token').trim(), ws.now)
    if (!found) {
      ws.signInLimiter.fail(address)
      return page(c, <SignIn next={next} error="That token was not accepted." />, 401)
    }
    const session = await createSession(ws.db, found.person.id, ws.now)
    setSessionCookie(c, ws, session.token, session.expiresAt)
    return c.redirect(next, 303)
  })

  app.post('/sign-out', async (c) => {
    const cookie = readSession(c)
    if (cookie) await endSession(ws.db, cookie)
    deleteCookie(c, SESSION_COOKIE, { path: '/', secure: ws.secureCookies })
    return c.redirect('/sign-in', 303)
  })
}
