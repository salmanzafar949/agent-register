import { describe, expect, it } from 'vitest'
import { hashOf } from '../src/core/parse'
import { addToken, disablePerson, revokeToken } from '../src/sql/people'
import { MAX_FILE_BYTES } from '../src/team/api'
import { TASK_FILE } from './helpers'
import { makeTeam, type Team } from './team-helpers'

const bearer = (token: string, agent?: string): Record<string, string> => ({ authorization: `Bearer ${token}`, ...(agent ? { 'x-agent': agent } : {}) })
const call = (t: Team, token: string, url: string, init: RequestInit & { agent?: string; json?: unknown } = {}) => {
  const { agent, json, ...rest } = init
  return t.app.request(`/api/v1${url}`, {
    ...rest, ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    headers: { ...bearer(token, agent), ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(rest.headers as Record<string, string> | undefined) },
  })
}
const put = (t: Team, token: string, path: string, body: string | Uint8Array, rev: number | string | undefined, agent?: string) =>
  call(t, token, `/p/demo/files/${path}`, { method: 'PUT', body: body as BodyInit, agent, headers: rev === undefined ? {} : { 'if-match-rev': String(rev) } })

describe('API: who is calling', () => {
  it('needs a token, and says what is wrong with one', async () => {
    const t = await makeTeam()
    const none = await t.app.request('/api/v1/me')
    expect(none.status).toBe(401)
    expect((await none.json()).error.code).toBe('unauthorized')
    const bad = await call(t, 'agr_nope', '/me')
    expect(bad.status).toBe(401)
    expect((await bad.json()).error.code).toBe('invalid_token')
    const cookie = await t.signIn(t.sz.token)
    const viaCookie = await t.app.request('/api/v1/me', { headers: { cookie } })
    expect(viaCookie.status).toBe(401)
  })

  it('refuses a revoked token and a disabled person', async () => {
    const t = await makeTeam()
    const extra = await addToken(t.db, 'sz', 'second')
    expect((await call(t, extra.token, '/me')).status).toBe(200)
    await revokeToken(t.db, extra.id)
    expect((await call(t, extra.token, '/me')).status).toBe(401)
    expect((await call(t, t.sz.token, '/me')).status).toBe(200)
    await disablePerson(t.db, 'sz')
    expect((await call(t, t.sz.token, '/me')).status).toBe(401)
  })

  it('names the agent: <agent>/<code>, default "agent", and refuses a bad name', async () => {
    const t = await makeTeam()
    expect(await (await call(t, t.sz.token, '/me')).json()).toEqual({ person: { name: 'Salman Zafar', code: 'sz' }, agent: 'agent', by: 'agent/sz' })
    expect((await (await call(t, t.ak.token, '/me', { agent: 'Claude-Code' })).json()).by).toBe('claude-code/ak')
    const bad = await call(t, t.sz.token, '/me', { agent: 'bad agent!' })
    expect(bad.status).toBe(400)
    expect((await bad.json()).error.code).toBe('bad_agent')
  })

  it('slows down an address that keeps sending bad tokens, and sends no CORS headers', async () => {
    const t = await makeTeam()
    for (let i = 0; i < 20; i++) expect((await call(t, 'agr_nope', '/me')).status).toBe(401)
    const blocked = await call(t, t.sz.token, '/me')
    expect(blocked.status).toBe(429)
    expect((await blocked.json()).error.code).toBe('rate_limited')
    expect(blocked.headers.get('retry-after')).toBeTruthy()
    const fresh = await makeTeam()
    const res = await call(fresh, fresh.sz.token, '/me', { headers: { origin: 'https://evil.example' } })
    expect([...res.headers.keys()].filter((h) => h.startsWith('access-control-'))).toEqual([])
    const pre = await fresh.app.request('/api/v1/me', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' } })
    expect(pre.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('answers JSON for an unknown route', async () => {
    const t = await makeTeam()
    const res = await call(t, t.sz.token, '/nothing')
    expect(res.status).toBe(404)
    expect((await res.json()).error.code).toBe('not_found')
  })

  it('refuses a foreign Host on the API too', async () => {
    const t = await makeTeam()
    const res = await t.app.request('/api/v1/me', { headers: { ...bearer(t.sz.token), host: 'evil.example' } })
    expect(res.status).toBe(403)
  })
})

describe('API: projects', () => {
  it('lists only the projects the caller is a member of; a non-member learns nothing', async () => {
    const t = await makeTeam()
    expect((await (await call(t, t.sz.token, '/projects')).json()).projects).toMatchObject([{ id: 'demo', name: 'Demo' }])
    expect((await (await call(t, t.outsider.token, '/projects')).json()).projects).toEqual([])
    const urls = ['/p/demo/rev', '/p/demo/changes?since=0', `/p/demo/files/${TASK_FILE}`, '/p/nosuch/rev', '/p/nosuch/changes', `/p/nosuch/files/${TASK_FILE}`]
    for (const url of urls) {
      const res = await call(t, t.outsider.token, url)
      expect(res.status, url).toBe(404)
      expect((await res.json()).error.code).toBe('project_not_found')
    }
    for (const [method, url] of [['PUT', `/p/demo/files/x.md`], ['DELETE', `/p/demo/files/${TASK_FILE}`], ['POST', '/p/demo/batch'], ['POST', '/p/demo/files:read']] as const) {
      const res = await call(t, t.outsider.token, url, { method, body: '{}', headers: { 'if-match-rev': '0' } })
      expect(res.status, url).toBe(404)
    }
    expect(await t.ws.sqlFiles('demo').exists('x.md')).toBe(false)
  })
})

describe('API: reading', () => {
  it('gives the revision and the changes since one, with who, paged', async () => {
    const t = await makeTeam()
    const rev = (await (await call(t, t.sz.token, '/p/demo/rev')).json()).rev
    expect(rev).toBeGreaterThan(5)
    const all = await (await call(t, t.sz.token, '/p/demo/changes?since=0&limit=3')).json()
    expect(all.changes).toHaveLength(3)
    expect(all.more).toBe(true)
    expect(all.project_rev).toBe(rev)
    expect(all.next_since).toBe(all.changes[2].rev)
    const seen = [...all.changes]
    let since = all.next_since
    for (let more = true; more;) {
      const page = await (await call(t, t.sz.token, `/p/demo/changes?since=${since}&limit=3`)).json()
      seen.push(...page.changes)
      since = page.next_since
      more = page.more
    }
    expect(new Set(seen.map((c) => c.path)).size).toBe(seen.length)
    expect(seen.at(-1).rev).toBe(rev)
    const none = await (await call(t, t.sz.token, `/p/demo/changes?since=${rev}`)).json()
    expect(none).toMatchObject({ changes: [], more: false, next_since: rev })
    expect((await call(t, t.sz.token, '/p/demo/changes?since=-1')).status).toBe(400)
    expect((await call(t, t.sz.token, '/p/demo/changes?since=abc')).status).toBe(400)
  })

  it('says when each file last changed, in the changes, in a read of several files and on a single read', async () => {
    const t = await makeTeam({ now: () => 1_800_000_000_000 })
    await put(t, t.sz.token, 'artifacts/when.md', 'x', 0)
    const changes = (await (await call(t, t.sz.token, '/p/demo/changes?since=0&limit=1000')).json()).changes as { path: string; at: number }[]
    expect(changes.every((c) => typeof c.at === 'number')).toBe(true)
    expect(changes.find((c) => c.path === 'artifacts/when.md')!.at).toBe(1_800_000_000_000)
    const read = await (await call(t, t.sz.token, '/p/demo/files:read', { method: 'POST', json: { paths: ['artifacts/when.md'] } })).json()
    expect(read.files[0].at).toBe(1_800_000_000_000)
    const one = await call(t, t.sz.token, '/p/demo/files/artifacts/when.md')
    expect(one.headers.get('x-register-changed-at')).toBe('1800000000000')
  })

  it('reads a file as bytes with its revision and hash, and says 404 for a missing or deleted one', async () => {
    const t = await makeTeam()
    const res = await call(t, t.sz.token, `/p/demo/files/${TASK_FILE}`)
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).toContain('Flaky e2e login test')
    expect(res.headers.get('x-register-hash')).toBe(hashOf(text))
    expect(Number(res.headers.get('x-register-rev'))).toBeGreaterThan(0)
    expect(res.headers.get('content-type')).toBe('application/octet-stream')
    const missing = await call(t, t.sz.token, '/p/demo/files/nope.md')
    expect(missing.status).toBe(404)
    expect((await missing.json()).error.code).toBe('file_not_found')
    expect((await call(t, t.sz.token, '/p/demo/files/tasks')).status).toBe(404)
    await call(t, t.sz.token, '/p/demo/files/artifacts/gone.md', { method: 'PUT', body: 'x', headers: { 'if-match-rev': '0' } })
    const rev = (await call(t, t.sz.token, '/p/demo/files/artifacts/gone.md')).headers.get('x-register-rev')!
    expect((await call(t, t.sz.token, '/p/demo/files/artifacts/gone.md', { method: 'DELETE', headers: { 'if-match-rev': rev } })).status).toBe(200)
    expect((await call(t, t.sz.token, '/p/demo/files/artifacts/gone.md')).status).toBe(404)
  })

  it('refuses a path that leaves the register', async () => {
    const t = await makeTeam()
    for (const bad of ['..%2F..%2Fetc%2Fpasswd', '%2e%2e%2Fx', 'a%00b', '%ZZ']) {
      const res = await call(t, t.sz.token, `/p/demo/files/${bad}`)
      expect(res.status, bad).toBe(400)
      expect((await res.json()).error.code).toBe('bad_path')
    }
    const w = await put(t, t.sz.token, '..%2Fx.md', 'x', 0)
    expect(w.status).toBe(400)
  })

  it('reads several files at once, reports missing ones, and continues when over its budget', async () => {
    const t = await makeTeam()
    const res = await call(t, t.sz.token, '/p/demo/files:read', { method: 'POST', json: { paths: [TASK_FILE, 'tasks/index', 'nope.md', 'tasks/../tasks/index'] } })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.files.map((f: { path: string }) => f.path)).toEqual([TASK_FILE, 'tasks/index'])
    expect(Buffer.from(body.files[0].content_base64, 'base64').toString()).toContain('Flaky')
    expect(body.missing).toEqual(['nope.md'])
    expect(body.next).toBeNull()
    // content over the budget is served in more than one call
    const big = 'x'.repeat(MAX_FILE_BYTES - 10)
    await put(t, t.sz.token, 'artifacts/big1.txt', big, 0)
    await put(t, t.sz.token, 'artifacts/big2.txt', big, 0)
    const first = await (await call(t, t.sz.token, '/p/demo/files:read', { method: 'POST', json: { paths: ['artifacts/big1.txt', 'artifacts/big2.txt', 'tasks/index'] } })).json()
    expect(first.files).toHaveLength(1)
    expect(first.next).toEqual(['artifacts/big2.txt', 'tasks/index'])
    const second = await (await call(t, t.sz.token, '/p/demo/files:read', { method: 'POST', json: { paths: first.next } })).json()
    expect(second.files.map((f: { path: string }) => f.path)).toEqual(['artifacts/big2.txt', 'tasks/index'])
    expect(second.next).toBeNull()
    const many = await call(t, t.sz.token, '/p/demo/files:read', { method: 'POST', json: { paths: Array.from({ length: 101 }, (_, i) => `f${i}`) } })
    expect(many.status).toBe(400)
    expect((await many.json()).error.code).toBe('too_many_paths')
    expect((await call(t, t.sz.token, '/p/demo/files:read', { method: 'POST', json: { paths: 'x' } })).status).toBe(400)
  })
})

describe('API: writing', () => {
  it('creates a file with revision 0, records who, and returns the revision and hash', async () => {
    const t = await makeTeam()
    const res = await put(t, t.sz.token, 'artifacts/notes.md', 'hello\n', 0, 'claude-code')
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toMatchObject({ path: 'artifacts/notes.md', hash: hashOf('hello\n'), size: 6 })
    const row = await t.db.get<{ changed_by: string; rev: number }>('SELECT changed_by, rev FROM files WHERE project = ? AND path = ?', ['demo', 'artifacts/notes.md'])
    expect(row).toMatchObject({ changed_by: 'claude-code/sz', rev: body.rev })
    const changes = (await (await call(t, t.ak.token, '/p/demo/changes?since=0&limit=1000')).json()).changes
    expect(changes.find((c: { path: string }) => c.path === 'artifacts/notes.md')).toMatchObject({ by: 'claude-code/sz', deleted: false })
  })

  it('replaces a file only from the revision it is at; otherwise 409 with the current revision', async () => {
    const t = await makeTeam()
    const made = await (await put(t, t.sz.token, 'artifacts/a.md', 'one', 0)).json()
    const ok = await put(t, t.ak.token, 'artifacts/a.md', 'two', made.rev, 'cursor')
    expect(ok.status).toBe(200)
    const next = await ok.json()
    expect(next.rev).toBeGreaterThan(made.rev)
    const stale = await put(t, t.sz.token, 'artifacts/a.md', 'three', made.rev)
    expect(stale.status).toBe(409)
    const body = await stale.json()
    expect(body.error.code).toBe('conflict')
    expect(body.current_rev).toBe(next.rev)
    expect(body.current_hash).toBe(hashOf('two'))
    expect(await t.ws.sqlFiles('demo').readText('artifacts/a.md')).toBe('two')
    // "must not exist" fails for a file that does, and a missing file fails for any other revision
    const again = await put(t, t.sz.token, 'artifacts/a.md', 'x', 0)
    expect(again.status).toBe(409)
    const ghost = await put(t, t.sz.token, 'artifacts/ghost.md', 'x', 5)
    expect(ghost.status).toBe(409)
    expect((await ghost.json()).current_rev).toBe(0)
  })

  it('lets exactly one of several writers with the same revision through', async () => {
    const t = await makeTeam()
    const made = await (await put(t, t.sz.token, 'artifacts/race.md', 'start', 0)).json()
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => put(t, i % 2 ? t.sz.token : t.ak.token, 'artifacts/race.md', `w${i}`, made.rev)))
    expect(results.filter((r) => r.status === 200)).toHaveLength(1)
    expect(results.filter((r) => r.status === 409)).toHaveLength(7)
  })

  it('needs the revision, and checks it is a number', async () => {
    const t = await makeTeam()
    const none = await put(t, t.sz.token, 'artifacts/x.md', 'x', undefined)
    expect(none.status).toBe(428)
    expect((await none.json()).error.code).toBe('rev_required')
    for (const bad of ['abc', '-1', '1.5', '']) expect((await put(t, t.sz.token, 'artifacts/x.md', 'x', bad)).status, bad).toBe(400)
    const del = await call(t, t.sz.token, `/p/demo/files/${TASK_FILE}`, { method: 'DELETE' })
    expect(del.status).toBe(428)
  })

  it('refuses a file over the size limit and writes nothing', async () => {
    const t = await makeTeam()
    const res = await put(t, t.sz.token, 'artifacts/huge.bin', new Uint8Array(MAX_FILE_BYTES + 1), 0)
    expect(res.status).toBe(413)
    expect((await res.json()).error.code).toBe('too_large')
    expect(await t.ws.sqlFiles('demo').exists('artifacts/huge.bin')).toBe(false)
    const declared = await call(t, t.sz.token, '/p/demo/files/artifacts/h2.bin', { method: 'PUT', body: 'x', headers: { 'if-match-rev': '0', 'content-length': String(MAX_FILE_BYTES + 1) } })
    expect(declared.status).toBe(413)
  })

  it('keeps bytes exactly, including ones that are not text', async () => {
    const t = await makeTeam()
    const bytes = new Uint8Array([0, 255, 128, 10, 13, 200])
    expect((await put(t, t.sz.token, 'artifacts/t/bin.dat', bytes, 0)).status).toBe(201)
    const back = new Uint8Array(await (await call(t, t.sz.token, '/p/demo/files/artifacts/t/bin.dat')).arrayBuffer())
    expect([...back]).toEqual([...bytes])
  })

  it('says path_conflict for a file under a file or a file on a folder', async () => {
    const t = await makeTeam()
    expect((await put(t, t.sz.token, 'artifacts/plain.md', 'x', 0)).status).toBe(201)
    const under = await put(t, t.sz.token, 'artifacts/plain.md/inner.md', 'x', 0)
    expect(under.status).toBe(409)
    expect((await under.json()).error.code).toBe('path_conflict')
    expect((await put(t, t.sz.token, 'artifacts/dir/inner.md', 'x', 0)).status).toBe(201)
    const on = await put(t, t.sz.token, 'artifacts/dir', 'x', 0)
    expect(on.status).toBe(409)
    expect((await on.json()).error.code).toBe('path_conflict')
  })

  it('removes a file at its revision, and 409s on a stale one or 404s on a missing one', async () => {
    const t = await makeTeam()
    const made = await (await put(t, t.sz.token, 'artifacts/del.md', 'x', 0)).json()
    const stale = await call(t, t.sz.token, '/p/demo/files/artifacts/del.md', { method: 'DELETE', headers: { 'if-match-rev': String(made.rev + 3) } })
    expect(stale.status).toBe(409)
    expect((await stale.json()).current_rev).toBe(made.rev)
    const ok = await call(t, t.ak.token, '/p/demo/files/artifacts/del.md', { method: 'DELETE', headers: { 'if-match-rev': String(made.rev) }, agent: 'cleaner' })
    expect(ok.status).toBe(200)
    const gone = await call(t, t.sz.token, '/p/demo/files/artifacts/del.md', { method: 'DELETE', headers: { 'if-match-rev': String(made.rev) } })
    expect(gone.status).toBe(404)
    const changes = (await (await call(t, t.sz.token, '/p/demo/changes?since=0&limit=1000')).json()).changes
    expect(changes.find((c: { path: string }) => c.path === 'artifacts/del.md')).toMatchObject({ deleted: true, by: 'cleaner/ak' })
    expect((await put(t, t.sz.token, 'artifacts/dir/x.md', 'x', 0)).status).toBe(201)
    const folder = await call(t, t.sz.token, '/p/demo/files/artifacts/dir', { method: 'DELETE', headers: { 'if-match-rev': '1' } })
    expect(folder.status).toBe(409)
    // Whole register folders are not for the API to remove.
    const root = await call(t, t.sz.token, '/p/demo/files/artifacts', { method: 'DELETE', headers: { 'if-match-rev': '1' } })
    expect(root.status).toBe(403)
  })
})

