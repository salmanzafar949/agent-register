import crypto from 'node:crypto'
// The client's connection to the team server: one place that sends requests with the token and the agent's name,
// and turns what goes wrong into three kinds of error a caller can tell apart. The token is only ever put in the
// Authorization header; it is never part of a message, so nothing printed or logged can carry it.

/** The server cannot be reached (or a proxy in front of it says it is down). Nothing is wrong with the request. */
export class OfflineError extends Error {}
/** The token was not accepted. */
export class AuthError extends Error {}
/** The server answered and refused. `code` is the API's error code; `body` is the whole JSON answer. */
export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly body: Record<string, any> = {}) {
    super(message)
  }
}

export interface ApiOptions {
  server: string
  token: string
  agent: string
  /** Give up on one request after this long. Default 20 seconds. */
  timeoutMs?: number
  fetch?: typeof fetch
}

export interface Reply { status: number; headers: Headers; bytes: Uint8Array }

export class Api {
  readonly server: string
  readonly agent: string
  private readonly token: string
  private readonly timeoutMs: number
  private readonly doFetch: typeof fetch

  constructor(o: ApiOptions) {
    this.server = o.server
    this.agent = o.agent
    this.token = o.token
    this.timeoutMs = o.timeoutMs ?? 20_000
    this.doFetch = o.fetch ?? fetch
  }

  /** A short fingerprint of the token, to tell whether it has changed. Not the token. */
  fingerprint(): string {
    return crypto.createHash('sha256').update(this.token).digest('hex').slice(0, 12)
  }

  headers(extra: Record<string, string> = {}): Record<string, string> {
    return { authorization: `Bearer ${this.token}`, 'x-agent': this.agent, ...extra }
  }

  /** The same connection under another agent name. */
  as(agent: string): Api {
    return new Api({ server: this.server, token: this.token, agent, timeoutMs: this.timeoutMs, fetch: this.doFetch })
  }

  /** A request. Resolves for any 2xx; throws OfflineError, AuthError or ApiFailure otherwise. */
  async call(method: string, path: string, init: { json?: unknown; body?: Uint8Array; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<Reply> {
    const headers = this.headers(init.json !== undefined ? { 'content-type': 'application/json', ...init.headers } : init.headers)
    const timeout = AbortSignal.timeout(this.timeoutMs)
    const signal = init.signal ? AbortSignal.any([timeout, init.signal]) : timeout
    let res: Response
    try {
      res = await this.doFetch(`${this.server}/api/v1${path}`, {
        method, headers, signal,
        ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : init.body ? { body: init.body as BodyInit } : {}),
      })
    } catch (e) {
      if (init.signal?.aborted) throw e
      throw new OfflineError(`Cannot reach ${this.server}${reasonOf(e)}.`)
    }
    const bytes = new Uint8Array(await res.arrayBuffer().catch(() => new ArrayBuffer(0)))
    if (res.ok) return { status: res.status, headers: res.headers, bytes }
    if ([502, 503, 504].includes(res.status)) throw new OfflineError(`The server at ${this.server} is not answering (${res.status}).`)
    let body: Record<string, any> = {}
    try { body = JSON.parse(Buffer.from(bytes).toString('utf8')) } catch { /* not JSON */ }
    const code = typeof body.error?.code === 'string' ? body.error.code : `http_${res.status}`
    const message = typeof body.error?.message === 'string' ? body.error.message : `The server answered ${res.status}.`
    if (res.status === 401) throw new AuthError(code === 'invalid_token' ? 'The server does not accept this token. It may have been revoked. Get a new one and run `register login`.' : message)
    throw new ApiFailure(res.status, code, message, body)
  }

  /** Open a long-lived response (the event stream). Resolves with the response once the server has accepted; the caller reads the body. */
  async open(path: string, signal: AbortSignal): Promise<Response> {
    let res: Response
    try {
      res = await this.doFetch(`${this.server}/api/v1${path}`, { headers: this.headers({ accept: 'text/event-stream' }), signal })
    } catch (e) {
      if (signal.aborted) throw e
      throw new OfflineError(`Cannot reach ${this.server}${reasonOf(e)}.`)
    }
    if (res.ok && res.body) return res
    await res.body?.cancel().catch(() => undefined)
    if (res.status === 401) throw new AuthError('The server does not accept this token. Get a new one and run `register login`.')
    if ([502, 503, 504].includes(res.status)) throw new OfflineError(`The server at ${this.server} is not answering (${res.status}).`)
    throw new ApiFailure(res.status, `http_${res.status}`, `The server answered ${res.status}.`)
  }

  async json<T = any>(method: string, path: string, json?: unknown, signal?: AbortSignal): Promise<T> {
    const r = await this.call(method, path, { ...(json !== undefined ? { json } : {}), ...(signal ? { signal } : {}) })
    return (r.bytes.length === 0 ? {} : JSON.parse(Buffer.from(r.bytes).toString('utf8'))) as T
  }
}

function reasonOf(e: unknown): string {
  const err = e as { name?: string; cause?: { code?: string } }
  if (err?.name === 'TimeoutError') return ' (timed out)'
  const code = err?.cause?.code
  return code ? ` (${code})` : ''
}
