// The JSON API a sync client uses, under /api/v1. A token goes in `Authorization: Bearer`; the agent names itself in
// `X-Agent`, and what is recorded as the author is `<agent>/<code>`. No cookies are read here and no CORS headers are
// sent: this is not an API for pages on other sites. Every error is JSON: { error: { code, message } }.
import { type Context, Hono } from 'hono'
import { ConflictError, FileNotFoundError, PathEscapeError, normalizePath } from '../core/files'
import { hashOf } from '../core/parse'
import { type Person, authenticateToken, isMember, projectsOf } from '../sql/people'
import { PathBlockedError } from '../sql/sql-files'
import { clientAddress } from './web-auth'
import type { ServerWorkspace } from './server-workspace'
import { GuardedFiles, WriteRefusedError, type Writer } from './write-guard'

/** The largest file the API accepts or the batch carries. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024
/** The most a single `files:read` or batch carries, in bytes of file content. */
export const MAX_TRANSFER_BYTES = 8 * 1024 * 1024
export const MAX_READ_PATHS = 100
export const MAX_BATCH_OPS = 100
const DEFAULT_PAGE = 500
const MAX_PAGE = 1000
const MAX_PATH_CHARS = 512

class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message)
  }
}

interface Caller { person: Person; agent: string; by: string; writer: Writer }

const respondError = (c: Context, e: ApiError) => c.json({ error: { code: e.code, message: e.message }, ...e.extra }, e.status as 400)

function parseRev(value: string | undefined, what: string): number | undefined {
  if (value === undefined) return undefined
  if (!/^\d{1,15}$/.test(value.trim())) throw new ApiError(400, 'bad_request', `${what} must be a whole number, 0 or more.`)
  return Number(value.trim())
}

/** A path from the request, made canonical. Never empty. */
function cleanPath(raw: string): string {
  if (raw.length > MAX_PATH_CHARS * 3) throw new ApiError(400, 'bad_path', 'That path is too long.')
  let path: string
  try {
    path = normalizePath(raw)
  } catch (e) {
    if (e instanceof PathEscapeError) throw new ApiError(400, 'bad_path', 'That path is outside the register.')
    throw e
  }
  // eslint-disable-next-line no-control-regex
  if (path === '' || path.length > MAX_PATH_CHARS || /[\u0000-\u001f\u007f\\]/.test(path)) throw new ApiError(400, 'bad_path', 'That is not a path to a file in the register.')
  return path
}

/** The path after `/files/` in the request address, decoded one segment at a time. */
function pathOfRequest(c: Context, project: string): string {
  const pathname = new URL(c.req.url).pathname
  const marker = `/p/${encodeURIComponent(project)}/files/`
  const at = pathname.indexOf(marker)
  const rest = pathname.slice(at + marker.length)
  try {
    return cleanPath(rest.split('/').map(decodeURIComponent).join('/'))
  } catch (e) {
    if (e instanceof URIError) throw new ApiError(400, 'bad_path', 'That path is not valid.')
    throw e
  }
}

