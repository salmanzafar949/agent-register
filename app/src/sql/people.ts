// People, their tokens, which projects they may see, and browser sessions. All of it is plain SQL on the Db
// interface, so it runs the same on SQLite and PostgreSQL. A token or a session cookie is shown once, when it
// is made; only its SHA-256 is stored. Nothing here logs a secret.
import crypto from 'node:crypto'
import { initialsFrom } from '../core/ids'
import type { Db } from './db'

export const TOKEN_PREFIX = 'agr_'
/** A code is 2 to 8 lowercase letters or digits. */
export const CODE = /^[a-z0-9]{2,8}$/

export class PeopleError extends Error {
  constructor(readonly code: 'bad_name' | 'bad_code' | 'unknown_person' | 'unknown_project' | 'unknown_token' | 'exists', message: string) {
    super(message)
  }
}

export interface Person {
  id: string
  name: string
  code: string
  createdAt: number
  disabled: boolean
}

interface PersonRow extends Record<string, unknown> { id: string; name: string; code: string; created_at: number; disabled: number }

const toPerson = (r: PersonRow): Person => ({ id: r.id, name: r.name, code: r.code, createdAt: Number(r.created_at), disabled: Number(r.disabled) === 1 })
const PERSON_COLUMNS = 'id, name, code, created_at, disabled'

const newId = (prefix: string): string => `${prefix}_${crypto.randomBytes(5).toString('hex')}`

export const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex')

/** Two hex hashes compared in constant time. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

/** A name as it is kept: one line, trimmed, at most 80 characters. Throws PeopleError for an empty name or one with control characters. */
export function cleanName(name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ')
  // eslint-disable-next-line no-control-regex
  if (!clean || clean.length > 80 || /[\u0000-\u001f\u007f]/.test(name.replace(/\s/g, ' '))) {
    throw new PeopleError('bad_name', 'A name is 1 to 80 characters on one line.')
  }
  return clean
}

/** The name as it is written in claims and history: lowercase letters and digits with hyphens, e.g. `salman-zafar`. */
export function nameSlug(name: string): string {
  const slug = name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
  return slug || 'user'
}

/** `<name-slug>/<code>`: what claims and history carry for a person using the board. */
export const identityOf = (p: Pick<Person, 'name' | 'code'>): string => `${nameSlug(p.name)}/${p.code}`

/** The code a name starts from: its initials, at least 2 characters. */
function baseCode(name: string): string {
  const base = initialsFrom(name)
  if (base.length >= 2) return base
  return (base || 'user').padEnd(2, '0').slice(0, 8)
}

/** `base` made unique among `taken` by adding a digit (sz, sz2, sz3 ... sz10), and kept within 8 characters. */
export function uniqueCode(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const code = `${base.slice(0, 8 - String(n).length)}${n}`
    if (!taken.has(code)) return code
  }
}

/** Add a person. The code is worked out from the name unless one is given; it is made unique by adding a digit. */
export async function createPerson(db: Db, name: string, opts: { code?: string; now?: number } = {}): Promise<Person> {
  const clean = cleanName(name)
  if (opts.code !== undefined && !CODE.test(opts.code)) throw new PeopleError('bad_code', 'A code is 2 to 8 lowercase letters or digits.')
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        let code = opts.code
        if (code === undefined) {
          const base = baseCode(clean)
          const taken = new Set((await tx.all<{ code: string }>('SELECT code FROM people WHERE code LIKE ?', [`${base.slice(0, 7)}%`])).map((r) => r.code))
          code = uniqueCode(base, taken)
        }
        const person: Person = { id: newId('pe'), name: clean, code, createdAt: opts.now ?? Date.now(), disabled: false }
        await tx.run('INSERT INTO people (id, name, code, created_at, disabled) VALUES (?, ?, ?, ?, 0)', [person.id, person.name, person.code, person.createdAt])
        return person
      })
    } catch (e) {
      // Two people added at once can both pick the same code; the unique index lets one through and the other tries again.
      if (opts.code === undefined && attempt < 30 && /unique|duplicate/i.test((e as Error).message)) {
        await new Promise((r) => setTimeout(r, Math.random() * 10))
        continue
      }
      if (/unique|duplicate/i.test((e as Error).message)) throw new PeopleError('exists', `The code ${opts.code} is already taken.`)
      throw e
    }
  }
}

export async function listPeople(db: Db): Promise<Person[]> {
  return (await db.all<PersonRow>(`SELECT ${PERSON_COLUMNS} FROM people ORDER BY created_at, code`)).map(toPerson)
}

export async function getPersonByCode(db: Db, code: string): Promise<Person | undefined> {
  const r = await db.get<PersonRow>(`SELECT ${PERSON_COLUMNS} FROM people WHERE code = ?`, [code.toLowerCase()])
  return r && toPerson(r)
}

