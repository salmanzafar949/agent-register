// The write rule on the API: who may change which file, what is refused and why, and that a refusal changes nothing.
import { describe, expect, it, vi } from 'vitest'
import { P, SQL_BACKENDS, learningFile, mistakeFile, sprintFile, taskPath, world } from './cards-helpers'
import { CONTENTS_HEADER, INDEX_HEADER } from '../src/core/write'

vi.setConfig({ testTimeout: 60_000 })

const id = (n: number | string) => `T-20261001-sz-${n}`
const memoryPath = (n: number | string) => `memory/${id(n)}.md`

const put = (w: Awaited<ReturnType<typeof world>>, who: { token: string }, path: string, content: string, rev: number, agent = 'a') =>
  w.api(who as never, `${P}/files/${path}`, { method: 'PUT', body: content, agent, headers: { 'if-match-rev': String(rev) } })

async function revOf(w: Awaited<ReturnType<typeof world>>, path: string): Promise<number> {
  return (await w.files.stat(path))?.rev ?? 0
}

/** Everything that must stay the same when a write is refused. */
async function state(w: Awaited<ReturnType<typeof world>>) {
  const files = await w.t.db.all<{ path: string; hash: string; rev: number }>('SELECT path, hash, rev FROM files WHERE project = ? ORDER BY path', ['demo'])
  return { files, rev: await w.rev(), events: await w.events() }
}

