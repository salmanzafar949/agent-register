import { describe, expect, it } from 'vitest'
import type { Db } from '../src/sql/db'
import { createProject } from '../src/sql/projects'
import {
  PeopleError, SESSION_IDLE_MS, SESSION_MAX_MS, addMember, addToken, authenticateToken, cleanName, createPerson, createSession, disablePerson,
  endSession, generateToken, getPersonByCode, identityOf, isMember, listMembers, listPeople, listTokens, looksLikeToken, nameSlug, projectsOf,
  purgeSessions, removeMember, resolveSession, revokeToken, sha256, uniqueCode,
} from '../src/sql/people'
import { SQL_BACKENDS, freshDb } from './helpers'

describe('names and codes', () => {
  it('derives a code from the name and makes it unique by adding a digit', () => {
    expect(uniqueCode('sz', new Set())).toBe('sz')
    expect(uniqueCode('sz', new Set(['sz']))).toBe('sz2')
    expect(uniqueCode('sz', new Set(['sz', 'sz2', 'sz3']))).toBe('sz4')
    expect(uniqueCode('abcdefgh', new Set(['abcdefgh']))).toBe('abcdefg2')
    const taken = new Set(['sz', ...Array.from({ length: 8 }, (_, i) => `sz${i + 2}`)])
    expect(uniqueCode('sz', taken)).toBe('sz10')
  })

  it('writes a name as a slug', () => {
    expect(nameSlug('Salman Zafar')).toBe('salman-zafar')
    expect(nameSlug('  Zoë  O\'Neil ')).toBe('zoe-o-neil')
    expect(nameSlug('سلمان')).toBe('user')
    expect(identityOf({ name: 'Salman Zafar', code: 'sz' })).toBe('salman-zafar/sz')
  })

  it('keeps a name on one line and refuses an empty one', () => {
    expect(cleanName('  Ada \n Lovelace ')).toBe('Ada Lovelace')
    expect(() => cleanName('   ')).toThrow(PeopleError)
    expect(() => cleanName('x'.repeat(81))).toThrow(PeopleError)
    expect(() => cleanName('a\u0000b')).toThrow(PeopleError)
  })
})