describe('API: batch', () => {
  it('applies every operation as one unit, with the revisions it made', async () => {
    const t = await makeTeam()
    const res = await call(t, t.sz.token, '/p/demo/batch', {
      method: 'POST', agent: 'sync',
      json: { ops: [
        { op: 'put', path: 'artifacts/b1.md', content: 'changed\n', if_rev: 0 },
        { op: 'put', path: 'artifacts/b2.md', content_base64: Buffer.from('mem').toString('base64'), if_rev: 0 },
        { op: 'put', path: 'artifacts/b3.md', content: 'idx\n', if_rev: 0 },
      ] },
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.results.map((r: { path: string }) => r.path)).toEqual(['artifacts/b1.md', 'artifacts/b2.md', 'artifacts/b3.md'])
    const revs = body.results.map((r: { rev: number }) => r.rev)
    expect(revs).toEqual([...revs].sort((a, b) => a - b))
    // The server also brought artifacts/index up to date in the same unit, so the project is a few revisions further on.
    expect(body.project_rev).toBeGreaterThanOrEqual(revs[2])
    const files = t.ws.sqlFiles('demo')
    expect(await files.readText('artifacts/b1.md')).toBe('changed\n')
    expect(await files.readText('artifacts/b2.md')).toBe('mem')
    expect(await files.readText('artifacts/index')).toContain('artifacts/b1.md')
    const row = await t.db.get<{ changed_by: string }>('SELECT changed_by FROM files WHERE project = ? AND path = ?', ['demo', 'artifacts/b2.md'])
    expect(row?.changed_by).toBe('sync/sz')
  })

  it('applies none of it when one operation fails, and says which', async () => {
    const t = await makeTeam()
    const files = t.ws.sqlFiles('demo')
    expect((await put(t, t.sz.token, 'artifacts/pre.md', 'x', 0)).status).toBe(201)
    const before = await files.currentRev()
    const text = await files.readText(TASK_FILE)
    const res = await call(t, t.sz.token, '/p/demo/batch', {
      method: 'POST',
      json: { ops: [
        { op: 'put', path: 'artifacts/first.md', content: 'a', if_rev: 0 },
        { op: 'put', path: 'artifacts/second.md', content: 'clobbered', if_rev: 0 },
        { op: 'put', path: 'artifacts/pre.md', content: 'stale', if_rev: 99999 },
      ] },
    })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error.code).toBe('conflict')
    expect(body.failed).toEqual({ index: 2, path: 'artifacts/pre.md' })
    expect(body.current_rev).toBeGreaterThan(0)
    expect(await files.currentRev()).toBe(before)
    expect(await files.exists('artifacts/first.md')).toBe(false)
    expect(await files.readText(TASK_FILE)).toBe(text)
    expect(await files.exists('artifacts/second.md')).toBe(false)
  })

  it('rolls back a removal of a missing file, and refuses a malformed batch before doing anything', async () => {
    const t = await makeTeam()
    const files = t.ws.sqlFiles('demo')
    const before = await files.currentRev()
    const gone = await call(t, t.sz.token, '/p/demo/batch', { method: 'POST', json: { ops: [
      { op: 'put', path: 'artifacts/one.md', content: 'a', if_rev: 0 }, { op: 'delete', path: 'artifacts/nope.md', if_rev: 3 },
    ] } })
    expect(gone.status).toBe(404)
    expect((await gone.json()).failed.index).toBe(1)
    expect(await files.exists('artifacts/one.md')).toBe(false)
    const cases: [unknown, string][] = [
      [{ ops: [] }, 'bad_request'],
      [{ ops: [{ op: 'put', path: 'a.md', content: 'x' }] }, 'bad_request'],
      [{ ops: [{ op: 'put', path: 'a.md', if_rev: 0 }] }, 'bad_request'],
      [{ ops: [{ op: 'put', path: 'a.md', content: 'x', content_base64: 'eA==', if_rev: 0 }] }, 'bad_request'],
      [{ ops: [{ op: 'rename', path: 'a.md', if_rev: 0 }] }, 'bad_request'],
      [{ ops: [{ op: 'delete', path: 'a.md', if_rev: 0 }] }, 'bad_request'],
      [{ ops: [{ op: 'put', path: '../a.md', content: 'x', if_rev: 0 }] }, 'bad_path'],
      [{ ops: [{ op: 'put', path: 'a.md', content: 'x', if_rev: 0 }, { op: 'put', path: 'b/../a.md', content: 'y', if_rev: 0 }] }, 'duplicate_path'],
      [{ ops: Array.from({ length: 101 }, (_, i) => ({ op: 'put', path: `f${i}`, content: 'x', if_rev: 0 })) }, 'too_many_ops'],
    ]
    for (const [json, code] of cases) {
      const res = await call(t, t.sz.token, '/p/demo/batch', { method: 'POST', json })
      expect((await res.json()).error.code, JSON.stringify(json).slice(0, 80)).toBe(code)
    }
    const notJson = await call(t, t.sz.token, '/p/demo/batch', { method: 'POST', body: 'nope' })
    expect(notJson.status).toBe(400)
    expect(await files.currentRev()).toBe(before)
  })

  it('refuses a batch over the size limit', async () => {
    const t = await makeTeam()
    const one = 'x'.repeat(MAX_FILE_BYTES)
    const res = await call(t, t.sz.token, '/p/demo/batch', { method: 'POST', json: { ops: [
      { op: 'put', path: 'a1', content: one, if_rev: 0 }, { op: 'put', path: 'a2', content: one, if_rev: 0 },
    ] } })
    expect(res.status).toBe(413)
    expect(await t.ws.sqlFiles('demo').exists('a1')).toBe(false)
  })
})