describe.each(SQL_BACKENDS)('the write rule (%s)', (backend) => {
  const held = (extra = {}) => world([{ id: id(1), memory: true }, { id: id(2) }, { id: `${id(2)}.1`, parent: id(2) }], { backend, ...extra })

  describe('a held card', () => {
    it('refuses a write to its task or memory file by anyone but the holder, and changes nothing', async () => {
      const w = await held()
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude-code' })
      const task = taskPath(id(1))
      const text = await w.read(task)
      const before = await state(w)
      for (const [who, agent] of [[w.t.ak, 'claude-code'], [w.t.sz, 'cursor']] as const) {
        const rev = await revOf(w, task)
        const a = await put(w, who, task, text.replace('Do the thing.', 'Hijacked.'), rev, agent)
        expect(a.status).toBe(403)
        expect(await a.json()).toMatchObject({ error: { code: 'not_holder' }, task: id(1), holder: 'claude-code/sz' })
        const m = await put(w, who, memoryPath(1), (await w.read(memoryPath(1))).replace('Started.', 'Hijacked.'), await revOf(w, memoryPath(1)), agent)
        expect(m.status).toBe(403)
        expect((await m.json()).error.code).toBe('not_holder')
        const b = await w.api(who, `${P}/batch`, { method: 'POST', agent, json: { ops: [{ op: 'put', path: task, content: 'x', if_rev: rev }] } })
        expect(b.status).toBe(403)
      }
      expect(await state(w)).toEqual(before)
    })

    it('lets the holder write them, with the index and an event following in the same step', async () => {
      const w = await held()
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'claude-code' })
      const task = taskPath(id(1))
      const events = (await w.events()).length
      const edited = (await w.read(task)).replace('Do the thing.', 'Done the thing.').replace('status: in progress', 'status: in review')
      const res = await put(w, w.t.sz, task, edited, await revOf(w, task), 'claude-code')
      expect(res.status).toBe(200)
      const mem = await put(w, w.t.sz, memoryPath(1), (await w.read(memoryPath(1))).replace('Started.', 'Finished.'), await revOf(w, memoryPath(1)), 'claude-code')
      expect(mem.status).toBe(200)
      expect(await w.read('tasks/index')).toContain(`${id(1)} | Card ${id(1)} | in review (claude-code/sz)`)
      const added = (await w.events()).slice(events)
      expect(added.map((e) => [e.type, e.actor])).toEqual([['changed', 'claude-code/sz'], ['changed', 'claude-code/sz'], ['memory', 'claude-code/sz']].slice(0, added.length))
      expect(added.map((e) => e.type)).toEqual(expect.arrayContaining(['changed', 'memory']))
      expect(await w.read('history/' + id(1) + '.ndjson')).toContain('"to":"in review"')
    })

    it('refuses any write to a card nobody holds, and says to take it first', async () => {
      const w = await held()
      const r = await put(w, w.t.sz, taskPath(id(1)), (await w.read(taskPath(id(1)))).replace('Do the thing.', 'x'), await revOf(w, taskPath(id(1))))
      expect(r.status).toBe(403)
      const body = await r.json()
      expect(body).toMatchObject({ error: { code: 'not_holder' }, task: id(1), holder: null })
      expect(body.error.message).toContain('take')
    })

    it('lets the holder of a subtask without memory of its own write its parent memory file, and nobody else', async () => {
      const w = await world([{ id: id(2), memory: true }, { id: `${id(2)}.1`, parent: id(2) }], { backend })
      await w.api(w.t.sz, `${P}/cards/${id(2)}.1/take`, { method: 'POST', agent: 'a' })
      const mem = memoryPath(2)
      const text = await w.read(mem)
      const ok = await put(w, w.t.sz, mem, text.replace('Started.', 'Started.\nSubtask note.'), await revOf(w, mem), 'a')
      expect(ok.status).toBe(200)
      const other = await put(w, w.t.ak, mem, text.replace('Started.', 'Nope.'), await revOf(w, mem), 'a')
      expect(other.status).toBe(403)
      // the parent's task file is not the subtask holder's to write
      const task = await put(w, w.t.sz, taskPath(id(2)), (await w.read(taskPath(id(2)))).replace('Do the thing.', 'x'), await revOf(w, taskPath(id(2))), 'a')
      expect(task.status).toBe(403)
    })

    it('does not let a card be deleted', async () => {
      const w = await held()
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      const r = await w.api(w.t.sz, `${P}/files/${taskPath(id(1))}`, { method: 'DELETE', agent: 'a', headers: { 'if-match-rev': String(await revOf(w, taskPath(id(1)))) } })
      expect(r.status).toBe(403)
      expect((await r.json()).error.code).toBe('cannot_delete_card')
    })

    it('does not let a parent be marked done while a subtask is unfinished', async () => {
      const w = await held()
      await w.api(w.t.sz, `${P}/cards/${id(2)}/take`, { method: 'POST', agent: 'a' })
      const task = taskPath(id(2))
      const r = await put(w, w.t.sz, task, (await w.read(task)).replace('status: in progress', 'status: done'), await revOf(w, task), 'a')
      expect(r.status).toBe(409)
      expect((await r.json()).error.code).toBe('unfinished_children')
    })
  })

  describe('claims cannot be forged', () => {
    it('refuses a change to claimed_by or claimed_at by PUT or batch, for the holder and for anyone else', async () => {
      const w = await held()
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      await w.api(w.t.sz, `${P}/cards/${id(2)}/take`, { method: 'POST', agent: 'a' })
      const before = await state(w)
      const task = taskPath(id(1))
      const text = await w.read(task)
      const forged = [
        text.replace(/claimed_by: .*/, 'claimed_by: mallory/ak'),
        text.replace(/claimed_by: .*/, 'claimed_by:'),
        text.replace(/claimed_at: .*/, 'claimed_at: 2030-01-01T00:00:00Z'),
      ]
      // the holder cannot change the claim by editing; someone else is refused as not the holder
      for (const [who, code] of [[w.t.sz, 'use_card_operations'], [w.t.ak, 'not_holder']] as const) {
        for (const body of forged) {
          const r = await put(w, who, task, body, await revOf(w, task), 'a')
          expect(r.status).toBe(403)
          expect((await r.json()).error.code).toBe(code)
          const b = await w.api(who, `${P}/batch`, { method: 'POST', agent: 'a', json: { ops: [{ op: 'put', path: task, content: body, if_rev: await revOf(w, task) }] } })
          expect(b.status).toBe(403)
          expect((await b.json()).error.code).toBe(code)
        }
      }
      // an unheld card cannot be claimed by editing it either
      const free = await world([{ id: id(5) }], { backend })
      const t5 = taskPath(id(5))
      const steal = (await free.read(t5)).replace(/claimed_by: .*/, 'claimed_by: a/sz')
      const s = await put(free, free.t.sz, t5, steal, await revOf(free, t5), 'a')
      expect(s.status).toBe(403)
      expect((await s.json()).error.code).toBe('not_holder')
      expect(await state(w)).toEqual(before)
    })
  })

  describe('generated and foreign files', () => {
    it('refuses to write or delete an index or anything under history/', async () => {
      const w = await held()
      const before = await state(w)
      for (const path of ['tasks/index', 'memory/index', 'mistakes/index', 'artifacts/index', 'sprints/index', `history/${id(1)}.ndjson`, 'history/new.ndjson']) {
        const r = await put(w, w.t.sz, path, 'x\n', await revOf(w, path))
        expect(r.status, path).toBe(403)
        expect((await r.json()).error.code).toBe('generated_file')
        const d = await w.api(w.t.sz, `${P}/files/${path}`, { method: 'DELETE', headers: { 'if-match-rev': '1' } })
        expect(d.status, path).toBe(403)
      }
      const b = await w.api(w.t.sz, `${P}/batch`, { method: 'POST', json: { ops: [{ op: 'put', path: 'history/x.ndjson', content: 'x', if_rev: 0 }] } })
      expect(b.status).toBe(403)
      expect(await state(w)).toEqual(before)
    })

    it('refuses a path that is not part of a register', async () => {
      const w = await held()
      for (const path of ['README.md', 'tasks/notes.txt', 'tasks/sub/x.md', 'config/x.md']) {
        const r = await put(w, w.t.sz, path, 'x', 0)
        expect(r.status, path).toBe(403)
        expect((await r.json()).error.code).toBe('not_a_register_path')
      }
    })

    it('keeps the index up to date after an accepted write: a new artifact gets a line, a removed one loses it', async () => {
      const w = await held()
      expect((await put(w, w.t.sz, `artifacts/${id(1)}/report.md`, '# r\n', 0)).status).toBe(201)
      expect(await w.read('artifacts/index')).toContain(`${id(1)} | report.md | file |`)
      const rev = await revOf(w, `artifacts/${id(1)}/report.md`)
      const del = await w.api(w.t.ak, `${P}/files/artifacts/${id(1)}/report.md`, { method: 'DELETE', headers: { 'if-match-rev': String(rev) } })
      expect(del.status).toBe(200)
      expect(await w.read('artifacts/index')).not.toContain('report.md')
    })
  })

  describe('malformed files', () => {
    it('refuses front matter that does not parse, or lacks a field, in a task, memory, mistake or sprint file, with the reason', async () => {
      const w = await held({ extra: { 'sprints/S-1-a.md': sprintFile('S-1') } })
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      const before = await state(w)
      const cases: [string, string, RegExp][] = [
        [taskPath(id(1)), 'no front matter at all', /no front matter/],
        [taskPath(id(1)), '---\nid: [unclosed\ntitle: x\n---\nbody\n', /cannot be parsed/],
        [taskPath(id(1)), `---\nid: ${id(1)}\nstatus: open\n---\n`, /missing required field: title/],
        [taskPath(id(1)), `---\nid: ${id(1)}\ntitle: x\nstatus: nearly-done\n---\n`, /unknown status: nearly-done/],
        [memoryPath(1), 'plain text', /no front matter/],
        [memoryPath(1), `---\nagent: x\n---\n`, /missing required field: task/],
        ['mistakes/M-1-x.md', '---\ntags: [a]\n---\n', /missing required field/],
        ['sprints/S-9-x.md', '---\nid: S-9\nname: x\n---\n', /missing required field: status/],
        ['sprints/S-9-x.md', '---\nid: S-9\nname: x\nstatus: paused\n---\n', /unknown status/],
      ]
      for (const [path, content, reason] of cases) {
        const r = await put(w, w.t.sz, path, content, await revOf(w, path), 'a')
        expect(r.status, path + content).toBe(422)
        const body = await r.json()
        expect(body.error.code).toBe('malformed')
        expect(body.error.message).toMatch(reason)
      }
      expect(await state(w)).toEqual(before)
    })
  })

  describe('creating cards, mistakes and sprints', () => {
    const newCard = (cid: string, extra = '') => `---\nid: ${cid}\ntitle: New one\nstatus: open\nclaimed_by:\nclaimed_at:\ntags: []\nupdated: 2026-10-08\n${extra}---\n## Goal\nx\n`

    it('lets any member create a card with a well formed ID of their own, unheld and open, and records it', async () => {
      const w = await held()
      const cid = 'T-20261008-ak-1'
      const r = await put(w, w.t.ak, `tasks/${cid}-new-one.md`, newCard(cid), 0, 'kimi')
      expect(r.status).toBe(201)
      expect(await w.read('tasks/index')).toContain(`${cid} | New one | open |`)
      const ev = (await w.events()).filter((e) => e.task === cid)
      expect(ev.map((e) => [e.type, e.actor])).toEqual([['created', 'kimi/ak']])
    })

    it('refuses an ID that is taken, badly formed, or carries someone else\'s code', async () => {
      const w = await held()
      const cases: [string, string, number, string, { token: string }?][] = [
        [`tasks/${id(1)}-again.md`, newCard(id(1)), 409, 'id_taken', w.t.sz],
        ['tasks/T-20261008-ak-1-x.md', newCard('T-20261008-sz-7'), 422, 'malformed'],
        ['tasks/T-20261008-sz-7-x.md', newCard('T-20261008-sz-7'), 422, 'bad_card_id'],
        ['tasks/my-card.md', newCard('my-card'), 422, 'bad_card_id'],
        ['tasks/T-20261008-ak-2-x.md', newCard('T-20261008-ak-2', 'parent: T-1\n'), 422, 'malformed'],
      ]
      for (const [path, content, status, code, who] of cases) {
        const r = await put(w, who ?? w.t.ak, path, content, 0)
        expect(r.status, path).toBe(status)
        expect((await r.json()).error.code, path).toBe(code)
      }
    })

    it('refuses a new card that is held, in progress, or claims to be held by someone else', async () => {
      const w = await held()
      const cid = 'T-20261008-ak-3'
      for (const body of [
        newCard(cid).replace('claimed_by:\n', 'claimed_by: sz/sz\n'),
        newCard(cid).replace('claimed_by:\n', 'claimed_by: kimi/ak\n').replace('claimed_at:\n', 'claimed_at: 2026-10-08T00:00:00Z\n'),
      ]) {
        const r = await put(w, w.t.ak, `tasks/${cid}-x.md`, body, 0, 'kimi')
        expect(r.status).toBe(403)
        expect((await r.json()).error.code).toBe('use_card_operations')
      }
      const r = await put(w, w.t.ak, `tasks/${cid}-x.md`, newCard(cid).replace('status: open', 'status: in progress'), 0)
      expect(r.status).toBe(422)
    })

    it('creates a subtask of an existing parent, and refuses one of a card that is missing or already a subtask', async () => {
      const w = await held()
      const child = `${id(1)}.5`
      const ok = await put(w, w.t.ak, `tasks/${child}-sub.md`, newCard(child, `parent: ${id(1)}\n`).replace('id: ', 'id: '), 0)
      expect(ok.status).toBe(201)
      const noParent = `T-20261001-sz-77.1`
      const missing = await put(w, w.t.ak, `tasks/${noParent}-sub.md`, newCard(noParent, 'parent: T-20261001-sz-77\n'), 0)
      expect(missing.status).toBe(404)
      const grand = `${child}.1`
      const g = await put(w, w.t.ak, `tasks/${grand}-sub.md`, newCard(grand, `parent: ${child}\n`), 0)
      expect(g.status).toBe(422)
      const wrong = `${id(1)}.6`
      expect((await put(w, w.t.ak, `tasks/${wrong}-s.md`, newCard(wrong), 0)).status).toBe(422)
    })

    it('lets any member add or change a mistake whose task exists, and refuses one whose task does not', async () => {
      const w = await held()
      const ok = await put(w, w.t.ak, 'mistakes/M-20261008-ak-1-x.md', mistakeFile('M-20261008-ak-1', id(1), ['auth']), 0)
      expect(ok.status).toBe(201)
      expect(await w.read('mistakes/index')).toContain('M-20261008-ak-1 | Always check the lock first. | active [auth]')
      const rev = await revOf(w, 'mistakes/M-20261008-ak-1-x.md')
      const edit = await put(w, w.t.sz, 'mistakes/M-20261008-ak-1-x.md', mistakeFile('M-20261008-ak-1', id(1), ['auth'], 'superseded'), rev)
      expect(edit.status).toBe(200)
      const bad = await put(w, w.t.ak, 'mistakes/M-20261008-ak-2-x.md', mistakeFile('M-20261008-ak-2', 'T-nope', ['auth']), 0)
      expect(bad.status).toBe(404)
      expect((await bad.json()).error.code).toBe('card_not_found')
      const dup = await put(w, w.t.ak, 'mistakes/M-20261008-ak-9-y.md', mistakeFile('M-20261008-ak-1', id(1), ['auth']), 0)
      expect(dup.status).toBe(409)
    })

    it('lets any member add a sprint, and keeps one active at a time', async () => {
      const w = await held()
      expect((await put(w, w.t.ak, 'sprints/S-1-a.md', sprintFile('S-1'), 0)).status).toBe(201)
      const second = await put(w, w.t.ak, 'sprints/S-2-b.md', sprintFile('S-2'), 0)
      expect(second.status).toBe(409)
      expect((await second.json()).error.code).toBe('active_sprint')
      expect((await put(w, w.t.ak, 'sprints/S-2-b.md', sprintFile('S-2', 'planned'), 0)).status).toBe(201)
      expect(await w.read('sprints/index')).toContain('S-2 | Sprint S-2 | planned')
    })
  })

  describe('a learning', () => {
    const [A, B] = ['L-20261206-sz-1', 'L-20261210-ak-1']
    const mine = `learnings/${A}-tokens.md`, theirs = `learnings/${B}-tokens.md`
    const del = (w: Awaited<ReturnType<typeof world>>, who: { token: string }, path: string, rev: number) =>
      w.api(who as never, `${P}/files/${path}`, { method: 'DELETE', agent: 'a', headers: { 'if-match-rev': String(rev) } })
    const textA = learningFile(A, id(1), ['auth'], 'Tokens rotate hourly.')

    it('lets a member add, change and delete a learning that carries their own code, with the indexes following', async () => {
      const w = await held()
      expect((await put(w, w.t.sz, mine, textA, 0)).status).toBe(201)
      expect(await w.read('learnings/index')).toBe(`${INDEX_HEADER}- ${A} | Tokens rotate hourly. | active [auth] | 2026-12-06 | ${mine}\n`)
      expect(await w.read('index')).toBe(`${CONTENTS_HEADER}- auth\n`)
      const changed = await put(w, w.t.sz, mine, learningFile(A, id(1), ['deploy'], 'Tokens rotate daily.'), await revOf(w, mine))
      expect(changed.status).toBe(200)
      expect(await w.read('learnings/index')).toContain(`${A} | Tokens rotate daily. | active [deploy] |`)
      expect(await w.read('index')).toBe(`${CONTENTS_HEADER}- deploy\n`)
      expect((await del(w, w.t.sz, mine, await revOf(w, mine))).status).toBe(200)
      expect(await w.read('learnings/index')).toBe(INDEX_HEADER)
      expect(await w.read('index')).toBe(CONTENTS_HEADER)
    })

    it('refuses anyone else: creating under another code, changing it, deleting it, by PUT, DELETE or batch', async () => {
      const w = await held()
      await put(w, w.t.sz, mine, textA, 0)
      const before = await state(w)
      const rev = await revOf(w, mine)
      const other = `learnings/L-20261206-sz-2-other.md`
      const attempts = [
        await put(w, w.t.ak, other, learningFile('L-20261206-sz-2', id(1), ['auth']), 0),
        await put(w, w.t.ak, mine, textA.replace('hourly', 'never'), rev),
        await del(w, w.t.ak, mine, rev),
        await w.api(w.t.ak, `${P}/batch`, { method: 'POST', agent: 'a', json: { ops: [{ op: 'put', path: mine, content: 'x', if_rev: rev }] } }),
        await w.api(w.t.ak, `${P}/batch`, { method: 'POST', agent: 'a', json: { ops: [{ op: 'delete', path: mine, if_rev: rev }] } }),
      ]
      for (const res of attempts) {
        expect(res.status).toBe(403)
        const body = await res.json()
        expect(body.error.code).toBe('not_author')
        expect(body.error.message).toMatch(/Only its author changes or deletes a learning/)
        expect(body.error.message).toMatch(/supersedes: \[L-20261206-sz-\d\]/)
      }
      expect(await state(w)).toEqual(before)
    })

    it('lets someone else supersede it: the old file is untouched and both index lines say so', async () => {
      const w = await held()
      await put(w, w.t.sz, mine, textA, 0)
      const res = await put(w, w.t.ak, theirs, learningFile(B, id(1), ['auth'], 'Tokens rotate every 15 minutes.', [A], '2026-12-10'), 0)
      expect(res.status).toBe(201)
      expect(await w.read(mine)).toBe(textA)
      const index = await w.read('learnings/index')
      expect(index).toContain(`- ${A} | Tokens rotate hourly. | superseded [auth] | 2026-12-06 | ${mine}\n`)
      expect(index).toContain(`- ${B} | Tokens rotate every 15 minutes. | active [auth] supersedes ${A} | 2026-12-10 | ${theirs}\n`)
    })

    it('refuses a learning whose name and id disagree, that names no card, or that does not parse, and changes nothing', async () => {
      const w = await held()
      await put(w, w.t.sz, mine, textA, 0)
      const before = await state(w)
      const cases: [string, string, number, string][] = [
        // The name carries my code, the content carries someone else's ID.
        ['learnings/L-20261206-sz-3-x.md', learningFile('L-20261206-ak-9', id(1), ['auth']), 422, 'malformed'],
        ['learnings/L-20261206-sz-3-x.md', learningFile('L-20261206-sz-4', id(1), ['auth']), 422, 'malformed'],
        ['learnings/tokens.md', textA, 422, 'bad_learning_id'],
        ['learnings/L-20261206-sz-3-x.md', learningFile('L-20261206-sz-3', 'T-20200101-sz-9', ['auth']), 404, 'card_not_found'],
        // A second file with an ID already in use.
        [`learnings/${A}-again.md`, textA, 409, 'id_taken'],
        ['learnings/L-20261206-sz-3-x.md', 'no front matter', 422, 'malformed'],
        // Tags, supersedes and related are lists of plain values, not maps or nested lists.
        ['learnings/L-20261206-sz-3-x.md', `---\nid: L-20261206-sz-3\ntask: ${id(1)}\ntags:\n  a: 1\n---\n`, 422, 'malformed'],
        ['learnings/L-20261206-sz-3-x.md', `---\nid: L-20261206-sz-3\ntask: ${id(1)}\ntags: [auth]\nsupersedes: [[x]]\n---\n`, 422, 'malformed'],
        ['learnings/L-20261206-sz-3-x.md', `---\nid: L-20261206-sz-3\n---\n`, 422, 'malformed'],
      ]
      for (const [path, content, status, code] of cases) {
        const res = await put(w, w.t.sz, path, content, 0)
        expect(res.status, `${path} ${code}`).toBe(status)
        expect((await res.json()).error.code).toBe(code)
      }
      expect(await state(w)).toEqual(before)
    })

    it('refuses a write to learnings/index and to the contents page, which the server keeps', async () => {
      const w = await held()
      await put(w, w.t.sz, mine, textA, 0)
      const before = await state(w)
      for (const path of ['learnings/index', 'index']) {
        const p = await put(w, w.t.sz, path, 'mine now\n', await revOf(w, path))
        expect(p.status, path).toBe(403)
        expect((await p.json()).error.code).toBe('generated_file')
        const d = await del(w, w.t.sz, path, await revOf(w, path))
        expect((await d.json()).error.code).toBe('generated_file')
      }
      expect(await state(w)).toEqual(before)
    })

    it('still refuses a path under learnings/ that is not a learning', async () => {
      const w = await held()
      for (const path of ['learnings/sub/x.md', 'learnings/notes.txt', 'learnings/.hidden.md']) {
        const r = await put(w, w.t.sz, path, 'x', 0)
        expect(r.status, path).toBe(403)
        const body = await r.json()
        expect(body.error.code).toBe('not_a_register_path')
        expect(body.error.message).toMatch(/sprints\/ or learnings\/\./)
      }
    })

    it('a batch with one refused learning writes nothing', async () => {
      const w = await held()
      const before = await state(w)
      const res = await w.api(w.t.ak, `${P}/batch`, { method: 'POST', agent: 'a', json: { ops: [
        { op: 'put', path: theirs, content: learningFile(B, id(1), ['auth']), if_rev: 0 },
        { op: 'put', path: mine, content: textA, if_rev: 0 },
      ] } })
      expect(res.status).toBe(403)
      expect(await state(w)).toEqual(before)
    })
  })

  describe('a batch', () => {
    it('applies nothing and records no event when one write in it is refused', async () => {
      const w = await held()
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      const before = await state(w)
      const task = taskPath(id(1))
      const text = await w.read(task)
      const res = await w.api(w.t.sz, `${P}/batch`, {
        method: 'POST', agent: 'a',
        json: { ops: [
          { op: 'put', path: task, content: text.replace('Do the thing.', 'Changed.').replace('status: in progress', 'status: in review'), if_rev: await revOf(w, task) },
          { op: 'put', path: `artifacts/${id(1)}/a.md`, content: 'a', if_rev: 0 },
          { op: 'put', path: taskPath(id(2)), content: (await w.read(taskPath(id(2)))).replace('Do the thing.', 'Not mine.'), if_rev: await revOf(w, taskPath(id(2))) },
        ] },
      })
      expect(res.status).toBe(403)
      const body = await res.json()
      expect(body.error.code).toBe('not_holder')
      expect(body.failed).toEqual({ index: 2, path: taskPath(id(2)) })
      expect(await state(w)).toEqual(before)
    })

    it('lets the holder push a status change and a memory update together, as one step with its events', async () => {
      const w = await held()
      await w.api(w.t.sz, `${P}/cards/${id(1)}/take`, { method: 'POST', agent: 'a' })
      const task = taskPath(id(1))
      const events = (await w.events()).length
      const res = await w.api(w.t.sz, `${P}/batch`, {
        method: 'POST', agent: 'a',
        json: { ops: [
          { op: 'put', path: task, content: (await w.read(task)).replace('status: in progress', 'status: in review'), if_rev: await revOf(w, task) },
          { op: 'put', path: memoryPath(1), content: (await w.read(memoryPath(1))).replace('Started.', 'All done.'), if_rev: await revOf(w, memoryPath(1)) },
        ] },
      })
      expect(res.status).toBe(200)
      const added = (await w.events()).slice(events)
      expect(added.map((e) => e.type).sort()).toEqual(['changed', 'memory'])
      // one unit: both events carry the same project revision
      const revs = await w.t.db.all<{ rev: number }>('SELECT rev FROM events WHERE project = ? AND id > ?', ['demo', events])
      expect(new Set(revs.map((r) => Number(r.rev))).size).toBe(1)
    })
  })
})
