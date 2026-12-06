// The event log: one ordered log per project, made by the same unit of work as the files, the history lines and the
// index lines, so that they cannot disagree.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { hashOf } from '../src/core/parse'
import { loadRegister } from '../src/core/register'
import { SqlFiles } from '../src/sql/sql-files'
import { appendEvents } from '../src/team/event-log'
import { MISTAKE_BODY } from '../src/core/write'
import { P, SQL_BACKENDS, mistakeFile, sprintFile, taskPath, world, type World } from './cards-helpers'

vi.setConfig({ testTimeout: 60_000 })

const id = (n: number | string) => `T-20261001-sz-${n}`

const historyOf = async (w: World, task: string) =>
  (await w.read(`history/${task}.ndjson`)).split('\n').filter(Boolean).map((l) => JSON.parse(l) as { type: string; actor: string; data: unknown })

describe.each(SQL_BACKENDS)('the event log (%s)', (backend) => {
  it('numbers events 1, 2, 3 with no gap while many writers work at once, and each carries the revision it made', async () => {
    const w = await world([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ id: id(n) })), { backend })
    const taken = await Promise.all(Array.from({ length: 10 }, (_, i) => w.api(i % 2 ? w.t.sz : w.t.ak, `${P}/next`, { method: 'POST', agent: `bot${i}` })))
    const held = await Promise.all(taken.map(async (r) => (await r.json()).card.id as string))
    const by = Object.fromEntries(await Promise.all(held.map(async (cid) => [cid, (await w.read(taskPath(cid)).then((t) => /claimed_by: (\S+)/.exec(t)![1]!))] as const)))
    await Promise.all(held.map((cid) => w.api(by[cid]!.endsWith('/sz') ? w.t.sz : w.t.ak, `${P}/cards/${cid}/release`, { method: 'POST', agent: by[cid]!.split('/')[0], json: { status: 'in review' } })))
    const events = await w.events()
    expect(events.length).toBe(10 * 2 + 10 * 2) // claimed + status each, then status + released each
    expect(events.map((e) => e.id)).toEqual(events.map((_, i) => i + 1))
    const revs = (await w.t.db.all<{ rev: number }>('SELECT rev FROM events WHERE project = ? ORDER BY id', ['demo'])).map((r) => Number(r.rev))
    expect(revs).toEqual([...revs].sort((a, b) => a - b))
    expect(Number((await w.t.db.get<{ event_seq: number }>('SELECT event_seq FROM projects WHERE id = ?', ['demo']))!.event_seq)).toBe(events.length)
  })

  it('leaves no event and no gap when a unit rolls back', async () => {
    const w = await world([{ id: id(1) }, { id: id(2) }], { backend })
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
    const before = await w.events()
    const task = taskPath(id(1))
    // the first write would make an event; the second is refused, so the whole batch rolls back
    const res = await w.api(w.t.sz, `${P}/batch`, { method: 'POST', agent: 'a', json: { ops: [
      { op: 'put', path: task, content: (await w.read(task)).replace('status: in progress', 'status: in review'), if_rev: (await w.files.stat(task))!.rev },
      { op: 'put', path: 'tasks/index', content: 'x', if_rev: 0 },
    ] } })
    expect(res.status).toBe(403)
    expect(await w.events()).toEqual(before)
    // events written inside a transaction that then fails are gone, and the next ones carry on from the last
    await expect(w.t.db.transaction(async (tx) => {
      await appendEvents(tx, 'demo', [{ at: 1, actor: 'x/sz', type: 'changed', task: id(1), data: {} }], 1)
      throw new Error('rolled back')
    })).rejects.toThrow('rolled back')
    expect(await w.events()).toEqual(before)
    await w.api(w.t.sz, `${P}/cards/${id(2)}/take`, { method: 'POST', agent: 'a' })
    const after = await w.events()
    expect(after.map((e) => e.id)).toEqual(after.map((_, i) => i + 1))
  })

  it('lists events after an ID, in pages, each in plain words', async () => {
    const w = await world([{ id: id(1) }, { id: id(2) }, { id: id(3) }], { backend })
    for (const n of [1, 2, 3]) await w.api(w.t.sz, `${P}/cards/${id(n)}/take`, { method: 'POST', agent: `a${n}` })
    const page = await (await w.api(w.t.ak, `${P}/events?since=0&limit=4`)).json()
    expect(page.events).toHaveLength(4)
    expect(page.more).toBe(true)
    expect(page.next_since).toBe(4)
    expect(page.events[0]).toMatchObject({ id: 1, actor: 'a1/sz', type: 'claimed', task: id(1), data: { by: 'a1/sz' }, text: 'a1/sz took this card' })
    const rest = await (await w.api(w.t.ak, `${P}/events?since=${page.next_since}`)).json()
    expect(rest.events.map((e: { id: number }) => e.id)).toEqual([5, 6])
    expect(rest).toMatchObject({ more: false, next_since: 6, last_event_id: 6 })
    expect((await w.api(w.t.ak, `${P}/events?since=-1`)).status).toBe(400)
    expect((await w.api(w.t.outsider, `${P}/events`)).status).toBe(404)
  })

  it('writes the same event to the history file and to the log, with the caller as the actor', async () => {
    const w = await world([{ id: id(1), memory: true }], { backend })
    await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude-code' })
    const task = taskPath(id(1))
    await w.api(w.t.sz, `${P}/files/${task}`, { method: 'PUT', agent: 'claude-code', headers: { 'if-match-rev': String((await w.files.stat(task))!.rev) }, body: (await w.read(task)).replace('tags: []', 'tags: [api]') })
    const events = (await w.events()).filter((e) => e.task === id(1))
    const lines = await historyOf(w, id(1))
    expect(lines.map((l) => ({ type: l.type, actor: l.actor, data: l.data }))).toEqual(events.map((e) => ({ type: e.type, actor: e.actor, data: e.data })))
    expect(events.map((e) => e.type)).toEqual(['claimed', 'changed', 'changed'])
    expect(events.every((e) => e.actor === 'claude-code/sz')).toBe(true)
  })

  describe('every kind of write goes through the one unit', () => {
    it('replaying the events reproduces every card\'s status, holder and sprint, and history agrees with the log', async () => {
      const w = await world(
        [{ id: id(1), memory: true, tags: ['auth'] }, { id: id(2) }, { id: id(3) }, { id: id(4) }],
        { backend, extra: { 'sprints/S-1-a.md': sprintFile('S-1'), 'sprints/index': '# id | title | status | last updated | path\n- S-1 | Sprint S-1 | active | 2026-10-01 | sprints/S-1-a.md\n' } },
      )
      const startReg = await loadRegister(w.files)
      const base = new Map(startReg.tasks.map((t) => [t.id, { status: String(t.data.status ?? ''), holder: String(t.data.claimed_by ?? ''), sprint: String(t.data.sprint ?? '') }]))

      const { sz, ak } = w.t
      const take = (who: typeof sz, cid: string, agent: string) => w.api(who, `${P}/cards/${cid}/take`, { method: 'POST', agent })
      const rev = async (p: string) => String((await w.files.stat(p))?.rev ?? 0)
      const putFile = async (who: typeof sz, p: string, body: string, agent: string) =>
        w.api(who, `${P}/files/${p}`, { method: 'PUT', agent, body, headers: { 'if-match-rev': await rev(p) } })

      // The API: card operations and writes of every kind.
      expect((await take(sz, id(1), 'claude')).status).toBe(200)
      const t1 = taskPath(id(1))
      expect((await putFile(sz, t1, (await w.read(t1)).replace('status: in progress', 'status: in review').replace('updated: 2026-10-01', 'updated: 2026-10-01\nsprint: S-1'), 'claude')).status).toBe(200)
      expect((await putFile(sz, `memory/${id(1)}.md`, (await w.read(`memory/${id(1)}.md`)).replace('Started.', 'Moved on.'), 'claude')).status).toBe(200)
      const mine = 'T-20261008-ak-1'
      expect((await putFile(ak, `tasks/${mine}-new.md`, `---\nid: ${mine}\ntitle: New\nstatus: open\nclaimed_by:\nclaimed_at:\ntags: []\nupdated: 2026-10-08\n---\n## Goal\n`, 'kimi')).status).toBe(201)
      expect((await putFile(ak, 'mistakes/M-20261008-ak-1-x.md', mistakeFile('M-20261008-ak-1', id(1), ['auth']), 'kimi')).status).toBe(201)
      expect((await putFile(ak, 'sprints/S-2-b.md', sprintFile('S-2', 'planned'), 'kimi')).status).toBe(201)
      expect((await putFile(ak, 'artifacts/loose.md', '# loose\n', 'kimi')).status).toBe(201)
      expect((await w.api(ak, `${P}/files/artifacts/loose.md`, { method: 'DELETE', agent: 'kimi', headers: { 'if-match-rev': await rev('artifacts/loose.md') } })).status).toBe(200)
      const next = await (await w.api(ak, `${P}/next`, { method: 'POST', agent: 'kimi' })).json()
      expect((await w.api(ak, `${P}/cards/${next.card.id}/refresh`, { method: 'POST', agent: 'kimi' })).status).toBe(200)
      expect((await w.api(sz, `${P}/batch`, { method: 'POST', agent: 'claude', json: { ops: [
        { op: 'put', path: t1, content: (await w.read(t1)).replace('status: in review', 'status: done'), if_rev: Number(await rev(t1)) },
        { op: 'put', path: `memory/${id(1)}.md`, content: (await w.read(`memory/${id(1)}.md`)).replace('Moved on.', 'Finished.'), if_rev: Number(await rev(`memory/${id(1)}.md`)) },
      ] } })).status).toBe(200)
      expect((await w.api(sz, `${P}/cards/${id(1)}/release`, { method: 'POST', agent: 'claude', json: { keep_watching: true } })).status).toBe(200)
      // refused writes in between change nothing
      expect((await putFile(ak, taskPath(id(3)), 'garbage', 'kimi')).status).toBe(403)

      // The board: a person's forms.
      const a = await w.t.signIn(sz.token)
      const b = await w.t.signIn(ak.token)
      const made = await w.t.as(a, `/p/demo/tasks`, { form: { title: 'Board made', tags: 'x', goal: 'g' } })
      const bid = decodeURIComponent(made.headers.get('location')!.split('/').pop()!)
      const bpath = (await w.files.list('tasks')).find((e) => e.name.startsWith(`${bid}-`))!.name
      const braw = () => w.read(`tasks/${bpath}`)
      expect((await w.t.as(a, `/p/demo/tasks/${bid}/edit`, { form: { title: 'Board made, edited', status: 'in progress', tags: 'x,y', body: '## Goal\nchanged\n', sprint: 'S-1', priority: 'high', hash: hashOf(await braw()) } })).status).toBe(302)
      expect((await w.t.as(a, `/p/demo/tasks/${bid}/move`, { form: { status: 'blocked', back: '/p/demo/board' } })).status).toBe(302)
      expect((await w.t.as(b, `/p/demo/tasks/${id(2)}/claim`, { method: 'POST' })).status).toBe(302)
      expect((await w.t.as(b, `/p/demo/tasks/${id(2)}/release`, { method: 'POST', form: {} })).status).toBe(302)
      expect((await w.t.as(a, `/p/demo/tasks/${id(2)}/children`, { form: { title: 'A subtask' } })).status).toBe(302)
      expect((await w.t.as(a, `/p/demo/memory/${id(2)}/edit`, { form: { agent: 'x', commit: '', phase: '', body: '## Done\nsome\n', hash: '' } })).status).toBe(302)
      const m = await w.t.as(a, `/p/demo/mistakes`, { form: { task: id(2), summary: 'Lost it', tags: 't', body: MISTAKE_BODY.replace('## Rule for next time\n', '## Rule for next time\nKeep it.\n') } })
      expect(m.status).toBe(302)
      const mid = decodeURIComponent(m.headers.get('location')!.split('/').pop()!)
      const mfile = (await w.files.list('mistakes')).find((e) => e.name.startsWith(`${mid}-`))!.name
      expect((await w.t.as(b, `/p/demo/mistakes/${mid}/edit`, { form: { status: 'superseded', tags: 't', superseded_by: '', promoted_to: '', body: await w.read(`mistakes/${mfile}`).then((r) => r.split('---\n').slice(2).join('---\n')), hash: hashOf(await w.read(`mistakes/${mfile}`)) } })).status).toBe(302)
      const sp = await w.t.as(a, `/p/demo/sprints`, { form: { name: 'Third', start: '2026-11-01', end: '2026-11-14', goal: 'g' } })
      expect(sp.status).toBe(302)
      const sid = decodeURIComponent(sp.headers.get('location')!.split('/').pop()!)
      const sfile = (await w.files.list('sprints')).find((e) => e.name.startsWith(`${sid}-`))!.name
      const sraw = await w.read(`sprints/${sfile}`)
      expect((await w.t.as(a, `/p/demo/sprints/${sid}/edit`, { form: { name: 'Third', start: '2026-11-01', end: '2026-11-14', status: 'planned', body: sraw.split('---\n').slice(2).join('---\n'), hash: hashOf(sraw) } })).status).toBe(302)
      expect((await w.t.as(b, `/p/demo/tasks/${id(1)}/watch`, { method: 'POST' })).status).toBe(302)
      // the board overriding a live lock, with the confirmation it asks for
      expect((await take(sz, id(4), 'claude')).status).toBe(200)
      expect((await w.t.as(b, `/p/demo/tasks/${id(4)}/move`, { form: { status: 'in review', back: '/p/demo/board' } })).status).toBe(409)
      expect((await w.t.as(b, `/p/demo/tasks/${id(4)}/move`, { form: { status: 'in review', confirm: '1', back: '/p/demo/board' } })).status).toBe(302)

      // Replay the events over the state before the script and compare with the files.
      const state = new Map(base)
      const events = await w.events()
      for (const e of events) {
        const s = state.get(e.task) ?? { status: '', holder: '', sprint: '' }
        if (e.type === 'created') { s.status = 'open'; s.holder = ''; s.sprint = '' }
        if (e.type === 'claimed') s.holder = String(e.data.by)
        if (e.type === 'released') s.holder = ''
        if (e.type === 'sprint') s.sprint = String(e.data.to ?? '')
        if (e.type === 'changed' && e.data.field === 'status') s.status = String(e.data.to)
        state.set(e.task, s)
      }
      const final = await loadRegister(w.files)
      expect(final.tasks.length).toBe(7)
      for (const t of final.tasks) {
        expect(state.get(t.id), t.id).toEqual({ status: String(t.data.status ?? ''), holder: String(t.data.claimed_by ?? ''), sprint: String(t.data.sprint ?? '') })
      }
      // every kind of event was made, by the right actors
      const kinds = new Set(events.map((e) => e.type))
      for (const k of ['created', 'changed', 'claimed', 'released', 'memory', 'mistake', 'child', 'sprint']) expect(kinds.has(k), k).toBe(true)
      const actors = [...new Set(events.map((e) => e.actor))]
      expect(actors).toEqual(expect.arrayContaining(['claude/sz', 'kimi/ak', 'salman-zafar/sz', 'ada-khan/ak']))
      // the override is recorded on the events it made
      const overridden = events.filter((e) => e.task === id(4) && e.actor === 'ada-khan/ak')
      expect(overridden.length).toBeGreaterThan(0)
      expect(overridden.every((e) => e.data.override === 'claude/sz')).toBe(true)
      expect(events.filter((e) => e.data.override !== undefined && !(e.task === id(4) && e.actor === 'ada-khan/ak'))).toEqual([])
      // ids are consecutive and the history files hold exactly the same events
      expect(events.map((e) => e.id)).toEqual(events.map((_, i) => i + 1))
      for (const t of final.tasks) {
        const lines = await historyOf(w, t.id).catch(() => [])
        expect(lines.map((l) => ({ type: l.type, actor: l.actor, data: l.data })), t.id).toEqual(events.filter((e) => e.task === t.id).map((e) => ({ type: e.type, actor: e.actor, data: e.data })))
      }
      // and the index lines are in step with the files
      const { checkHealth } = await import('../src/core/health')
      const warnings = (await checkHealth(final, { now: new Date(w.clock.t) })).filter((x) => x.kind === 'index-out-of-date' || x.kind === 'not-indexed' || x.kind === 'missing-file')
      expect(warnings).toEqual([])
    })
  })
})