/** The request body, refused as soon as it is over `max` bytes. */
async function readBody(c: Context, max: number): Promise<Uint8Array> {
  const declared = c.req.header('content-length')
  if (declared !== undefined && Number(declared) > max) throw new ApiError(413, 'too_large', `The body is over the limit of ${max} bytes.`)
  const body = c.req.raw.body
  if (!body) return new Uint8Array(0)
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel().catch(() => undefined)
      throw new ApiError(413, 'too_large', `The body is over the limit of ${max} bytes.`)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

async function readJson(c: Context, max: number): Promise<Record<string, unknown>> {
  const bytes = await readBody(c, max)
  let value: unknown
  try {
    value = JSON.parse(Buffer.from(bytes).toString('utf8'))
  } catch {
    throw new ApiError(400, 'bad_request', 'The body is not valid JSON.')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400, 'bad_request', 'The body must be a JSON object.')
  return value as Record<string, unknown>
}

const hashBytes = (bytes: Uint8Array): string => hashOf(Buffer.from(bytes).toString('utf8'))

/** What a failed write means to a caller. */
function writeError(e: unknown, current?: () => Promise<Record<string, unknown>>): Promise<ApiError> | ApiError {
  if (e instanceof ApiError) return e
  if (e instanceof WriteRefusedError) return new ApiError(403, e.code, e.message)
  if (e instanceof PathEscapeError) return new ApiError(400, 'bad_path', 'That path is outside the register.')
  if (e instanceof FileNotFoundError) return new ApiError(404, 'file_not_found', e.message)
  if (e instanceof PathBlockedError) return new ApiError(409, 'path_conflict', e.message)
  if (e instanceof ConflictError) {
    return (async () => new ApiError(409, 'conflict', e.message, current ? await current() : {}))()
  }
  throw e
}

export function apiRoutes(app: Hono, ws: ServerWorkspace): void {
  const api = new Hono()
  const db = ws.db

  api.onError((err, c) => {
    if (err instanceof ApiError) return respondError(c, err)
    console.error(err)
    return respondError(c, new ApiError(500, 'server_error', 'Something went wrong on the server.'))
  })

  // Who is calling: a valid token, from an address that has not failed too often.
  api.use('*', async (c, next) => {
    const address = clientAddress(c, ws.trustProxy)
    const wait = ws.tokenLimiter.retryAfterMs(address)
    if (wait > 0) {
      c.header('Retry-After', String(Math.ceil(wait / 1000)))
      throw new ApiError(429, 'rate_limited', 'Too many failed attempts from this address. Wait a while, then try again.')
    }
    const header = c.req.header('authorization')
    const token = header ? /^Bearer\s+(\S+)$/i.exec(header)?.[1] : undefined
    if (!token) throw new ApiError(401, 'unauthorized', 'Send your token as "Authorization: Bearer <token>".')
    const found = await authenticateToken(db, token, ws.now)
    if (!found) {
      ws.tokenLimiter.fail(address)
      throw new ApiError(401, 'invalid_token', 'That token is not valid.')
    }
    const rawAgent = c.req.header('x-agent')?.trim() ?? ''
    if (rawAgent !== '' && !/^[A-Za-z0-9-]{1,40}$/.test(rawAgent)) {
      throw new ApiError(400, 'bad_agent', 'X-Agent is letters, digits and hyphens, up to 40 characters.')
    }
    const agent = (rawAgent || 'agent').toLowerCase()
    const by = `${agent}/${found.person.code}`
    const caller: Caller = { person: found.person, agent, by, writer: { personId: found.person.id, code: found.person.code, agent, by } }
    ;(c as Context<any>).set('caller', caller)
    await next()
  })

  const callerOf = (c: Context) => c.get('caller') as Caller

  // A project the caller is a member of. Anything else is "not found", the same for a project that is not there.
  const projectOf = async (c: Context): Promise<{ id: string; files: GuardedFiles }> => {
    const id = c.req.param('p') ?? ''
    const caller = callerOf(c)
    if (!(await isMember(db, id, caller.person.id))) throw new ApiError(404, 'project_not_found', 'There is no such project.')
    return { id, files: new GuardedFiles(ws.sqlFiles(id), db, id, caller.writer, 'api') }
  }

  const projectRev = async (id: string): Promise<number> => Number((await db.get<{ rev: number }>('SELECT rev FROM projects WHERE id = ?', [id]))?.rev ?? 0)

  const currentOf = (id: string, path: string) => async () => {
    const row = await db.get<{ rev: number; deleted: number; hash: string }>('SELECT rev, deleted, hash FROM files WHERE project = ? AND path = ?', [id, path])
    const live = row && Number(row.deleted) === 0
    return { current_rev: live ? Number(row.rev) : 0, ...(live ? { current_hash: row.hash } : {}), project_rev: await projectRev(id) }
  }

  api.get('/me', (c) => {
    const { person, agent, by } = callerOf(c)
    return c.json({ person: { name: person.name, code: person.code }, agent, by })
  })

  api.get('/projects', async (c) => {
    const projects = await projectsOf(db, callerOf(c).person.id)
    return c.json({ projects: projects.map((p) => ({ id: p.id, name: p.name, rev: p.rev })) })
  })

  api.get('/p/:p/rev', async (c) => {
    const { id } = await projectOf(c)
    return c.json({ rev: await projectRev(id) })
  })

  api.get('/p/:p/changes', async (c) => {
    const { id } = await projectOf(c)
    const since = parseRev(c.req.query('since'), 'since') ?? 0
    const asked = c.req.query('limit')
    const limit = Math.min(parseRev(asked, 'limit') || DEFAULT_PAGE, MAX_PAGE)
    const rows = await db.all<{ path: string; rev: number; deleted: number; changed_by: string | null; hash: string; size: number }>(
      'SELECT path, rev, deleted, changed_by, hash, size FROM files WHERE project = ? AND rev > ? ORDER BY rev LIMIT ?',
      [id, since, limit + 1],
    )
    const page = rows.slice(0, limit)
    return c.json({
      project_rev: await projectRev(id),
      changes: page.map((r) => {
        const deleted = Number(r.deleted) === 1
        return { path: r.path, rev: Number(r.rev), deleted, by: r.changed_by, ...(deleted ? {} : { hash: r.hash, size: Number(r.size) }) }
      }),
      more: rows.length > limit,
      next_since: page.length > 0 ? Number(page[page.length - 1]!.rev) : since,
    })
  })

  api.get('/p/:p/files/*', async (c) => {
    const { id } = await projectOf(c)
    const path = pathOfRequest(c, id)
    const row = await db.get<{ content: Uint8Array; rev: number; hash: string }>('SELECT content, rev, hash FROM files WHERE project = ? AND path = ? AND deleted = 0', [id, path])
    if (!row) throw new ApiError(404, 'file_not_found', 'There is no such file.')
    return c.body(new Uint8Array(row.content), 200, {
      'Content-Type': 'application/octet-stream',
      'X-Register-Rev': String(row.rev),
      'X-Register-Hash': row.hash,
    })
  })

  api.post('/p/:p/files:read', async (c) => {
    const { id } = await projectOf(c)
    const body = await readJson(c, 1024 * 1024)
    const asked = body.paths
    if (!Array.isArray(asked) || asked.length === 0 || asked.some((p) => typeof p !== 'string')) throw new ApiError(400, 'bad_request', '"paths" must be a list of paths.')
    if (asked.length > MAX_READ_PATHS) throw new ApiError(400, 'too_many_paths', `Ask for at most ${MAX_READ_PATHS} paths at a time.`)
    const paths = [...new Set((asked as string[]).map(cleanPath))]
    const files: { path: string; rev: number; hash: string; size: number; content_base64: string }[] = []
    const missing: string[] = []
    let used = 0
    let next: string[] | null = null
    for (const [i, path] of paths.entries()) {
      const row = await db.get<{ content: Uint8Array; rev: number; hash: string; size: number }>(
        'SELECT content, rev, hash, size FROM files WHERE project = ? AND path = ? AND deleted = 0', [id, path],
      )
      if (!row) { missing.push(path); continue }
      // The first file always goes, so that a request makes progress; later ones wait for the next call when the budget is spent.
      if (files.length > 0 && used + Number(row.size) > MAX_TRANSFER_BYTES) { next = paths.slice(i); break }
      used += Number(row.size)
      files.push({ path, rev: Number(row.rev), hash: row.hash, size: Number(row.size), content_base64: Buffer.from(row.content).toString('base64') })
    }
    return c.json({ project_rev: await projectRev(id), files, missing, next })
  })

  api.put('/p/:p/files/*', async (c) => {
    const { id, files } = await projectOf(c)
    const path = pathOfRequest(c, id)
    const given = c.req.header('if-match-rev')
    if (given === undefined) throw new ApiError(428, 'rev_required', 'Send If-Match-Rev: the revision you based this on, or 0 if the file must not exist.')
    const ifRev = parseRev(given, 'If-Match-Rev')!
    const bytes = await readBody(c, MAX_FILE_BYTES)
    try {
      const result = await files.write(path, bytes, { ifRev })
      return c.json({ path, rev: result.rev, hash: hashBytes(bytes), size: bytes.length }, ifRev === 0 ? 201 : 200)
    } catch (e) {
      throw await writeError(e, currentOf(id, path))
    }
  })

  api.delete('/p/:p/files/*', async (c) => {
    const { id, files } = await projectOf(c)
    const path = pathOfRequest(c, id)
    const given = c.req.header('if-match-rev')
    if (given === undefined) throw new ApiError(428, 'rev_required', 'Send If-Match-Rev: the revision of the file you are removing.')
    const ifRev = parseRev(given, 'If-Match-Rev')!
    if (ifRev === 0) throw new ApiError(400, 'bad_request', 'A file that must not exist cannot be removed; If-Match-Rev is its revision, 1 or more.')
    try {
      const result = await files.remove(path, { ifRev })
      return c.json({ path, rev: result.rev, deleted: true })
    } catch (e) {
      throw await writeError(e, currentOf(id, path))
    }
  })

  // Several writes and removals as one unit of work: all of them happen, or none do.
  api.post('/p/:p/batch', async (c) => {
    const { id, files } = await projectOf(c)
    const body = await readJson(c, Math.ceil(MAX_TRANSFER_BYTES * 1.4) + 1024 * 1024)
    const ops = body.ops
    if (!Array.isArray(ops) || ops.length === 0) throw new ApiError(400, 'bad_request', '"ops" must be a list of writes and removals.')
    if (ops.length > MAX_BATCH_OPS) throw new ApiError(400, 'too_many_ops', `A batch has at most ${MAX_BATCH_OPS} operations.`)
    interface Op { op: 'put' | 'delete'; path: string; ifRev: number; bytes?: Uint8Array }
    const parsed: Op[] = []
    const seen = new Set<string>()
    let total = 0
    for (const [i, raw] of ops.entries()) {
      const where = `operation ${i}`
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new ApiError(400, 'bad_request', `${where} must be an object.`, { failed: { index: i } })
      const o = raw as Record<string, unknown>
      if ((o.op !== 'put' && o.op !== 'delete') || typeof o.path !== 'string') throw new ApiError(400, 'bad_request', `${where} needs "op" (put or delete) and "path".`, { failed: { index: i } })
      if (typeof o.if_rev !== 'number' || !Number.isInteger(o.if_rev) || o.if_rev < 0 || (o.op === 'delete' && o.if_rev === 0)) {
        throw new ApiError(400, 'bad_request', `${where} needs "if_rev", the revision it is based on (0 for a new file; 1 or more to remove one).`, { failed: { index: i } })
      }
      const path = cleanPath(o.path)
      if (seen.has(path)) throw new ApiError(400, 'duplicate_path', `${path} appears twice in the batch.`, { failed: { index: i, path } })
      seen.add(path)
      let bytes: Uint8Array | undefined
      if (o.op === 'put') {
        if (typeof o.content === 'string' && o.content_base64 === undefined) bytes = Buffer.from(o.content, 'utf8')
        else if (typeof o.content_base64 === 'string' && o.content === undefined) bytes = Buffer.from(o.content_base64, 'base64')
        else throw new ApiError(400, 'bad_request', `${where} is a put and needs "content" (text) or "content_base64", not both.`, { failed: { index: i } })
        if (bytes.length > MAX_FILE_BYTES) throw new ApiError(413, 'too_large', `${path} is over the limit of ${MAX_FILE_BYTES} bytes.`, { failed: { index: i, path } })
        total += bytes.length
      }
      parsed.push({ op: o.op, path, ifRev: o.if_rev, ...(bytes ? { bytes } : {}) })
    }
    if (total > MAX_TRANSFER_BYTES) throw new ApiError(413, 'too_large', `A batch carries at most ${MAX_TRANSFER_BYTES} bytes of content.`)

    let at = 0
    try {
      const results = await files.exclusive(async () => {
        const out: Record<string, unknown>[] = []
        for (at = 0; at < parsed.length; at++) {
          const op = parsed[at]!
          if (op.op === 'put') {
            const r = await files.write(op.path, op.bytes!, { ifRev: op.ifRev })
            out.push({ op: 'put', path: op.path, rev: r.rev, hash: hashBytes(op.bytes!), size: op.bytes!.length })
          } else {
            const r = await files.remove(op.path, { ifRev: op.ifRev })
            out.push({ op: 'delete', path: op.path, rev: r.rev, deleted: true })
          }
        }
        return out
      })
      return c.json({ results, project_rev: await projectRev(id) })
    } catch (e) {
      const failed = parsed[at]!
      const err = await writeError(e, currentOf(id, failed.path))
      throw new ApiError(err.status, err.code, `${err.message} Nothing in the batch was applied.`, { ...err.extra, failed: { index: at, path: failed.path } })
    }
  })

  api.all('*', () => {
    throw new ApiError(404, 'not_found', 'There is no such route.')
  })

  app.route('/api/v1', api)
}
