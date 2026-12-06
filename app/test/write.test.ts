import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RegisterFiles } from '../src/core/files'
import { checkHealth } from '../src/core/health'
import { parseDoc, str, list } from '../src/core/parse'
import { readHistory } from '../src/core/history'
import { childrenOf, loadRegister, priorityOf, sprintOf } from '../src/core/register'
import {
  ActiveSprintError, BlockedByParentError, NotFoundError, StaleError, UnfinishedChildrenError, addChild, claimTask,
  createMistake, createSprint, createTask, hashOf, releaseTask, saveMemory, setBody, setFrontMatter, setTaskPriority,
  moveTask, setTaskSprint, updateMistake, updateSprint, updateTask, upsertIndexLine, CONTENTS_HEADER, contentsText, topicsIn,
} from '../src/core/write'
import {
  CHILD_FILE, CHILD_ID, HEADER, MISTAKE_FILE, MISTAKE_ID, SPRINT_FILE, SPRINT_ID, TASK_FILE, TASK_ID, fixture, fixtureV2,
  BACKENDS, fixtureV3, makeFx, makeProject, tempDir,
} from './helpers'


describe('setFrontMatter', () => {
  it('changes only the named fields and keeps lists inline', () => {
    const out = setFrontMatter('---\nid: T-1\nstatus: open\ntags: [a]\nclaimed_by: x\n---\nbody\n', {
      status: 'done', tags: ['a', 'b'], claimed_by: null,
    })
    expect(out).toBe('---\nid: T-1\nstatus: done\ntags: [a, b]\nclaimed_by:\n---\nbody\n')
  })

  it('keeps the comments the templates put after a field', () => {
    const raw = '---\nstatus: open               # open | in progress | blocked\nclaimed_by:                # <agent>/<initials>\ncommit: 3f2a9c1   # HEAD\n---\nbody\n'
    const out = setFrontMatter(raw, { status: 'done', claimed_by: 'codex/sz', commit: '1234567' })
    expect(out).toContain('# open | in progress | blocked')
    expect(out).toContain('# <agent>/<initials>')
    expect(out).toContain('# HEAD')
    const d = parseDoc(out).data
    expect([str(d.status), str(d.claimed_by), str(d.commit)]).toEqual(['done', 'codex/sz', '1234567'])
  })

  it('adds a field that was not there and refuses a file it cannot parse', () => {
    expect(setFrontMatter('---\nid: T-1\n---\n', { updated: '2026-10-03' })).toBe('---\nid: T-1\nupdated: 2026-10-03\n---\n')
    expect(() => setFrontMatter('no front matter', { a: 1 })).toThrow(/no front matter/)
    expect(() => setFrontMatter('---\ntags: [a\n---\n', { a: 1 })).toThrow(/cannot be parsed/)
    expect(() => setFrontMatter('---\n- a\n---\n', { a: 1 })).toThrow(/not a list of fields/)
  })
})

describe('setBody', () => {
  it('replaces the body and stores it with \\n line endings', () => {
    expect(setBody('---\r\nid: T-1\r\n---\r\nold\r\n', 'new\r\nbody\r\n')).toBe('---\nid: T-1\n---\nnew\nbody\n')
  })
})