export async function getPerson(db: Db, id: string): Promise<Person | undefined> {
  const r = await db.get<PersonRow>(`SELECT ${PERSON_COLUMNS} FROM people WHERE id = ?`, [id])
  return r && toPerson(r)
}

async function requirePerson(db: Db, code: string): Promise<Person> {
  const p = await getPersonByCode(db, code)
  if (!p) throw new PeopleError('unknown_person', `No person has the code ${code}.`)
  return p
}

/** Stop a person using the server: their tokens and sessions are refused from now on. Nothing they wrote is touched. */
export async function disablePerson(db: Db, code: string): Promise<Person> {
  const p = await requirePerson(db, code)
  await db.transaction(async (tx) => {
    await tx.run('UPDATE people SET disabled = 1 WHERE id = ?', [p.id])
    await tx.run('DELETE FROM sessions WHERE person = ?', [p.id])
  })
  return { ...p, disabled: true }
}

// --- tokens

/** 32 random bytes, URL-safe, behind a fixed prefix so that a token is easy to spot in a log or a secret scanner. */
export const generateToken = (): string => `${TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`

/** Looks like one of ours: the prefix and 43 URL-safe characters. */
export const looksLikeToken = (s: string): boolean => /^agr_[A-Za-z0-9_-]{43}$/.test(s)

export interface TokenInfo { id: string; person: string; label: string; createdAt: number; lastUsedAt: number | null; revoked: boolean }

/** Make a token for a person. The token itself is in the result and nowhere else: it cannot be shown again. */
export async function addToken(db: Db, personCode: string, label = '', now: number = Date.now()): Promise<{ id: string; token: string; person: Person }> {
  const person = await requirePerson(db, personCode)
  if (person.disabled) throw new PeopleError('unknown_person', `${person.name} (${person.code}) is disabled.`)
  const token = generateToken()
  const id = newId('tk')
  await db.run('INSERT INTO tokens (id, person, label, hash, created_at, revoked) VALUES (?, ?, ?, ?, ?, 0)', [id, person.id, label.trim().slice(0, 80), sha256(token), now])
  return { id, token, person }
}

export async function listTokens(db: Db, personCode?: string): Promise<(TokenInfo & { code: string })[]> {
  const rows = await db.all<{ id: string; person: string; code: string; label: string; created_at: number; last_used_at: number | null; revoked: number }>(
    `SELECT t.id, t.person, p.code, t.label, t.created_at, t.last_used_at, t.revoked FROM tokens t JOIN people p ON p.id = t.person
     ${personCode ? 'WHERE p.code = ?' : ''} ORDER BY t.created_at, t.id`,
    personCode ? [personCode.toLowerCase()] : [],
  )
  return rows.map((r) => ({
    id: r.id, person: r.person, code: r.code, label: r.label, createdAt: Number(r.created_at),
    lastUsedAt: r.last_used_at === null ? null : Number(r.last_used_at), revoked: Number(r.revoked) === 1,
  }))
}

/** Revoke a token by its ID. Returns false when there is no such token. Revoking twice is harmless. */
export async function revokeToken(db: Db, id: string): Promise<boolean> {
  const r = await db.run('UPDATE tokens SET revoked = 1 WHERE id = ?', [id])
  return r.changes === 1
}

const TOUCH_AFTER_MS = 60_000

/**
 * The person a token belongs to, when the token is real, not revoked, and the person is not disabled. Undefined
 * otherwise, with no way to tell the cases apart. The stored hash is compared in constant time.
 */
export async function authenticateToken(db: Db, token: string, now: number = Date.now()): Promise<{ person: Person; tokenId: string } | undefined> {
  if (!looksLikeToken(token)) return undefined
  const hash = sha256(token)
  const r = await db.get<PersonRow & { token_id: string; token_hash: string; revoked: number; last_used_at: number | null }>(
    `SELECT t.id AS token_id, t.hash AS token_hash, t.revoked, t.last_used_at, p.id, p.name, p.code, p.created_at, p.disabled
     FROM tokens t JOIN people p ON p.id = t.person WHERE t.hash = ?`,
    [hash],
  )
  if (!r || !sameHash(r.token_hash, hash) || Number(r.revoked) === 1 || Number(r.disabled) === 1) return undefined
  if (r.last_used_at === null || now - Number(r.last_used_at) > TOUCH_AFTER_MS) {
    await db.run('UPDATE tokens SET last_used_at = ? WHERE id = ?', [now, r.token_id])
  }
  return { person: toPerson(r), tokenId: r.token_id }
}

// --- membership