describe.each(SQL_BACKENDS)('reads (%s)', (backend) => {
  it('load pages and API reads without taking the project\'s write lock', async () => {
    const w = await world([{ id: id(1), memory: true }, { id: id(2) }], { backend })
    const cookie = await w.t.signIn(w.t.sz.token)
    const spy = vi.spyOn(SqlFiles.prototype, 'exclusive')
    try {
      for (const url of ['/p/demo/board', '/p/demo/tasks', `/p/demo/tasks/${id(1)}`, '/p/demo/memory', '/p/demo/health', '/p/demo/sprints', '/']) {
        expect((await w.t.as(cookie, url)).status, url).toBe(200)
      }
      for (const url of [`${P}/changes?since=0`, `${P}/rev`, `${P}/events`, `${P}/inbox`, `${P}/files/${taskPath(id(1))}`]) {
        expect((await w.api(w.t.sz, url)).status, url).toBe(200)
      }
      expect(spy).not.toHaveBeenCalled()
      // a write does
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      expect(spy).toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
})

describe('no write path skips the unit', () => {
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  const SRC = path.join(import.meta.dirname, '..', 'src')
  const sources = walk(SRC).filter((f) => /\.tsx?$/.test(f))

  it('touches the files table, or makes a SqlFiles, only in the SQL layer and in the one place that wraps it', () => {
    const touchers = sources.filter((f) => /\b(INSERT INTO files|UPDATE files|DELETE FROM files)\b/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f))
    expect(touchers).toEqual(['sql/sql-files.ts'])
    const makers = sources.filter((f) => /new SqlFiles\(/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f)).sort()
    // the server workspace makes the one SqlFiles per project; transfer.ts is the operator's import and export commands
    expect(makers).toEqual(['sql/transfer.ts', 'team/server-workspace.ts'])
    const users = sources.filter((f) => /\.sqlFiles\(/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f)).sort()
    expect(users).toEqual(['team/project-files.ts'])
  })

  it('gives the board and the API only ProjectFiles, whose every write runs as a unit', () => {
    const ws = fs.readFileSync(path.join(SRC, 'team', 'server-workspace.ts'), 'utf8')
    expect(ws).toMatch(/return new ProjectFiles\(this, id, boardWriter\(viewer\), 'board'\)/)
    const api = fs.readFileSync(path.join(SRC, 'team', 'api.ts'), 'utf8')
    expect(api).toMatch(/new ProjectFiles\(ws, id, caller\.writer, 'api'\)/)
    const unit = fs.readFileSync(path.join(SRC, 'team', 'project-files.ts'), 'utf8')
    // write, append and remove each go through `exclusive`, which is the unit
    for (const method of ['write', 'append', 'remove']) {
      expect(unit, method).toMatch(new RegExp(`${method}\\([^)]*\\)[^{]*\\{[\\s\\S]{0,120}return this\\.exclusive\\(`))
    }
  })
})