describe.each(SQL_BACKENDS)('people, tokens, membership and sessions on %s', (backend) => {
  const setup = async (): Promise<Db> => freshDb(backend)

  describe('people', () => {
    it('gives each person a unique code from their initials', async () => {
      const db = await setup()
      const a = await createPerson(db, 'Salman Zafar')
      const b = await createPerson(db, 'Sara Zane')
      const c = await createPerson(db, 'Sam Zed')
      expect([a.code, b.code, c.code]).toEqual(['sz', 'sz2', 'sz3'])
      expect(await createPerson(db, 'Madonna').then((p) => p.code)).toBe('ma')
      expect((await createPerson(db, 'X')).code).toMatch(/^[a-z0-9]{2,8}$/)
      expect((await createPerson(db, 'سلمان')).code).toMatch(/^[a-z0-9]{2,8}$/)
      expect((await listPeople(db)).map((p) => p.code)).toHaveLength(6)
    })

    it('never gives two people at once the same code', async () => {
      const db = await setup()
      const made = await Promise.all(Array.from({ length: 8 }, () => createPerson(db, 'Ann Bell')))
      expect(new Set(made.map((p) => p.code)).size).toBe(8)
      for (const p of made) expect(p.code).toMatch(/^[a-z0-9]{2,8}$/)
    })

    it('takes a code that is given, if it is valid and free', async () => {
      const db = await setup()
      expect((await createPerson(db, 'A', { code: 'boss' })).code).toBe('boss')
      await expect(createPerson(db, 'B', { code: 'boss' })).rejects.toMatchObject({ code: 'exists' })
      await expect(createPerson(db, 'B', { code: 'B' })).rejects.toMatchObject({ code: 'bad_code' })
      await expect(createPerson(db, 'B', { code: 'toolongcode' })).rejects.toMatchObject({ code: 'bad_code' })
    })

    it('finds a person by code, whatever its case', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      expect((await getPersonByCode(db, 'SZ'))?.id).toBe(p.id)
      expect(await getPersonByCode(db, 'nobody')).toBeUndefined()
    })
  })

  describe('tokens', () => {
    it('shows a token once, stores only its hash, and recognises it afterwards', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      const { token, id } = await addToken(db, p.code, 'laptop')
      expect(token).toMatch(/^agr_[A-Za-z0-9_-]{43}$/)
      expect(looksLikeToken(token)).toBe(true)
      const rows = await db.all('SELECT * FROM tokens')
      expect(JSON.stringify(rows)).not.toContain(token)
      expect(rows[0]).toMatchObject({ id, hash: sha256(token), label: 'laptop' })
      expect((await authenticateToken(db, token))?.person.code).toBe('sz')
      expect(await listTokens(db, 'sz')).toMatchObject([{ id, label: 'laptop', revoked: false }])
      expect(JSON.stringify(await listTokens(db))).not.toContain(token)
    })

    it('makes a different token each time', async () => {
      const a = generateToken()
      const b = generateToken()
      expect(a).not.toBe(b)
    })

    it('refuses an unknown, malformed or altered token', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      const { token } = await addToken(db, p.code)
      expect(await authenticateToken(db, generateToken())).toBeUndefined()
      expect(await authenticateToken(db, 'nonsense')).toBeUndefined()
      expect(await authenticateToken(db, '')).toBeUndefined()
      expect(await authenticateToken(db, `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`)).toBeUndefined()
      expect(await authenticateToken(db, `${token} `)).toBeUndefined()
    })

    it('refuses a revoked token and only that one', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      const one = await addToken(db, p.code, 'one', 1000)
      const two = await addToken(db, p.code, 'two', 2000)
      expect(await revokeToken(db, one.id)).toBe(true)
      expect(await revokeToken(db, one.id)).toBe(true)
      expect(await revokeToken(db, 'tk_nope')).toBe(false)
      expect(await authenticateToken(db, one.token)).toBeUndefined()
      expect((await authenticateToken(db, two.token))?.person.code).toBe('sz')
      expect((await listTokens(db, 'sz')).map((t) => t.revoked)).toEqual([true, false])
    })

    it('refuses the tokens of a disabled person, and will not make one for them', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      const { token } = await addToken(db, p.code)
      await disablePerson(db, 'sz')
      expect(await authenticateToken(db, token)).toBeUndefined()
      await expect(addToken(db, 'sz')).rejects.toBeInstanceOf(PeopleError)
      expect((await getPersonByCode(db, 'sz'))?.disabled).toBe(true)
    })

    it('notes when a token was last used, but not on every request', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      const { token, id } = await addToken(db, p.code, '', 1000)
      await authenticateToken(db, token, 5000)
      expect((await listTokens(db)).find((t) => t.id === id)?.lastUsedAt).toBe(5000)
      await authenticateToken(db, token, 5500)
      expect((await listTokens(db)).find((t) => t.id === id)?.lastUsedAt).toBe(5000)
      await authenticateToken(db, token, 70_000)
      expect((await listTokens(db)).find((t) => t.id === id)?.lastUsedAt).toBe(70_000)
    })

    it('says which person a code is unknown for', async () => {
      const db = await setup()
      await expect(addToken(db, 'zz')).rejects.toMatchObject({ code: 'unknown_person' })
    })
  })

  describe('membership', () => {
    it('lists only the projects a person is a member of', async () => {
      const db = await setup()
      await createProject(db, 'alpha', 'Alpha')
      await createProject(db, 'beta', 'Beta')
      await createProject(db, 'gamma', 'Gamma')
      const sz = await createPerson(db, 'Salman Zafar')
      const ab = await createPerson(db, 'Ada Byron')
      expect(await addMember(db, 'alpha', 'sz')).toBe(true)
      expect(await addMember(db, 'alpha', 'sz')).toBe(false)
      await addMember(db, 'beta', 'sz')
      await addMember(db, 'beta', 'ab')
      expect((await projectsOf(db, sz.id)).map((p) => p.id)).toEqual(['alpha', 'beta'])
      expect((await projectsOf(db, ab.id)).map((p) => p.id)).toEqual(['beta'])
      expect(await isMember(db, 'gamma', sz.id)).toBe(false)
      expect(await isMember(db, 'beta', ab.id)).toBe(true)
      expect((await listMembers(db, 'beta')).map((p) => p.code)).toEqual(['ab', 'sz'])
    })

    it('removes a member, and says when there was none', async () => {
      const db = await setup()
      await createProject(db, 'alpha', 'Alpha')
      const sz = await createPerson(db, 'Salman Zafar')
      await addMember(db, 'alpha', 'sz')
      expect(await removeMember(db, 'alpha', 'sz')).toBe(true)
      expect(await removeMember(db, 'alpha', 'sz')).toBe(false)
      expect(await isMember(db, 'alpha', sz.id)).toBe(false)
    })

    it('refuses an unknown project or person', async () => {
      const db = await setup()
      await createProject(db, 'alpha', 'Alpha')
      await createPerson(db, 'Salman Zafar')
      await expect(addMember(db, 'nope', 'sz')).rejects.toMatchObject({ code: 'unknown_project' })
      await expect(addMember(db, 'alpha', 'zz')).rejects.toMatchObject({ code: 'unknown_person' })
    })

    it('is removed with the project', async () => {
      const db = await setup()
      await createProject(db, 'alpha', 'Alpha')
      await createPerson(db, 'Salman Zafar')
      await addMember(db, 'alpha', 'sz')
      await db.run('DELETE FROM projects WHERE id = ?', ['alpha'])
      expect(await db.all('SELECT * FROM project_members')).toEqual([])
    })
  })

  describe('sessions', () => {
    it('starts a session whose cookie value is not stored', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      const { token, expiresAt } = await createSession(db, p.id, 1000)
      expect(expiresAt).toBe(1000 + SESSION_IDLE_MS)
      expect(JSON.stringify(await db.all('SELECT * FROM sessions'))).not.toContain(token)
      expect((await resolveSession(db, token, 2000))?.person.code).toBe('sz')
      expect(await resolveSession(db, 'x'.repeat(43), 2000)).toBeUndefined()
      expect(await resolveSession(db, 'short', 2000)).toBeUndefined()
    })

    it('renews a session in use, not on every request', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      const { token } = await createSession(db, p.id, 0)
      expect((await resolveSession(db, token, 60_000))?.renewed).toBeUndefined()
      const later = 10 * 60_000
      const r = await resolveSession(db, token, later)
      expect(r?.renewed?.expiresAt).toBe(later + SESSION_IDLE_MS)
    })

    it('ends after the idle period, and never lasts past the longest period', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      const idle = await createSession(db, p.id, 0)
      expect(await resolveSession(db, idle.token, SESSION_IDLE_MS + 1)).toBeUndefined()
      expect(await db.all('SELECT * FROM sessions')).toHaveLength(0)

      const long = await createSession(db, p.id, 0)
      // kept in use every few days, it still ends 30 days after it began
      let t = 0
      while (t < SESSION_MAX_MS - 4 * 86_400_000) {
        t += 4 * 86_400_000
        expect(await resolveSession(db, long.token, t)).toBeDefined()
      }
      const last = await resolveSession(db, long.token, t + 4 * 86_400_000 - 1)
      expect(last?.renewed?.expiresAt ?? SESSION_MAX_MS).toBeLessThanOrEqual(SESSION_MAX_MS)
      expect(await resolveSession(db, long.token, SESSION_MAX_MS + 1)).toBeUndefined()
    })

    it('ends when the person signs out, and when they are disabled', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      const a = await createSession(db, p.id)
      const b = await createSession(db, p.id)
      await endSession(db, a.token)
      expect(await resolveSession(db, a.token)).toBeUndefined()
      expect(await resolveSession(db, b.token)).toBeDefined()
      await disablePerson(db, 'sz')
      expect(await resolveSession(db, b.token)).toBeUndefined()
    })

    it('removes ended sessions', async () => {
      const db = await setup()
      const p = await createPerson(db, 'Salman Zafar')
      await createSession(db, p.id, 0)
      await createSession(db, p.id, SESSION_IDLE_MS)
      expect(await purgeSessions(db, SESSION_IDLE_MS + 1)).toBe(1)
      expect(await db.all('SELECT * FROM sessions')).toHaveLength(1)
    })
  })
})