export interface ProjectSummary { id: string; name: string; rev: number }

async function requireProject(db: Db, id: string): Promise<void> {
  if (!(await db.get('SELECT 1 AS one FROM projects WHERE id = ?', [id]))) throw new PeopleError('unknown_project', `There is no project ${id}.`)
}

/** Make a person a member of a project. Returns false when they already were. */
export async function addMember(db: Db, project: string, personCode: string): Promise<boolean> {
  await requireProject(db, project)
  const p = await requirePerson(db, personCode)
  const r = await db.run('INSERT INTO project_members (project, person) VALUES (?, ?) ON CONFLICT (project, person) DO NOTHING', [project, p.id])
  return r.changes === 1
}

/** Take a person off a project. Returns false when they were not a member. */
export async function removeMember(db: Db, project: string, personCode: string): Promise<boolean> {
  await requireProject(db, project)
  const p = await requirePerson(db, personCode)
  return (await db.run('DELETE FROM project_members WHERE project = ? AND person = ?', [project, p.id])).changes === 1
}

export async function listMembers(db: Db, project: string): Promise<Person[]> {
  return (await db.all<PersonRow>(
    `SELECT p.id, p.name, p.code, p.created_at, p.disabled FROM project_members m JOIN people p ON p.id = m.person WHERE m.project = ? ORDER BY p.code`,
    [project],
  )).map(toPerson)
}

export async function isMember(db: Db, project: string, personId: string): Promise<boolean> {
  return (await db.get('SELECT 1 AS one FROM project_members WHERE project = ? AND person = ?', [project, personId])) !== undefined
}

/** The projects a person is a member of, by name. */
export async function projectsOf(db: Db, personId: string): Promise<ProjectSummary[]> {
  return (await db.all<{ id: string; name: string; rev: number }>(
    'SELECT p.id, p.name, p.rev FROM project_members m JOIN projects p ON p.id = m.project WHERE m.person = ? ORDER BY p.name, p.id',
    [personId],
  )).map((r) => ({ id: r.id, name: r.name, rev: Number(r.rev) }))
}

// --- sessions

/** A session ends after this long without use ... */
export const SESSION_IDLE_MS = 7 * 86_400_000
/** ... and in any case this long after it began. */
export const SESSION_MAX_MS = 30 * 86_400_000
/** A session in use is renewed at most this often. */
const RENEW_AFTER_MS = 5 * 60_000

/** Start a session for a person. `token` is the cookie value; only its hash is stored. */
export async function createSession(db: Db, personId: string, now: number = Date.now()): Promise<{ token: string; expiresAt: number }> {
  const token = crypto.randomBytes(32).toString('base64url')
  const expiresAt = now + SESSION_IDLE_MS
  await db.run('INSERT INTO sessions (id, person, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)', [sha256(token), personId, now, expiresAt, now])
  return { token, expiresAt }
}

/**
 * The person for a cookie value, when the session is live and the person is not disabled. A live session in use
 * is renewed (`renewed` is set, with the new end), up to SESSION_MAX_MS after it began. An ended one is removed.
 */
export async function resolveSession(db: Db, token: string, now: number = Date.now()): Promise<{ person: Person; renewed?: { expiresAt: number } } | undefined> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined
  const id = sha256(token)
  const r = await db.get<PersonRow & { session_id: string; created: number; expires_at: number; last_seen_at: number }>(
    `SELECT s.id AS session_id, s.created_at AS created, s.expires_at, s.last_seen_at, p.id, p.name, p.code, p.created_at, p.disabled
     FROM sessions s JOIN people p ON p.id = s.person WHERE s.id = ?`,
    [id],
  )
  if (!r || !sameHash(r.session_id, id)) return undefined
  if (Number(r.expires_at) <= now || now >= Number(r.created) + SESSION_MAX_MS) {
    await db.run('DELETE FROM sessions WHERE id = ?', [id])
    return undefined
  }
  if (Number(r.disabled) === 1) return undefined
  if (now - Number(r.last_seen_at) > RENEW_AFTER_MS) {
    const expiresAt = Math.min(now + SESSION_IDLE_MS, Number(r.created) + SESSION_MAX_MS)
    await db.run('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?', [now, expiresAt, id])
    return { person: toPerson(r), renewed: { expiresAt } }
  }
  return { person: toPerson(r) }
}

export async function endSession(db: Db, token: string): Promise<void> {
  await db.run('DELETE FROM sessions WHERE id = ?', [sha256(token)])
}

/** Remove sessions that have ended. Returns how many. */
export async function purgeSessions(db: Db, now: number = Date.now()): Promise<number> {
  return (await db.run('DELETE FROM sessions WHERE expires_at <= ?', [now])).changes
}