describe.each(BACKENDS)('writes on %s', (backend) => {
describe('upsertIndexLine', () => {
  it('replaces only the matching line and appends new ones', async () => {
    const fx = makeFx(backend, { 'tasks/index': `${HEADER}- T-1 | one | open | 2026-10-01 | tasks/T-1-one.md\n- T-2 | two | open | 2026-10-01 | tasks/T-2-two.md\n` })
    await upsertIndexLine(fx.files, 'tasks', { id: 'T-1', title: 'one', status: 'done', updated: '2026-10-03', path: 'tasks/T-1-one.md' })
    await upsertIndexLine(fx.files, 'tasks', { id: 'T-3', title: 'three', status: 'open', updated: '2026-10-03', path: 'tasks/T-3-three.md' })
    expect(await fx.read('tasks/index')).toBe(
      `${HEADER}- T-1 | one | done | 2026-10-03 | tasks/T-1-one.md\n- T-2 | two | open | 2026-10-01 | tasks/T-2-two.md\n- T-3 | three | open | 2026-10-03 | tasks/T-3-three.md\n`,
    )
  })

  it('creates a missing index with the header', async () => {
    const fx = makeFx(backend, )
    await fx.remove('tasks/index')
    await upsertIndexLine(fx.files, 'tasks', { id: 'T-1', title: 'one', status: 'open', updated: '2026-10-03', path: 'tasks/T-1-one.md' })
    expect(await fx.read('tasks/index')).toMatch(/^# One line per entry[\s\S]*\n- T-1 \| one \| open/)
  })

  it('finds a line whatever its spacing and does not match an ID that only starts the same', async () => {
    const fx = makeFx(backend, { 'tasks/index': `${HEADER}- T-10 | ten | open | 2026-10-01 | tasks/T-10-ten.md\n-  T-1|one|open|2026-10-01|tasks/T-1-one.md\n` })
    await upsertIndexLine(fx.files, 'tasks', { id: 'T-1', title: 'one', status: 'done', updated: '2026-10-03', path: 'tasks/T-1-one.md' })
    expect(await fx.read('tasks/index')).toBe(
      `${HEADER}- T-10 | ten | open | 2026-10-01 | tasks/T-10-ten.md\n- T-1 | one | done | 2026-10-03 | tasks/T-1-one.md\n`,
    )
  })

  it('never writes a pipe or a line break inside a field', async () => {
    const fx = makeFx(backend, )
    await upsertIndexLine(fx.files, 'mistakes', { id: 'M-1', title: 'a | b\nc', status: 'active [x|y]', updated: '2026-10-03', path: 'mistakes/M-1-a.md' })
    expect(await fx.read('mistakes/index')).toBe(`${HEADER}- M-1 | a b c | active [x y] | 2026-10-03 | mistakes/M-1-a.md\n`)
  })

  it('keys artifact lines on the path, since one task has many', async () => {
    const fx = makeFx(backend, fixture())
    await upsertIndexLine(fx.files, 'artifacts', { id: TASK_ID, title: 'Log', status: 'log', updated: '2026-10-03', path: `artifacts/${TASK_ID}/run.log` })
    await upsertIndexLine(fx.files, 'artifacts', { id: TASK_ID, title: 'Retry report v2', status: 'report', updated: '2026-10-03', path: `artifacts/${TASK_ID}/retry-report.md` })
    expect(await fx.read('artifacts/index')).toBe(
      `${HEADER}- ${TASK_ID} | Retry report v2 | report | 2026-10-03 | artifacts/${TASK_ID}/retry-report.md\n- ${TASK_ID} | Log | log | 2026-10-03 | artifacts/${TASK_ID}/run.log\n`,
    )
  })
})

describe('tasks', () => {
  it('creates a task file and its index line', async () => {
    const fx = makeFx(backend, fixture())
    const id = await createTask(fx.files, { title: 'Rate-limit refunds', tags: ['api'], goal: 'Refunds are limited.', initials: 'sz', today: '2026-10-03' })
    expect(id).toBe('T-20261003-sz-1')
    const task = (await loadRegister(fx.files)).tasks.find((t) => t.id === id)!
    expect(task.path).toBe('tasks/T-20261003-sz-1-rate-limit-refunds.md')
    expect(task.error).toBeUndefined()
    expect(str(task.data.status)).toBe('open')
    expect(str(task.data.memory)).toBe('memory/T-20261003-sz-1.md')
    expect(task.body).toBe('## Goal\nRefunds are limited.\n\n## Children\n')
    expect(await fx.read('tasks/index')).toContain('- T-20261003-sz-1 | Rate-limit refunds | open | 2026-10-03 | tasks/T-20261003-sz-1-rate-limit-refunds.md')
  })

  it('numbers past IDs that exist only in the index', async () => {
    const fx = makeFx(backend, { 'tasks/index': `${HEADER}- T-20261003-sz-3 | gone | done | 2026-10-03 | tasks/gone.md\n` })
    expect(await createTask(fx.files, { title: 'x', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })).toBe('T-20261003-sz-4')
  })

  it('flattens a title with a pipe or line break', async () => {
    const fx = makeFx(backend, )
    const id = await createTask(fx.files, { title: 'a | b\nc', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })
    const reg = await loadRegister(fx.files)
    expect(str(reg.tasks[0].data.title)).toBe('a b c')
    expect(reg.indexes.tasks).toEqual([{ id, title: 'a b c', status: 'open', updated: '2026-10-03', path: reg.tasks[0].path }])
  })

  it('refuses initials or a date that would not make a valid ID', async () => {
    const fx = makeFx(backend, )
    const t = { title: 'x', tags: [], goal: '', initials: 'sz', today: '2026-10-03' }
    await expect(createTask(fx.files, { ...t, initials: '../x' })).rejects.toThrow(/initials/)
    await expect(createTask(fx.files, { ...t, initials: '' })).rejects.toThrow(/initials/)
    await expect(createTask(fx.files, { ...t, today: '03/10/2026' })).rejects.toThrow(/date/)
    expect((await loadRegister(fx.files)).tasks).toEqual([])
    expect(await createTask(fx.files, { ...t, initials: 'SZ' })).toBe('T-20261003-sz-1')
  })

  it('updates fields, body and the index line', async () => {
    const fx = makeFx(backend, fixture())
    await updateTask(fx.files, TASK_ID, { title: 'Flaky login', status: 'blocked', tags: ['e2e'], body: '## Goal\r\nNew goal.\r\n', today: '2026-10-03' })
    const task = (await loadRegister(fx.files)).tasks[0]
    expect(str(task.data.title)).toBe('Flaky login')
    expect(str(task.data.updated)).toBe('2026-10-03')
    expect(list(task.data.tags)).toEqual(['e2e'])
    expect(task.body).toBe('## Goal\nNew goal.\n')
    expect(str(task.data.claimed_by)).toBe('codex')
    expect(await fx.read('tasks/index')).toBe(`${HEADER}- ${TASK_ID} | Flaky login | blocked (codex) | 2026-10-03 | ${TASK_FILE}\n`)
  })

  it('writes the index status as <status> (<claimed_by>) for an agent/initials claim', async () => {
    const fx = makeFx(backend, fixtureV2())
    await updateTask(fx.files, TASK_ID, { title: 'Flaky login', status: 'blocked', tags: ['e2e'], body: 'b\n', today: '2026-10-03' })
    expect(str((await loadRegister(fx.files)).tasks[0].data.claimed_by)).toBe('codex/sz')
    expect(await fx.read('tasks/index')).toBe(`${HEADER}- ${TASK_ID} | Flaky login | blocked (codex/sz) | 2026-10-03 | ${TASK_FILE}\n`)
  })

  it('rejects a save when the file changed after it was read', async () => {
    const fx = makeFx(backend, fixture())
    const hash = hashOf(await fx.read(TASK_FILE))
    await fx.add(TASK_FILE, '\nAn agent wrote this.\n')
    const edit = { title: 't', status: 'open', tags: [], body: 'mine', expectedHash: hash, today: '2026-10-03' }
    await expect(updateTask(fx.files, TASK_ID, edit)).rejects.toThrow(StaleError)
    expect(await fx.read(TASK_FILE)).toContain('An agent wrote this.')
  })

  it('rejects unknown statuses and unknown tasks', async () => {
    const fx = makeFx(backend, fixture())
    const edit = { title: 't', status: 'nope', tags: [], body: '', today: '2026-10-03' }
    await expect(updateTask(fx.files, TASK_ID, edit)).rejects.toThrow(/unknown status/)
    await expect(updateTask(fx.files, 'T-missing', { ...edit, status: 'open' })).rejects.toThrow(NotFoundError)
  })

  it('adds a child under Children', async () => {
    const fx = makeFx(backend, fixture())
    expect(await addChild(fx.files, TASK_ID, 'tune timeouts', '2026-10-03')).toBe(`${TASK_ID}.2`)
    expect((await loadRegister(fx.files)).tasks[0].body).toMatch(new RegExp(`### ${TASK_ID}\\.1 — retry wrapper\\n### ${TASK_ID}\\.2 — tune timeouts\\n$`))
  })

  it('adds a child inside Children when another section follows, or when there is no Children yet', async () => {
    const files = fixture()
    files[TASK_FILE] = files[TASK_FILE].replace(/$/, '\n## Notes\nKeep me last.\n')
    const fx = makeFx(backend, files)
    await addChild(fx.files, TASK_ID, 'a | b', '2026-10-03')
    expect((await loadRegister(fx.files)).tasks[0].body).toMatch(
      new RegExp(`### ${TASK_ID}\\.1 — retry wrapper\\n### ${TASK_ID}\\.2 — a b\\n\\n## Notes\\nKeep me last\\.\\n$`),
    )
    const bare = makeFx(backend, { 'tasks/T-1-one.md': '---\nid: T-1\ntitle: one\nstatus: open\n---\n## Goal\nG.\n' }).files
    expect(await addChild(bare, 'T-1', 'first', '2026-10-03')).toBe('T-1.1')
    expect((await loadRegister(bare)).tasks[0].body).toBe('## Goal\nG.\n\n## Children\n### T-1.1 — first\n')
  })

  it('claims and releases', async () => {
    const fx = makeFx(backend, fixture())
    await releaseTask(fx.files, TASK_ID, '2026-10-03')
    let task = (await loadRegister(fx.files)).tasks[0]
    expect(str(task.data.claimed_by)).toBe('')
    expect(str(task.data.claimed_at)).toBe('')
    expect(task.raw).toContain('claimed_by:\nclaimed_at:\n')
    expect(await fx.read('tasks/index')).toContain('| in progress | 2026-10-03 |')
    await claimTask(fx.files, TASK_ID, 'salman', new Date('2026-10-03T10:00:00Z'), '2026-10-03')
    task = (await loadRegister(fx.files)).tasks[0]
    expect(str(task.data.claimed_by)).toBe('salman')
    expect(str(task.data.claimed_at)).toBe('2026-10-03T10:00:00Z')
    expect(await fx.read('tasks/index')).toContain('| in progress (salman) |')
  })

  it('claims as agent/initials, moves an open task to in progress and refuses an empty name', async () => {
    const fx = makeFx(backend, )
    const id = await createTask(fx.files, { title: 'x', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })
    await expect(claimTask(fx.files, id, '  ', new Date(), '2026-10-03')).rejects.toThrow(/claimed_by/)
    await claimTask(fx.files, id, 'codex/sz', new Date('2026-10-03T10:00:00.123Z'), '2026-10-03')
    const task = (await loadRegister(fx.files)).tasks[0]
    expect(str(task.data.claimed_by)).toBe('codex/sz')
    expect(str(task.data.status)).toBe('in progress')
    expect(await fx.read('tasks/index')).toBe(`${HEADER}- ${id} | x | in progress (codex/sz) | 2026-10-03 | ${task.path}\n`)
  })
})

describe('mistakes', () => {
  const RULE_BODY = '## What happened\nCache.\n\n## Rule for next time\nClear the cache | before\neach run. It goes stale overnight.\n'

  it('creates a mistake, indexes it by its rule and tags, and links it from its task', async () => {
    const fx = makeFx(backend, fixture())
    const id = await createMistake(fx.files, { taskId: TASK_ID, summary: 'Stale cache', tags: ['e2e', 'ci'], body: RULE_BODY, initials: 'sz', today: '2026-10-03' })
    expect(id).toBe('M-20261003-sz-1')
    const rel = 'mistakes/M-20261003-sz-1-stale-cache.md'
    const reg = await loadRegister(fx.files)
    const m = reg.mistakes.find((x) => x.id === id)!
    expect(m.path).toBe(rel)
    expect(m.error).toBeUndefined()
    expect(str(m.data.status)).toBe('active')
    expect(str(m.data.task)).toBe(TASK_ID)
    expect(m.title).toBe('Clear the cache before each run.')
    // The task's mistakes field holds paths (spec v0.2); the older ID entry is left as it was.
    expect(list(reg.tasks[0].data.mistakes)).toEqual([MISTAKE_ID, rel])
    expect(await fx.read('mistakes/index')).toContain(`- ${id} | Clear the cache before each run. | active [e2e, ci] | 2026-10-03 | ${rel}\n`)
    // The task keeps its claim in its own index line.
    expect(await fx.read('tasks/index')).toBe(`${HEADER}- ${TASK_ID} | Flaky e2e login test | in progress (codex) | 2026-10-03 | ${TASK_FILE}\n`)
  })

  it('uses the slug in the index line when the rule is empty, and the template when the body is', async () => {
    const fx = makeFx(backend, fixture())
    const id = await createMistake(fx.files, { taskId: TASK_ID, summary: 'Stale cache', tags: [], body: '', initials: 'sz', today: '2026-10-03' })
    const m = (await loadRegister(fx.files)).mistakes.find((x) => x.id === id)!
    expect(m.body).toContain('## Rule for next time\n')
    expect(m.title).toBe('stale cache')
    expect(await fx.read('mistakes/index')).toContain(`- ${id} | stale cache | active [] | 2026-10-03 | ${m.path}\n`)
  })

  it('refuses a mistake for a task that does not exist', async () => {
    const fx = makeFx(backend, fixture())
    const m = { taskId: 'T-missing', summary: 's', tags: [], body: '', initials: 'sz', today: '2026-10-03' }
    await expect(createMistake(fx.files, m)).rejects.toThrow(NotFoundError)
  })

  it('updates status and tags and rewrites the index line from the file', async () => {
    const fx = makeFx(backend, fixture())
    const body = (await fx.read(MISTAKE_FILE)).split('---\n')[2]
    await updateMistake(fx.files, MISTAKE_ID, { status: 'promoted', tags: ['auth', 'e2e'], supersededBy: '', promotedTo: 'AGENTS.md', body, today: '2026-10-03' })
    const m = (await loadRegister(fx.files)).mistakes[0]
    expect(str(m.data.status)).toBe('promoted')
    expect(str(m.data.promoted_to)).toBe('AGENTS.md')
    expect(str(m.data.date)).toBe('2026-09-28')
    // The old-shape line (a title, no tags) becomes the v0.2 shape; the date stays the mistake's date.
    expect(await fx.read('mistakes/index')).toBe(
      `${HEADER}- ${MISTAKE_ID} | Refresh the token before each login step. | promoted [auth, e2e] | 2026-09-28 | ${MISTAKE_FILE}\n`,
    )
  })

  it('falls back to the slug in the index line when an edit empties the rule', async () => {
    const fx = makeFx(backend, fixture())
    await updateMistake(fx.files, MISTAKE_ID, { status: 'superseded', tags: ['auth'], supersededBy: 'M-2', promotedTo: '', body: 'b\r\n', today: '2026-10-03' })
    const m = (await loadRegister(fx.files)).mistakes[0]
    expect(m.body).toBe('b\n')
    expect(str(m.data.superseded_by)).toBe('M-2')
    expect(await fx.read('mistakes/index')).toContain(`- ${MISTAKE_ID} | token expiry | superseded [auth] | 2026-09-28 |`)
  })

  it('rejects unknown statuses and stale edits', async () => {
    const fx = makeFx(backend, fixture())
    const edit = { status: 'nope', tags: [], supersededBy: '', promotedTo: '', body: '', today: '2026-10-03' }
    await expect(updateMistake(fx.files, MISTAKE_ID, edit)).rejects.toThrow(/unknown status/)
    await expect(updateMistake(fx.files, MISTAKE_ID, { ...edit, status: 'active', expectedHash: 'x' })).rejects.toThrow(StaleError)
    await expect(updateMistake(fx.files, 'M-missing', { ...edit, status: 'active' })).rejects.toThrow(NotFoundError)
  })
})

describe('memory', () => {
  it('creates a memory file for a task that has none', async () => {
    const fx = makeFx(backend, fixture())
    const id = await createTask(fx.files, { title: 'New', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })
    await saveMemory(fx.files, id, { agent: 'salman', commit: 'abc1234', body: '## Done\nStarted.\n', today: '2026-10-03' })
    const mem = (await loadRegister(fx.files)).memory.find((m) => m.id === id)!
    expect(mem.path).toBe(`memory/${id}.md`)
    expect(parseDoc(mem.raw).data).toEqual({ task: id, agent: 'salman', updated: '2026-10-03', commit: 'abc1234' })
    expect(await fx.read('memory/index')).toContain(`- ${id} | New | salman | 2026-10-03 | memory/${id}.md`)
  })

  it('updates an existing memory file and checks for stale edits', async () => {
    const fx = makeFx(backend, fixture())
    const rel = `memory/${TASK_ID}.md`
    const hash = hashOf(await fx.read(rel))
    await saveMemory(fx.files, TASK_ID, { agent: 'salman', commit: '', body: '## Done\nMore.\n', expectedHash: hash, today: '2026-10-03' })
    expect((await loadRegister(fx.files)).memory[0].body).toBe('## Done\nMore.\n')
    await expect(saveMemory(fx.files, TASK_ID, { agent: 'x', commit: '', body: 'y', expectedHash: hash, today: '2026-10-03' })).rejects.toThrow(StaleError)
  })

  it('refuses memory for a task that does not exist', async () => {
    const fx = makeFx(backend, fixture())
    await expect(saveMemory(fx.files, '../tasks/x', { agent: 'a', commit: '', body: '', today: '2026-10-03' })).rejects.toThrow(NotFoundError)
  })

  it('keeps the phase unless the edit names one', async () => {
    const fx = makeFx(backend, fixtureV2())
    const edit = { agent: 'claude-code', commit: '1234567', body: 'b\n', today: '2026-10-03' }
    await saveMemory(fx.files, TASK_ID, edit)
    let mem = (await loadRegister(fx.files)).memory[0]
    expect(mem.phase).toBe('build')
    expect(str(mem.data.commit)).toBe('1234567')
    await saveMemory(fx.files, TASK_ID, { ...edit, phase: 'review' })
    expect((await loadRegister(fx.files)).memory[0].phase).toBe('review')
    await saveMemory(fx.files, TASK_ID, { ...edit, phase: '' })
    mem = (await loadRegister(fx.files)).memory[0]
    expect(mem.phase).toBeUndefined()
    expect(mem.raw).toContain('phase:\n')
  })

  it('writes the phase into a new memory file when given', async () => {
    const fx = makeFx(backend, )
    const id = await createTask(fx.files, { title: 'New', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })
    await saveMemory(fx.files, id, { agent: 'codex', commit: '', body: '', phase: 'research', today: '2026-10-03' })
    const mem = (await loadRegister(fx.files)).memory[0]
    expect(mem.phase).toBe('research')
    expect(mem.body).toBe('## Done\n\n## Decisions\n\n## Learned\n\n## Files touched\n\n## Next step\n')
  })
})

const events = async (files: RegisterFiles, id: string) => (await readHistory(files, id)).map((e) => [e.actor, e.type, e.data])
const task = async (files: RegisterFiles, id: string) => (await loadRegister(files)).tasks.find((t) => t.id === id)!
const TODAY = '2026-10-06'

describe('subtasks', () => {
  it('gives a new child its own file and index line, and its heading in the parent', async () => {
    const fx = makeFx(backend, fixtureV2())
    const id = await addChild(fx.files, TASK_ID, 'Tune | timeouts', TODAY, 'salman/sz')
    expect(id).toBe(`${TASK_ID}.2`)
    const rel = `tasks/${id}-tune-timeouts.md`
    const child = await task(fx.files, id)
    expect(child.path).toBe(rel)
    expect(child.error).toBeUndefined()
    expect(parseDoc(child.raw).data).toEqual({
      id, title: 'Tune timeouts', parent: TASK_ID, status: 'open', claimed_by: null, claimed_at: null, tags: ['e2e', 'auth'],
      updated: TODAY, memory: `memory/${TASK_ID}.md`, artifacts: [], mistakes: [],
    })
    expect(child.body).toBe('## Goal\n')
    expect(await fx.read('tasks/index')).toBe(
      `${HEADER}- ${TASK_ID} | Flaky e2e login test | in progress (codex/sz) | ${TODAY} | ${TASK_FILE}\n- ${id} | Tune timeouts | open | ${TODAY} | ${rel}\n`,
    )
    const reg = await loadRegister(fx.files)
    expect(reg.tasks[0].body).toMatch(new RegExp(`### ${TASK_ID}\\.1 — retry wrapper\\n### ${TASK_ID}\\.2 — Tune timeouts\\n$`))
    expect(childrenOf(reg, reg.tasks[0]).map((c) => [c.id, Boolean(c.task)])).toEqual([[`${TASK_ID}.1`, false], [id, true]])
  })

  it('numbers a child past file children and index lines the Children section does not list', async () => {
    const files = fixtureV3()
    files[TASK_FILE] = files[TASK_FILE].replace(/### .*\n/g, '')
    files['tasks/index'] += `- ${TASK_ID}.4 | gone | dropped | 2026-10-01 | tasks/gone.md\n`
    const fx = makeFx(backend, files)
    expect(await addChild(fx.files, TASK_ID, 'next', TODAY)).toBe(`${TASK_ID}.5`)
  })

  it('refuses to give a subtask a subtask of its own', async () => {
    const fx = makeFx(backend, fixtureV3())
    await expect(addChild(fx.files, CHILD_ID, 'deeper', TODAY)).rejects.toThrow(`${CHILD_ID} is a subtask and cannot have subtasks. Add the work to ${TASK_ID}.`)
    expect((await loadRegister(fx.files)).tasks).toHaveLength(2)
  })

  it('records the new child in both histories', async () => {
    const fx = makeFx(backend, fixtureV3())
    const id = await addChild(fx.files, TASK_ID, 'third', TODAY, 'salman/sz')
    expect(await events(fx.files, TASK_ID)).toEqual([['salman/sz', 'child', { child: id }]])
    expect(await events(fx.files, id)).toEqual([['salman/sz', 'created', { title: 'third', parent: TASK_ID }]])
  })

  it('refuses to mark a parent done while a file child is unfinished, and says which', async () => {
    const fx = makeFx(backend, fixtureV3())
    const second = await addChild(fx.files, TASK_ID, 'second', TODAY)
    await claimTask(fx.files, second, 'cursor/ak', new Date(), TODAY)
    const parent = await task(fx.files, TASK_ID)
    const done = { title: parent.title, status: 'done', tags: ['e2e'], body: parent.body, today: TODAY }
    await expect(updateTask(fx.files, TASK_ID, done)).rejects.toThrow(UnfinishedChildrenError)
    await expect(updateTask(fx.files, TASK_ID, done)).rejects.toThrow(
      `${TASK_ID} cannot be done while a subtask is unfinished: ${CHILD_ID} is open, ${second} is in progress`,
    )
    expect(str((await task(fx.files, TASK_ID)).data.status)).toBe('in progress')
    for (const status of ['in review', 'blocked']) {
      await updateTask(fx.files, second, { title: 'second', status, tags: [], body: '', today: TODAY })
      await expect(updateTask(fx.files, TASK_ID, done)).rejects.toThrow(UnfinishedChildrenError)
    }
    await updateTask(fx.files, second, { title: 'second', status: 'done', tags: [], body: '', today: TODAY })
    await updateTask(fx.files, CHILD_ID, { title: 'retry wrapper', status: 'dropped', tags: [], body: '', today: TODAY })
    await updateTask(fx.files, TASK_ID, done)
    expect(str((await task(fx.files, TASK_ID)).data.status)).toBe('done')
  })

  it('lets a parent with only inline children be done', async () => {
    const fx = makeFx(backend, fixtureV2())
    const parent = await task(fx.files, TASK_ID)
    await updateTask(fx.files, TASK_ID, { title: parent.title, status: 'done', tags: [], body: parent.body, today: TODAY })
    expect(str((await task(fx.files, TASK_ID)).data.status)).toBe('done')
  })

  it('refuses a claim on a child that is blocked through its parent, and allows it once the parent is unblocked', async () => {
    const fx = makeFx(backend, fixtureV3())
    const parent = await task(fx.files, TASK_ID)
    const edit = { title: parent.title, tags: ['e2e'], body: parent.body, today: TODAY }
    await updateTask(fx.files, TASK_ID, { ...edit, status: 'blocked' })
    const claim = () => claimTask(fx.files, CHILD_ID, 'cursor/ak', new Date('2026-10-06T10:00:00Z'), TODAY)
    await expect(claim()).rejects.toThrow(BlockedByParentError)
    await expect(claim()).rejects.toThrow(`${CHILD_ID} cannot be claimed: its parent ${TASK_ID} is blocked`)
    expect(str((await task(fx.files, CHILD_ID)).data.claimed_by)).toBe('')
    expect(str((await task(fx.files, CHILD_ID)).data.status)).toBe('open')
    await updateTask(fx.files, TASK_ID, { ...edit, status: 'in progress' })
    await claim()
    expect(str((await task(fx.files, CHILD_ID)).data.claimed_by)).toBe('cursor/ak')
  })

  it('writes a subtask\'s first memory to its own file and points the subtask at it', async () => {
    const fx = makeFx(backend, fixtureV3())
    expect(str((await task(fx.files, CHILD_ID)).data.memory)).toBe(`memory/${TASK_ID}.md`)
    await saveMemory(fx.files, CHILD_ID, { agent: 'cursor', commit: '', body: '## Done\nWrapped.\n', today: TODAY, actor: 'cursor/ak' })
    expect((await loadRegister(fx.files)).memory.map((m) => m.path)).toEqual([`memory/${CHILD_ID}.md`, `memory/${TASK_ID}.md`])
    expect(str((await task(fx.files, CHILD_ID)).data.memory)).toBe(`memory/${CHILD_ID}.md`)
    expect(await fx.read('memory/index')).toContain(`- ${CHILD_ID} | retry wrapper | cursor | ${TODAY} | memory/${CHILD_ID}.md`)
    expect(await events(fx.files, CHILD_ID)).toEqual([
      ['cursor/ak', 'changed', { field: 'memory', from: `memory/${TASK_ID}.md`, to: `memory/${CHILD_ID}.md` }],
      ['cursor/ak', 'memory', { path: `memory/${CHILD_ID}.md` }],
    ])
  })
})

describe('status, priority and sprint on a task', () => {
  it('accepts in review as a status', async () => {
    const fx = makeFx(backend, fixtureV2())
    await updateTask(fx.files, TASK_ID, { title: 'Flaky e2e login test', status: 'in review', tags: ['e2e'], body: 'b\n', today: TODAY })
    expect(str((await task(fx.files, TASK_ID)).data.status)).toBe('in review')
    expect(await fx.read('tasks/index')).toContain('| in review (codex/sz) |')
  })

  it('sets and clears a priority', async () => {
    const fx = makeFx(backend, fixtureV2())
    await setTaskPriority(fx.files, TASK_ID, 'low', TODAY, 'salman/sz')
    expect(priorityOf(await task(fx.files, TASK_ID))).toBe('low')
    expect(str((await task(fx.files, TASK_ID)).data.updated)).toBe(TODAY)
    await setTaskPriority(fx.files, TASK_ID, '', TODAY, 'salman/sz')
    expect((await task(fx.files, TASK_ID)).raw).toContain('priority:\n')
    expect(priorityOf(await task(fx.files, TASK_ID))).toBe('normal')
    await expect(setTaskPriority(fx.files, TASK_ID, 'urgent', TODAY)).rejects.toThrow(/unknown priority: urgent/)
    await expect(setTaskPriority(fx.files, 'T-missing', 'low', TODAY)).rejects.toThrow(NotFoundError)
    expect(await events(fx.files, TASK_ID)).toEqual([
      ['salman/sz', 'changed', { field: 'priority', from: '', to: 'low' }],
      ['salman/sz', 'changed', { field: 'priority', from: 'low', to: '' }],
    ])
  })

  it('moves a task into a sprint and back to the backlog', async () => {
    const fx = makeFx(backend, fixtureV3())
    await setTaskSprint(fx.files, CHILD_ID, SPRINT_ID, TODAY, 'salman/sz')
    expect(sprintOf(await task(fx.files, CHILD_ID))).toBe(SPRINT_ID)
    await setTaskSprint(fx.files, CHILD_ID, '', TODAY, 'salman/sz')
    expect(sprintOf(await task(fx.files, CHILD_ID))).toBe('')
    await expect(setTaskSprint(fx.files, CHILD_ID, 'S-nope', TODAY)).rejects.toThrow(NotFoundError)
    expect(await events(fx.files, CHILD_ID)).toEqual([
      ['salman/sz', 'sprint', { from: '', to: SPRINT_ID }],
      ['salman/sz', 'sprint', { from: SPRINT_ID, to: '' }],
    ])
  })

  it('does not add an empty priority or sprint field to a task that has none', async () => {
    const fx = makeFx(backend, fixtureV2())
    const before = await fx.read(TASK_FILE)
    await setTaskPriority(fx.files, TASK_ID, '', '2026-10-01')
    await setTaskSprint(fx.files, TASK_ID, '', '2026-10-01')
    expect(await fx.read(TASK_FILE)).toBe(before)
  })

  it('takes a priority and a sprint when creating or editing, and leaves them alone when not given', async () => {
    const fx = makeFx(backend, fixtureV3())
    const id = await createTask(fx.files, { title: 'New', tags: [], goal: '', initials: 'sz', today: TODAY, priority: 'high', sprint: SPRINT_ID })
    expect([priorityOf(await task(fx.files, id)), sprintOf(await task(fx.files, id))]).toEqual(['high', SPRINT_ID])
    const edit = { title: 'New', status: 'open', tags: [], body: '', today: TODAY }
    await updateTask(fx.files, id, edit)
    expect([priorityOf(await task(fx.files, id)), sprintOf(await task(fx.files, id))]).toEqual(['high', SPRINT_ID])
    await updateTask(fx.files, id, { ...edit, priority: 'low', sprint: '' })
    expect([priorityOf(await task(fx.files, id)), sprintOf(await task(fx.files, id))]).toEqual(['low', ''])
    await expect(updateTask(fx.files, id, { ...edit, priority: 'nope' })).rejects.toThrow(/unknown priority/)
    await expect(updateTask(fx.files, id, { ...edit, sprint: 'S-nope' })).rejects.toThrow(NotFoundError)
    await expect(createTask(fx.files, { title: 'x', tags: [], goal: '', initials: 'sz', today: TODAY, sprint: 'S-nope' })).rejects.toThrow(NotFoundError)
    const plain = await createTask(fx.files, { title: 'Plain', tags: [], goal: '', initials: 'sz', today: TODAY })
    expect(Object.keys(parseDoc((await task(fx.files, plain)).raw).data)).not.toContain('priority')
    expect(Object.keys(parseDoc((await task(fx.files, plain)).raw).data)).not.toContain('sprint')
  })
})

describe('sprints', () => {
  const sprint = async (files: RegisterFiles, id: string) => (await loadRegister(files)).sprints.find((s) => s.id === id)!
  const NEW = { name: 'Board | foundations', start: '2026-10-06', end: '2026-10-19', goal: 'A board on files.', today: '2026-10-05' }

  it('creates a sprint file and its index line, and the folder when the register has none', async () => {
    const fx = makeFx(backend, fixtureV2())
    expect(await fx.has('sprints')).toBe(false)
    const id = await createSprint(fx.files, NEW)
    expect(id).toBe('S-20261006-1')
    const rel = 'sprints/S-20261006-1-board-foundations.md'
    expect(await fx.read(rel)).toBe(
      '---\nid: S-20261006-1\nname: Board foundations\nstart: 2026-10-06\nend: 2026-10-19\nstatus: planned\n---\n## Goal\nA board on files.\n',
    )
    expect((await sprint(fx.files, id)).error).toBeUndefined()
    expect(await fx.read('sprints/index')).toMatch(/^# One line per entry[\s\S]*\n- S-20261006-1 \| Board foundations \| planned \| 2026-10-05 \| sprints\/S-20261006-1-board-foundations\.md\n$/)
  })

  it('numbers sprints by the day they start', async () => {
    const fx = makeFx(backend, fixtureV3())
    expect(await createSprint(fx.files, NEW)).toBe('S-20261006-2')
    expect(await createSprint(fx.files, { ...NEW, start: '2026-10-20', end: '2026-10-20' })).toBe('S-20261020-1')
  })

  it('refuses a sprint with no name, a date that is not a date, or an end before its start', async () => {
    const fx = makeFx(backend, )
    await expect(createSprint(fx.files, { ...NEW, name: ' ' })).rejects.toThrow(/name/)
    await expect(createSprint(fx.files, { ...NEW, start: '06/10/2026' })).rejects.toThrow(/YYYY-MM-DD/)
    await expect(createSprint(fx.files, { ...NEW, end: '2026-13-45' })).rejects.toThrow(/YYYY-MM-DD/)
    await expect(createSprint(fx.files, { ...NEW, start: '2026-02-30', end: '2026-03-10' })).rejects.toThrow(/YYYY-MM-DD/)
    await expect(createSprint(fx.files, { ...NEW, start: '2026-04-31' })).rejects.toThrow(/YYYY-MM-DD/)
    await expect(createSprint(fx.files, { ...NEW, start: '2027-02-29', end: '2027-03-10' })).rejects.toThrow(/YYYY-MM-DD/)
    await expect(createSprint(fx.files, { ...NEW, end: '2026-10-05' })).rejects.toThrow(/end before/)
    expect((await loadRegister(fx.files)).sprints).toEqual([])
    expect(await createSprint(fx.files, { ...NEW, start: '2028-02-29', end: '2028-03-10' })).toBe('S-20280229-1')
  })

  it('updates a sprint and its index line, keeping the comment after the status', async () => {
    const fx = makeFx(backend, fixtureV3())
    const edit = { name: 'Foundations', start: '2026-10-07', end: '2026-10-20', status: 'closed', body: '## Goal\r\nDone.\r\n', today: TODAY }
    await updateSprint(fx.files, SPRINT_ID, edit)
    const s = await sprint(fx.files, SPRINT_ID)
    expect(s.path).toBe(SPRINT_FILE)
    expect([s.title, str(s.data.start), str(s.data.end), str(s.data.status), s.body]).toEqual(
      ['Foundations', '2026-10-07', '2026-10-20', 'closed', '## Goal\nDone.\n'],
    )
    expect(s.raw).toContain('# planned | active | closed')
    expect(await fx.read('sprints/index')).toBe(`${HEADER}- ${SPRINT_ID} | Foundations | closed | ${TODAY} | ${SPRINT_FILE}\n`)
    await expect(updateSprint(fx.files, SPRINT_ID, { ...edit, status: 'nope' })).rejects.toThrow(/unknown status/)
    await expect(updateSprint(fx.files, SPRINT_ID, { ...edit, end: '2026-10-01' })).rejects.toThrow(/end before/)
    await expect(updateSprint(fx.files, SPRINT_ID, { ...edit, expectedHash: 'x' })).rejects.toThrow(StaleError)
    await expect(updateSprint(fx.files, 'S-missing', edit)).rejects.toThrow(NotFoundError)
  })

  it('allows only one active sprint', async () => {
    const fx = makeFx(backend, fixtureV3())
    const id = await createSprint(fx.files, { ...NEW, start: '2026-10-20', end: '2026-11-02' })
    const edit = { name: 'Next', start: '2026-10-20', end: '2026-11-02', status: 'active', body: '## Goal\n', today: TODAY }
    await expect(updateSprint(fx.files, id, edit)).rejects.toThrow(ActiveSprintError)
    await expect(updateSprint(fx.files, id, edit)).rejects.toThrow(`${SPRINT_ID} is already active. Close it before starting ${id}.`)
    const active = await sprint(fx.files, SPRINT_ID)
    // Saving the active sprint again is not a second active sprint.
    await updateSprint(fx.files, SPRINT_ID, { name: 'Board foundations', start: '2026-10-06', end: '2026-10-19', status: 'active', body: active.body, today: TODAY })
    await updateSprint(fx.files, SPRINT_ID, { name: 'Board foundations', start: '2026-10-06', end: '2026-10-19', status: 'closed', body: active.body, today: TODAY })
    await updateSprint(fx.files, id, edit)
    expect((await loadRegister(fx.files)).sprints.map((s) => str(s.data.status))).toEqual(['closed', 'active'])
  })
})

describe('history written by the library', () => {
  it('records a task from creation to release', async () => {
    const fx = makeFx(backend, )
    const id = await createTask(fx.files, { title: 'New', tags: ['api'], goal: 'g', initials: 'sz', today: TODAY, actor: 'salman/sz' })
    await claimTask(fx.files, id, 'codex/sz', new Date('2026-10-06T10:00:00Z'), TODAY)
    await updateTask(fx.files, id, { title: 'Newer', status: 'in review', tags: ['api'], body: '## Goal\nh\n', today: TODAY, actor: 'codex/sz' })
    await releaseTask(fx.files, id, TODAY, 'salman/sz')
    expect(await events(fx.files, id)).toEqual([
      ['salman/sz', 'created', { title: 'New' }],
      ['codex/sz', 'claimed', { by: 'codex/sz' }],
      ['codex/sz', 'changed', { field: 'status', from: 'open', to: 'in progress' }],
      ['codex/sz', 'changed', { field: 'title', from: 'New', to: 'Newer' }],
      ['codex/sz', 'changed', { field: 'status', from: 'in progress', to: 'in review' }],
      ['codex/sz', 'changed', { body: true }],
      ['salman/sz', 'released', { by: 'codex/sz' }],
    ])
    expect((await readHistory(fx.files, id)).map((e) => e.id)).toEqual(['1', '2', '3', '4', '5', '6', '7'])
  })

  it('records a claim made for someone else under the one who made it', async () => {
    const fx = makeFx(backend, fixtureV3())
    await claimTask(fx.files, CHILD_ID, 'cursor/ak', new Date('2026-10-06T10:00:00Z'), TODAY, 'salman/sz')
    expect((await events(fx.files, CHILD_ID))[0]).toEqual(['salman/sz', 'claimed', { by: 'cursor/ak' }])
  })

  it('records memory writes and mistakes against the task', async () => {
    const fx = makeFx(backend, fixtureV2())
    await saveMemory(fx.files, TASK_ID, { agent: 'codex', commit: '', body: '## Done\nMore.\n', today: TODAY, actor: 'codex/sz' })
    const body = '## What happened\nx\n\n## Rule for next time\nClear the cache first.\n'
    const m = await createMistake(fx.files, { taskId: TASK_ID, summary: 'Stale cache', tags: ['e2e'], body, initials: 'sz', today: TODAY, actor: 'codex/sz' })
    await updateMistake(fx.files, m, { status: 'promoted', tags: ['e2e'], supersededBy: '', promotedTo: 'AGENTS.md', body, today: TODAY, actor: 'salman/sz' })
    expect(await events(fx.files, TASK_ID)).toEqual([
      ['codex/sz', 'memory', { path: `memory/${TASK_ID}.md` }],
      ['codex/sz', 'mistake', { mistake: m, status: 'active' }],
      ['salman/sz', 'mistake', { mistake: m, status: 'promoted', edited: true }],
    ])
  })

  it('records unknown when no actor is given, and nothing when a save changes nothing', async () => {
    const fx = makeFx(backend, fixtureV2())
    const t = await task(fx.files, TASK_ID)
    await updateTask(fx.files, TASK_ID, { title: t.title, status: 'in progress', tags: ['e2e', 'auth'], body: t.body, today: TODAY })
    expect(await fx.has('history')).toBe(false)
    await updateTask(fx.files, TASK_ID, { title: t.title, status: 'blocked', tags: ['e2e', 'auth'], body: t.body, today: TODAY })
    expect(await events(fx.files, TASK_ID)).toEqual([['unknown', 'changed', { field: 'status', from: 'in progress', to: 'blocked' }]])
  })

  it('records nothing for a write that is refused', async () => {
    const fx = makeFx(backend, fixtureV3())
    const t = await task(fx.files, TASK_ID)
    await expect(updateTask(fx.files, TASK_ID, { title: 'x', status: 'done', tags: [], body: t.body, today: TODAY })).rejects.toThrow()
    await expect(updateTask(fx.files, TASK_ID, { title: 'x', status: 'open', tags: [], body: 'b', expectedHash: 'x', today: TODAY })).rejects.toThrow()
    expect(await fx.has('history')).toBe(false)
  })
})

describe('taking over an expired claim', () => {
  const soon = () => new Date(Date.now() + 5 * 3600_000)
  const NOTE = `- ${TODAY} salman/sz started. Took over from codex/sz, whose claim of 2026-10-01 had expired.`

  it('writes the takeover note under Done in the existing memory file, without touching its other text', async () => {
    const fx = makeFx(backend, fixtureV2())
    await claimTask(fx.files, TASK_ID, 'salman/sz', soon(), TODAY)
    const mem = await fx.read(`memory/${TASK_ID}.md`)
    expect(mem).toContain(`## Done\nAdded a retry wrapper.\n${NOTE}\n\n## Decisions`)
    expect(parseDoc(mem).data.updated).toBe(TODAY)
    expect(parseDoc(mem).data.agent).toBe('claude-code')
    expect((await fx.read('memory/index')).split('\n').filter((l) => l.startsWith('- '))).toHaveLength(1)
  })

  it('creates the memory file when there is none, and indexes it', async () => {
    const files = fixtureV2()
    delete files[`memory/${TASK_ID}.md`]
    files['memory/index'] = HEADER
    const fx = makeFx(backend, files)
    await claimTask(fx.files, TASK_ID, 'salman/sz', soon(), TODAY)
    const raw = await fx.read(`memory/${TASK_ID}.md`)
    expect(raw).toContain(`## Done\n${NOTE}\n\n## Decisions`)
    expect(parseDoc(raw).data.task).toBe(TASK_ID)
    expect(await fx.read('memory/index')).toContain(`- ${TASK_ID} |`)
    expect((await loadRegister(fx.files)).memory[0].error).toBeUndefined()
  })

  it('writes no note for a first claim, a refreshed claim or a live claim', async () => {
    const fx = makeFx(backend, fixtureV2())
    const before = await fx.read(`memory/${TASK_ID}.md`)
    await claimTask(fx.files, TASK_ID, 'codex/sz', soon(), TODAY)
    expect(await fx.read(`memory/${TASK_ID}.md`)).toBe(before)
    await claimTask(fx.files, TASK_ID, 'salman/sz', new Date(), TODAY)
    expect(await fx.read(`memory/${TASK_ID}.md`)).toBe(before)
    await releaseTask(fx.files, TASK_ID, TODAY)
    await claimTask(fx.files, TASK_ID, 'salman/sz', soon(), TODAY)
    expect(await fx.read(`memory/${TASK_ID}.md`)).toBe(before)
  })

  it('records the memory change once in history', async () => {
    const fx = makeFx(backend, fixtureV2())
    await claimTask(fx.files, TASK_ID, 'salman/sz', soon(), TODAY)
    expect((await events(fx.files, TASK_ID)).filter(([, type]) => type === 'memory')).toHaveLength(1)
  })
})

describe('moveTask', () => {
  it('changes the status and date only, keeping every other byte of the file', async () => {
    const fx = makeFx(backend, fixtureV3())
    const before = await fx.read(TASK_FILE)
    await expect(moveTask(fx.files, TASK_ID, 'done', TODAY)).rejects.toThrow(UnfinishedChildrenError)
    await expect(moveTask(fx.files, TASK_ID, 'flying', TODAY)).rejects.toThrow(/unknown status/)
    await expect(moveTask(fx.files, 'T-nope', 'done', TODAY)).rejects.toThrow(NotFoundError)
    expect(await fx.read(TASK_FILE)).toBe(before)
    await moveTask(fx.files, TASK_ID, 'in review', TODAY, 'salman/sz')
    expect(await fx.read(TASK_FILE)).toBe(before.replace('status: in progress', 'status: in review').replace('updated: 2026-10-01', `updated: ${TODAY}`))
    expect(await events(fx.files, TASK_ID)).toEqual([['salman/sz', 'changed', { field: 'status', from: 'in progress', to: 'in review' }]])
  })
})
})

describe('confinement', () => {
  it('does not write through a linked folder that leaves the register', async () => {
    const { root, files } = makeProject(fixture())
    const outside = tempDir()
    fs.rmSync(path.join(root, 'memory'), { recursive: true })
    fs.symlinkSync(outside, path.join(root, 'memory'))
    await expect(saveMemory(files, TASK_ID, { agent: 'a', commit: '', body: 'x', today: '2026-10-03' })).rejects.toThrow(/outside the register/)
    expect(fs.readdirSync(outside)).toEqual([])
  })
})


describe.each(BACKENDS)('concurrent and racing writes on %s', (backend) => {
  // Files that change the task just before the first write that names it, as an agent saving in the gap between
  // the app reading a file and writing it.
  const racing = (fx: ReturnType<typeof makeFx>, rel: string) => {
    let done = false
    const inner = fx.files
    return new Proxy(inner, {
      get(target, prop) {
        if (prop !== 'write') return Reflect.get(target, prop).bind?.(target) ?? Reflect.get(target, prop)
        return async (path: string, content: string | Uint8Array, opts?: { ifHash?: string }) => {
          if (path === rel && !done) {
            done = true
            await target.append(rel, '\nAn agent wrote this.\n')
          }
          return target.write(path, content, opts)
        }
      },
    })
  }

  // In SQL a unit of work is a transaction: no other writer can get in between its read and its write, so the gap
  // this test makes does not exist (and an append made from inside the unit would be rolled back with it). The
  // guard against a stale page is the same hash check, tested by the other cases; the SQL locking is in sql-files.test.ts.
  const serialised = backend === 'sqlite' || backend === 'postgres'
  it.skipIf(serialised)('refuses a save when the file changes between reading it and writing it, if the save carries the hash it was opened with', async () => {
    const fx = makeFx(backend, fixture())
    const hash = hashOf(await fx.read(TASK_FILE))
    const files = racing(fx, TASK_FILE)
    const edit = { title: 't', status: 'open', tags: [], body: 'mine', expectedHash: hash, today: '2026-10-03' }
    await expect(updateTask(files, TASK_ID, edit)).rejects.toThrow(StaleError)
    expect(await fx.read(TASK_FILE)).toContain('An agent wrote this.')
    expect(await fx.read(TASK_FILE)).not.toContain('mine')
    expect(await fx.has('history')).toBe(false)
  })

  it('writes over an agent\'s change in the same gap when the save carries no hash, as it always has', async () => {
    const fx = makeFx(backend, fixture())
    const files = racing(fx, TASK_FILE)
    await moveTask(files, TASK_ID, 'in review', '2026-10-03')
    expect(await fx.read(TASK_FILE)).toContain('status: in review')
    expect(await fx.read(TASK_FILE)).not.toContain('An agent wrote this.')
  })

  it('gives tasks created at the same moment different IDs, and keeps every index line', async () => {
    const { files } = makeFx(backend, fixtureV2())
    const make = (n: number) => createTask(files, { title: `Task ${n}`, tags: [], goal: 'g', initials: 'sz', today: '2026-10-03' })
    const ids = await Promise.all([1, 2, 3, 4, 5].map(make))
    expect(new Set(ids).size).toBe(5)
    const reg = await loadRegister(files)
    expect(reg.tasks.map((t) => t.id).sort()).toEqual([TASK_ID, ...ids].sort())
    expect(reg.indexes.tasks.map((l) => l.id).sort()).toEqual([TASK_ID, ...ids].sort())
  })

  it('keeps a reader from seeing a write half done', async () => {
    const { files } = makeFx(backend, fixtureV2())
    const writes = Promise.all([
      createTask(files, { title: 'A', tags: [], goal: 'g', initials: 'sz', today: '2026-10-03' }),
      createTask(files, { title: 'B', tags: [], goal: 'g', initials: 'sz', today: '2026-10-03' }),
    ])
    const warnings = await files.exclusive(async () => (await checkHealth(await loadRegister(files), { now: new Date() })).map((w) => w.kind))
    await writes
    expect(warnings).toEqual([])
  })
})

describe('the contents page', () => {
  it('has the same text as the template the installer and the spec use', () => {
    expect(CONTENTS_HEADER).toBe(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'templates', 'contents.md'), 'utf8'))
    expect(CONTENTS_HEADER.endsWith('\n## Topics\n')).toBe(true)
  })

  it('is the fixed part, then one line per topic', () => {
    expect(contentsText(undefined, ['auth', 'deploy'])).toBe(CONTENTS_HEADER + '- auth\n- deploy\n')
    expect(contentsText(undefined, [])).toBe(CONTENTS_HEADER)
  })

  it('keeps every line above "## Topics" of a page that is there, and replaces the topics', () => {
    expect(contentsText('# Our register\n\nNotes by hand.\n\n## Topics\n- old\n- older\n', ['auth'])).toBe('# Our register\n\nNotes by hand.\n\n## Topics\n- auth\n')
    expect(contentsText('# Mine\r\n\r\n## Topics\r\n- old\r\n', ['auth'])).toBe('# Mine\n\n## Topics\n- auth\n')
  })

  it('adds the heading to a page that has none, and gives an empty page the fixed part', () => {
    expect(contentsText('# No topics heading\n', ['auth'])).toBe('# No topics heading\n\n## Topics\n- auth\n')
    expect(contentsText('', ['auth'])).toBe(CONTENTS_HEADER + '- auth\n')
  })

  it('never lets a topic break the page: line breaks and pipes are removed', () => {
    expect(contentsText(undefined, ['a\nb'])).toBe(CONTENTS_HEADER + '- a b\n')
  })
})

describe('the contents page keeps what a person wrote', () => {
  it('keeps text after the topic list as well as before it, and gives the same page when run again', () => {
    const page = '# Ours\nhand\n\n## Topics\n- old\n\n## Notes\nkeep me\n- a list item of mine\n'
    const out = contentsText(page, ['auth', 'deploy'])
    expect(out).toBe('# Ours\nhand\n\n## Topics\n- auth\n- deploy\n\n## Notes\nkeep me\n- a list item of mine\n')
    expect(contentsText(out, ['auth', 'deploy'])).toBe(out)
    expect(contentsText(out, [])).toBe('# Ours\nhand\n\n## Topics\n\n## Notes\nkeep me\n- a list item of mine\n')
  })

  it('reads only the topic list as topics, not a list further down', () => {
    expect(topicsIn('## Topics\n- auth\n- deploy\n\n## Notes\n- not a topic\n')).toEqual(['auth', 'deploy'])
    expect(topicsIn('# No heading\n- x\n')).toEqual([])
  })
})
