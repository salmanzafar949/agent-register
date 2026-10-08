// Pieces of the JSON API that more than one route file uses: the error type, the caller, reading a body.
import type { Context } from 'hono'
import type { Person } from '../sql/people'
import type { Writer } from './write-guard'

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message)
  }
}

export interface Caller { person: Person; agent: string; by: string; writer: Writer }

export const respondError = (c: Context, e: ApiError) => c.json({ error: { code: e.code, message: e.message }, ...e.extra }, e.status as 400)

export function parseRev(value: string | undefined, what: string): number | undefined {
  if (value === undefined) return undefined
  if (!/^\d{1,15}$/.test(value.trim())) throw new ApiError(400, 'bad_request', `${what} must be a whole number, 0 or more.`)
  return Number(value.trim())
}

/** The request body, refused as soon as it is over `max` bytes. */
export async function readBody(c: Context, max: number): Promise<Uint8Array> {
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

export async function readJson(c: Context, max: number): Promise<Record<string, unknown>> {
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

/** Like `readJson`, but a request with no body at all is an empty object (for operations whose options are all optional). */
export async function optionalJson(c: Context, max: number): Promise<Record<string, unknown>> {
  const bytes = await readBody(c, max)
  if (bytes.length === 0 || Buffer.from(bytes).toString('utf8').trim() === '') return {}
  let value: unknown
  try {
    value = JSON.parse(Buffer.from(bytes).toString('utf8'))
  } catch {
    throw new ApiError(400, 'bad_request', 'The body is not valid JSON.')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400, 'bad_request', 'The body must be a JSON object.')
  return value as Record<string, unknown>
}
