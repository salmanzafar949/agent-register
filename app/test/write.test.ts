import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDoc, str, list } from '../src/core/parse'
import { readHistory } from '../src/core/history'
import { childrenOf, loadRegister, priorityOf, sprintOf } from '../src/core/register'
import {
  ActiveSprintError, BlockedByParentError, NotFoundError, StaleError, UnfinishedChildrenError, addChild, claimTask,
  createMistake, createSprint, createTask, hashOf, releaseTask, saveMemory, setBody, setFrontMatter, setTaskPriority,
  moveTask, setTaskSprint, updateMistake, updateSprint, updateTask, upsertIndexLine,
} from '../src/core/write'
import {
  CHILD_FILE, CHILD_ID, HEADER, MISTAKE_FILE, MISTAKE_ID, SPRINT_FILE, SPRINT_ID, TASK_FILE, TASK_ID, fixture, fixtureV2,
  fixtureV3, makeProject, tempDir,
} from './helpers'

const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')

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

describe('upsertIndexLine', () => {
  it('replaces only the matching line and appends new ones', () => {
    const { root } = makeProject({ 'tasks/index': `${HEADER}- T-1 | one | open | 2026-10-01 | tasks/T-1-one.md\n- T-2 | two | open | 2026-10-01 | tasks/T-2-two.md\n` })
    upsertIndexLine(root, 'tasks', { id: 'T-1', title: 'one', status: 'done', updated: '2026-10-03', path: 'tasks/T-1-one.md' })
    upsertIndexLine(root, 'tasks', { id: 'T-3', title: 'three', status: 'open', updated: '2026-10-03', path: 'tasks/T-3-three.md' })
    expect(read(root, 'tasks/index')).toBe(
      `${HEADER}- T-1 | one | done | 2026-10-03 | tasks/T-1-one.md\n- T-2 | two | open | 2026-10-01 | tasks/T-2-two.md\n- T-3 | three | open | 2026-10-03 | tasks/T-3-three.md\n`,
    )
  })

  it('creates a missing index with the header', () => {
    const { root } = makeProject()
    fs.rmSync(path.join(root, 'tasks', 'index'))
    upsertIndexLine(root, 'tasks', { id: 'T-1', title: 'one', status: 'open', updated: '2026-10-03', path: 'tasks/T-1-one.md' })
    expect(read(root, 'tasks/index')).toMatch(/^# One line per entry[\s\S]*\n- T-1 \| one \| open/)
  })

  it('finds a line whatever its spacing and does not match an ID that only starts the same', () => {
    const { root } = makeProject({ 'tasks/index': `${HEADER}- T-10 | ten | open | 2026-10-01 | tasks/T-10-ten.md\n-  T-1|one|open|2026-10-01|tasks/T-1-one.md\n` })
    upsertIndexLine(root, 'tasks', { id: 'T-1', title: 'one', status: 'done', updated: '2026-10-03', path: 'tasks/T-1-one.md' })
    expect(read(root, 'tasks/index')).toBe(
      `${HEADER}- T-10 | ten | open | 2026-10-01 | tasks/T-10-ten.md\n- T-1 | one | done | 2026-10-03 | tasks/T-1-one.md\n`,
    )
  })

  it('never writes a pipe or a line break inside a field', () => {
    const { root } = makeProject()
    upsertIndexLine(root, 'mistakes', { id: 'M-1', title: 'a | b\nc', status: 'active [x|y]', updated: '2026-10-03', path: 'mistakes/M-1-a.md' })
    expect(read(root, 'mistakes/index')).toBe(`${HEADER}- M-1 | a b c | active [x y] | 2026-10-03 | mistakes/M-1-a.md\n`)
  })

  it('keys artifact lines on the path, since one task has many', () => {
    const { root } = makeProject(fixture())
    upsertIndexLine(root, 'artifacts', { id: TASK_ID, title: 'Log', status: 'log', updated: '2026-10-03', path: `artifacts/${TASK_ID}/run.log` })
    upsertIndexLine(root, 'artifacts', { id: TASK_ID, title: 'Retry report v2', status: 'report', updated: '2026-10-03', path: `artifacts/${TASK_ID}/retry-report.md` })
    expect(read(root, 'artifacts/index')).toBe(
      `${HEADER}- ${TASK_ID} | Retry report v2 | report | 2026-10-03 | artifacts/${TASK_ID}/retry-report.md\n- ${TASK_ID} | Log | log | 2026-10-03 | artifacts/${TASK_ID}/run.log\n`,
    )
  })
})

describe('tasks', () => {
  it('creates a task file and its index line', () => {
    const { root } = makeProject(fixture())
    const id = createTask(root, { title: 'Rate-limit refunds', tags: ['api'], goal: 'Refunds are limited.', initials: 'sz', today: '2026-10-03' })
    expect(id).toBe('T-20261003-sz-1')
    const task = loadRegister(root).tasks.find((t) => t.id === id)!
    expect(task.path).toBe('tasks/T-20261003-sz-1-rate-limit-refunds.md')
    expect(task.error).toBeUndefined()
    expect(str(task.data.status)).toBe('open')
    expect(str(task.data.memory)).toBe('memory/T-20261003-sz-1.md')
    expect(task.body).toBe('## Goal\nRefunds are limited.\n\n## Children\n')
    expect(read(root, 'tasks/index')).toContain('- T-20261003-sz-1 | Rate-limit refunds | open | 2026-10-03 | tasks/T-20261003-sz-1-rate-limit-refunds.md')
  })

  it('numbers past IDs that exist only in the index', () => {
    const { root } = makeProject({ 'tasks/index': `${HEADER}- T-20261003-sz-3 | gone | done | 2026-10-03 | tasks/gone.md\n` })
    expect(createTask(root, { title: 'x', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })).toBe('T-20261003-sz-4')
  })

  it('flattens a title with a pipe or line break', () => {
    const { root } = makeProject()
    const id = createTask(root, { title: 'a | b\nc', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })
    const reg = loadRegister(root)
    expect(str(reg.tasks[0].data.title)).toBe('a b c')
    expect(reg.indexes.tasks).toEqual([{ id, title: 'a b c', status: 'open', updated: '2026-10-03', path: reg.tasks[0].path }])
  })

  it('refuses initials or a date that would not make a valid ID', () => {
    const { root } = makeProject()
    const t = { title: 'x', tags: [], goal: '', initials: 'sz', today: '2026-10-03' }
    expect(() => createTask(root, { ...t, initials: '../x' })).toThrow(/initials/)
    expect(() => createTask(root, { ...t, initials: '' })).toThrow(/initials/)
    expect(() => createTask(root, { ...t, today: '03/10/2026' })).toThrow(/date/)
    expect(loadRegister(root).tasks).toEqual([])
    expect(createTask(root, { ...t, initials: 'SZ' })).toBe('T-20261003-sz-1')
  })

  it('updates fields, body and the index line', () => {
    const { root } = makeProject(fixture())
    updateTask(root, TASK_ID, { title: 'Flaky login', status: 'blocked', tags: ['e2e'], body: '## Goal\r\nNew goal.\r\n', today: '2026-10-03' })
    const task = loadRegister(root).tasks[0]
    expect(str(task.data.title)).toBe('Flaky login')
    expect(str(task.data.updated)).toBe('2026-10-03')
    expect(list(task.data.tags)).toEqual(['e2e'])
    expect(task.body).toBe('## Goal\nNew goal.\n')
    expect(str(task.data.claimed_by)).toBe('codex')
    expect(read(root, 'tasks/index')).toBe(`${HEADER}- ${TASK_ID} | Flaky login | blocked (codex) | 2026-10-03 | ${TASK_FILE}\n`)
  })

  it('writes the index status as <status> (<claimed_by>) for an agent/initials claim', () => {
    const { root } = makeProject(fixtureV2())
    updateTask(root, TASK_ID, { title: 'Flaky login', status: 'blocked', tags: ['e2e'], body: 'b\n', today: '2026-10-03' })
    expect(str(loadRegister(root).tasks[0].data.claimed_by)).toBe('codex/sz')
    expect(read(root, 'tasks/index')).toBe(`${HEADER}- ${TASK_ID} | Flaky login | blocked (codex/sz) | 2026-10-03 | ${TASK_FILE}\n`)
  })

  it('rejects a save when the file changed after it was read', () => {
    const { root } = makeProject(fixture())
    const hash = hashOf(read(root, TASK_FILE))
    fs.appendFileSync(path.join(root, TASK_FILE), '\nAn agent wrote this.\n')
    const edit = { title: 't', status: 'open', tags: [], body: 'mine', expectedHash: hash, today: '2026-10-03' }
    expect(() => updateTask(root, TASK_ID, edit)).toThrow(StaleError)
    expect(read(root, TASK_FILE)).toContain('An agent wrote this.')
  })

  it('rejects unknown statuses and unknown tasks', () => {
    const { root } = makeProject(fixture())
    const edit = { title: 't', status: 'nope', tags: [], body: '', today: '2026-10-03' }
    expect(() => updateTask(root, TASK_ID, edit)).toThrow(/unknown status/)
    expect(() => updateTask(root, 'T-missing', { ...edit, status: 'open' })).toThrow(NotFoundError)
  })

  it('adds a child under Children', () => {
    const { root } = makeProject(fixture())
    expect(addChild(root, TASK_ID, 'tune timeouts', '2026-10-03')).toBe(`${TASK_ID}.2`)
    expect(loadRegister(root).tasks[0].body).toMatch(new RegExp(`### ${TASK_ID}\\.1 — retry wrapper\\n### ${TASK_ID}\\.2 — tune timeouts\\n$`))
  })

  it('adds a child inside Children when another section follows, or when there is no Children yet', () => {
    const files = fixture()
    files[TASK_FILE] = files[TASK_FILE].replace(/$/, '\n## Notes\nKeep me last.\n')
    const { root } = makeProject(files)
    addChild(root, TASK_ID, 'a | b', '2026-10-03')
    expect(loadRegister(root).tasks[0].body).toMatch(
      new RegExp(`### ${TASK_ID}\\.1 — retry wrapper\\n### ${TASK_ID}\\.2 — a b\\n\\n## Notes\\nKeep me last\\.\\n$`),
    )
    const bare = makeProject({ 'tasks/T-1-one.md': '---\nid: T-1\ntitle: one\nstatus: open\n---\n## Goal\nG.\n' }).root
    expect(addChild(bare, 'T-1', 'first', '2026-10-03')).toBe('T-1.1')
    expect(loadRegister(bare).tasks[0].body).toBe('## Goal\nG.\n\n## Children\n### T-1.1 — first\n')
  })

  it('claims and releases', () => {
    const { root } = makeProject(fixture())
    releaseTask(root, TASK_ID, '2026-10-03')
    let task = loadRegister(root).tasks[0]
    expect(str(task.data.claimed_by)).toBe('')
    expect(str(task.data.claimed_at)).toBe('')
    expect(task.raw).toContain('claimed_by:\nclaimed_at:\n')
    expect(read(root, 'tasks/index')).toContain('| in progress | 2026-10-03 |')
    claimTask(root, TASK_ID, 'salman', new Date('2026-10-03T10:00:00Z'), '2026-10-03')
    task = loadRegister(root).tasks[0]
    expect(str(task.data.claimed_by)).toBe('salman')
    expect(str(task.data.claimed_at)).toBe('2026-10-03T10:00:00Z')
    expect(read(root, 'tasks/index')).toContain('| in progress (salman) |')
  })

  it('claims as agent/initials, moves an open task to in progress and refuses an empty name', () => {
    const { root } = makeProject()
    const id = createTask(root, { title: 'x', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })
    expect(() => claimTask(root, id, '  ', new Date(), '2026-10-03')).toThrow(/claimed_by/)
    claimTask(root, id, 'codex/sz', new Date('2026-10-03T10:00:00.123Z'), '2026-10-03')
    const task = loadRegister(root).tasks[0]
    expect(str(task.data.claimed_by)).toBe('codex/sz')
    expect(str(task.data.status)).toBe('in progress')
    expect(read(root, 'tasks/index')).toBe(`${HEADER}- ${id} | x | in progress (codex/sz) | 2026-10-03 | ${task.path}\n`)
  })
})

describe('mistakes', () => {
  const RULE_BODY = '## What happened\nCache.\n\n## Rule for next time\nClear the cache | before\neach run. It goes stale overnight.\n'

  it('creates a mistake, indexes it by its rule and tags, and links it from its task', () => {
    const { root } = makeProject(fixture())
    const id = createMistake(root, { taskId: TASK_ID, summary: 'Stale cache', tags: ['e2e', 'ci'], body: RULE_BODY, initials: 'sz', today: '2026-10-03' })
    expect(id).toBe('M-20261003-sz-1')
    const rel = 'mistakes/M-20261003-sz-1-stale-cache.md'
    const reg = loadRegister(root)
    const m = reg.mistakes.find((x) => x.id === id)!
    expect(m.path).toBe(rel)
    expect(m.error).toBeUndefined()
    expect(str(m.data.status)).toBe('active')
    expect(str(m.data.task)).toBe(TASK_ID)
    expect(m.title).toBe('Clear the cache before each run.')
    // The task's mistakes field holds paths (spec v0.2); the older ID entry is left as it was.
    expect(list(reg.tasks[0].data.mistakes)).toEqual([MISTAKE_ID, rel])
    expect(read(root, 'mistakes/index')).toContain(`- ${id} | Clear the cache before each run. | active [e2e, ci] | 2026-10-03 | ${rel}\n`)
    // The task keeps its claim in its own index line.
    expect(read(root, 'tasks/index')).toBe(`${HEADER}- ${TASK_ID} | Flaky e2e login test | in progress (codex) | 2026-10-03 | ${TASK_FILE}\n`)
  })

  it('uses the slug in the index line when the rule is empty, and the template when the body is', () => {
    const { root } = makeProject(fixture())
    const id = createMistake(root, { taskId: TASK_ID, summary: 'Stale cache', tags: [], body: '', initials: 'sz', today: '2026-10-03' })
    const m = loadRegister(root).mistakes.find((x) => x.id === id)!
    expect(m.body).toContain('## Rule for next time\n')
    expect(m.title).toBe('stale cache')
    expect(read(root, 'mistakes/index')).toContain(`- ${id} | stale cache | active [] | 2026-10-03 | ${m.path}\n`)
  })

  it('refuses a mistake for a task that does not exist', () => {
    const { root } = makeProject(fixture())
    const m = { taskId: 'T-missing', summary: 's', tags: [], body: '', initials: 'sz', today: '2026-10-03' }
    expect(() => createMistake(root, m)).toThrow(NotFoundError)
  })

  it('updates status and tags and rewrites the index line from the file', () => {
    const { root } = makeProject(fixture())
    const body = read(root, MISTAKE_FILE).split('---\n')[2]
    updateMistake(root, MISTAKE_ID, { status: 'promoted', tags: ['auth', 'e2e'], supersededBy: '', promotedTo: 'AGENTS.md', body, today: '2026-10-03' })
    const m = loadRegister(root).mistakes[0]
    expect(str(m.data.status)).toBe('promoted')
    expect(str(m.data.promoted_to)).toBe('AGENTS.md')
    expect(str(m.data.date)).toBe('2026-09-28')
    // The old-shape line (a title, no tags) becomes the v0.2 shape; the date stays the mistake's date.
    expect(read(root, 'mistakes/index')).toBe(
      `${HEADER}- ${MISTAKE_ID} | Refresh the token before each login step. | promoted [auth, e2e] | 2026-09-28 | ${MISTAKE_FILE}\n`,
    )
  })

  it('falls back to the slug in the index line when an edit empties the rule', () => {
    const { root } = makeProject(fixture())
    updateMistake(root, MISTAKE_ID, { status: 'superseded', tags: ['auth'], supersededBy: 'M-2', promotedTo: '', body: 'b\r\n', today: '2026-10-03' })
    const m = loadRegister(root).mistakes[0]
    expect(m.body).toBe('b\n')
    expect(str(m.data.superseded_by)).toBe('M-2')
    expect(read(root, 'mistakes/index')).toContain(`- ${MISTAKE_ID} | token expiry | superseded [auth] | 2026-09-28 |`)
  })

  it('rejects unknown statuses and stale edits', () => {
    const { root } = makeProject(fixture())
    const edit = { status: 'nope', tags: [], supersededBy: '', promotedTo: '', body: '', today: '2026-10-03' }
    expect(() => updateMistake(root, MISTAKE_ID, edit)).toThrow(/unknown status/)
    expect(() => updateMistake(root, MISTAKE_ID, { ...edit, status: 'active', expectedHash: 'x' })).toThrow(StaleError)
    expect(() => updateMistake(root, 'M-missing', { ...edit, status: 'active' })).toThrow(NotFoundError)
  })
})

describe('memory', () => {
  it('creates a memory file for a task that has none', () => {
    const { root } = makeProject(fixture())
    const id = createTask(root, { title: 'New', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })
    saveMemory(root, id, { agent: 'salman', commit: 'abc1234', body: '## Done\nStarted.\n', today: '2026-10-03' })
    const mem = loadRegister(root).memory.find((m) => m.id === id)!
    expect(mem.path).toBe(`memory/${id}.md`)
    expect(parseDoc(mem.raw).data).toEqual({ task: id, agent: 'salman', updated: '2026-10-03', commit: 'abc1234' })
    expect(read(root, 'memory/index')).toContain(`- ${id} | New | salman | 2026-10-03 | memory/${id}.md`)
  })

  it('updates an existing memory file and checks for stale edits', () => {
    const { root } = makeProject(fixture())
    const rel = `memory/${TASK_ID}.md`
    const hash = hashOf(read(root, rel))
    saveMemory(root, TASK_ID, { agent: 'salman', commit: '', body: '## Done\nMore.\n', expectedHash: hash, today: '2026-10-03' })
    expect(loadRegister(root).memory[0].body).toBe('## Done\nMore.\n')
    expect(() => saveMemory(root, TASK_ID, { agent: 'x', commit: '', body: 'y', expectedHash: hash, today: '2026-10-03' })).toThrow(StaleError)
  })

  it('refuses memory for a task that does not exist', () => {
    const { root } = makeProject(fixture())
    expect(() => saveMemory(root, '../tasks/x', { agent: 'a', commit: '', body: '', today: '2026-10-03' })).toThrow(NotFoundError)
  })

  it('keeps the phase unless the edit names one', () => {
    const { root } = makeProject(fixtureV2())
    const edit = { agent: 'claude-code', commit: '1234567', body: 'b\n', today: '2026-10-03' }
    saveMemory(root, TASK_ID, edit)
    let mem = loadRegister(root).memory[0]
    expect(mem.phase).toBe('build')
    expect(str(mem.data.commit)).toBe('1234567')
    saveMemory(root, TASK_ID, { ...edit, phase: 'review' })
    expect(loadRegister(root).memory[0].phase).toBe('review')
    saveMemory(root, TASK_ID, { ...edit, phase: '' })
    mem = loadRegister(root).memory[0]
    expect(mem.phase).toBeUndefined()
    expect(mem.raw).toContain('phase:\n')
  })

  it('writes the phase into a new memory file when given', () => {
    const { root } = makeProject()
    const id = createTask(root, { title: 'New', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })
    saveMemory(root, id, { agent: 'codex', commit: '', body: '', phase: 'research', today: '2026-10-03' })
    const mem = loadRegister(root).memory[0]
    expect(mem.phase).toBe('research')
    expect(mem.body).toBe('## Done\n\n## Decisions\n\n## Files touched\n\n## Next step\n')
  })
})

describe('confinement', () => {
  it('does not write through a linked folder that leaves the register', () => {
    const { root } = makeProject(fixture())
    const outside = tempDir()
    fs.rmSync(path.join(root, 'memory'), { recursive: true })
    fs.symlinkSync(outside, path.join(root, 'memory'))
    expect(() => saveMemory(root, TASK_ID, { agent: 'a', commit: '', body: 'x', today: '2026-10-03' })).toThrow(/outside the register/)
    expect(fs.readdirSync(outside)).toEqual([])
  })
})

const events = (root: string, id: string) => readHistory(root, id).map((e) => [e.actor, e.type, e.data])
const task = (root: string, id: string) => loadRegister(root).tasks.find((t) => t.id === id)!
const TODAY = '2026-10-06'

describe('subtasks', () => {
  it('gives a new child its own file and index line, and its heading in the parent', () => {
    const { root } = makeProject(fixtureV2())
    const id = addChild(root, TASK_ID, 'Tune | timeouts', TODAY, 'salman/sz')
    expect(id).toBe(`${TASK_ID}.2`)
    const rel = `tasks/${id}-tune-timeouts.md`
    const child = task(root, id)
    expect(child.path).toBe(rel)
    expect(child.error).toBeUndefined()
    expect(parseDoc(child.raw).data).toEqual({
      id, title: 'Tune timeouts', parent: TASK_ID, status: 'open', claimed_by: null, claimed_at: null, tags: ['e2e', 'auth'],
      updated: TODAY, memory: `memory/${TASK_ID}.md`, artifacts: [], mistakes: [],
    })
    expect(child.body).toBe('## Goal\n')
    expect(read(root, 'tasks/index')).toBe(
      `${HEADER}- ${TASK_ID} | Flaky e2e login test | in progress (codex/sz) | ${TODAY} | ${TASK_FILE}\n- ${id} | Tune timeouts | open | ${TODAY} | ${rel}\n`,
    )
    const reg = loadRegister(root)
    expect(reg.tasks[0].body).toMatch(new RegExp(`### ${TASK_ID}\\.1 — retry wrapper\\n### ${TASK_ID}\\.2 — Tune timeouts\\n$`))
    expect(childrenOf(reg, reg.tasks[0]).map((c) => [c.id, Boolean(c.task)])).toEqual([[`${TASK_ID}.1`, false], [id, true]])
  })

  it('numbers a child past file children and index lines the Children section does not list', () => {
    const files = fixtureV3()
    files[TASK_FILE] = files[TASK_FILE].replace(/### .*\n/g, '')
    files['tasks/index'] += `- ${TASK_ID}.4 | gone | dropped | 2026-10-01 | tasks/gone.md\n`
    const { root } = makeProject(files)
    expect(addChild(root, TASK_ID, 'next', TODAY)).toBe(`${TASK_ID}.5`)
  })

  it('refuses to give a subtask a subtask of its own', () => {
    const { root } = makeProject(fixtureV3())
    expect(() => addChild(root, CHILD_ID, 'deeper', TODAY)).toThrow(`${CHILD_ID} is a subtask and cannot have subtasks. Add the work to ${TASK_ID}.`)
    expect(loadRegister(root).tasks).toHaveLength(2)
  })

  it('records the new child in both histories', () => {
    const { root } = makeProject(fixtureV3())
    const id = addChild(root, TASK_ID, 'third', TODAY, 'salman/sz')
    expect(events(root, TASK_ID)).toEqual([['salman/sz', 'child', { child: id }]])
    expect(events(root, id)).toEqual([['salman/sz', 'created', { title: 'third', parent: TASK_ID }]])
  })

  it('refuses to mark a parent done while a file child is unfinished, and says which', () => {
    const { root } = makeProject(fixtureV3())
    const second = addChild(root, TASK_ID, 'second', TODAY)
    claimTask(root, second, 'cursor/ak', new Date(), TODAY)
    const parent = task(root, TASK_ID)
    const done = { title: parent.title, status: 'done', tags: ['e2e'], body: parent.body, today: TODAY }
    expect(() => updateTask(root, TASK_ID, done)).toThrow(UnfinishedChildrenError)
    expect(() => updateTask(root, TASK_ID, done)).toThrow(
      `${TASK_ID} cannot be done while a subtask is unfinished: ${CHILD_ID} is open, ${second} is in progress`,
    )
    expect(str(task(root, TASK_ID).data.status)).toBe('in progress')
    for (const status of ['in review', 'blocked']) {
      updateTask(root, second, { title: 'second', status, tags: [], body: '', today: TODAY })
      expect(() => updateTask(root, TASK_ID, done)).toThrow(UnfinishedChildrenError)
    }
    updateTask(root, second, { title: 'second', status: 'done', tags: [], body: '', today: TODAY })
    updateTask(root, CHILD_ID, { title: 'retry wrapper', status: 'dropped', tags: [], body: '', today: TODAY })
    updateTask(root, TASK_ID, done)
    expect(str(task(root, TASK_ID).data.status)).toBe('done')
  })

  it('lets a parent with only inline children be done', () => {
    const { root } = makeProject(fixtureV2())
    const parent = task(root, TASK_ID)
    updateTask(root, TASK_ID, { title: parent.title, status: 'done', tags: [], body: parent.body, today: TODAY })
    expect(str(task(root, TASK_ID).data.status)).toBe('done')
  })

  it('refuses a claim on a child that is blocked through its parent, and allows it once the parent is unblocked', () => {
    const { root } = makeProject(fixtureV3())
    const parent = task(root, TASK_ID)
    const edit = { title: parent.title, tags: ['e2e'], body: parent.body, today: TODAY }
    updateTask(root, TASK_ID, { ...edit, status: 'blocked' })
    const claim = () => claimTask(root, CHILD_ID, 'cursor/ak', new Date('2026-10-06T10:00:00Z'), TODAY)
    expect(claim).toThrow(BlockedByParentError)
    expect(claim).toThrow(`${CHILD_ID} cannot be claimed: its parent ${TASK_ID} is blocked`)
    expect(str(task(root, CHILD_ID).data.claimed_by)).toBe('')
    expect(str(task(root, CHILD_ID).data.status)).toBe('open')
    updateTask(root, TASK_ID, { ...edit, status: 'in progress' })
    claim()
    expect(str(task(root, CHILD_ID).data.claimed_by)).toBe('cursor/ak')
  })

  it('writes a subtask\'s first memory to its own file and points the subtask at it', () => {
    const { root } = makeProject(fixtureV3())
    expect(str(task(root, CHILD_ID).data.memory)).toBe(`memory/${TASK_ID}.md`)
    saveMemory(root, CHILD_ID, { agent: 'cursor', commit: '', body: '## Done\nWrapped.\n', today: TODAY, actor: 'cursor/ak' })
    expect(loadRegister(root).memory.map((m) => m.path)).toEqual([`memory/${CHILD_ID}.md`, `memory/${TASK_ID}.md`])
    expect(str(task(root, CHILD_ID).data.memory)).toBe(`memory/${CHILD_ID}.md`)
    expect(read(root, 'memory/index')).toContain(`- ${CHILD_ID} | retry wrapper | cursor | ${TODAY} | memory/${CHILD_ID}.md`)
    expect(events(root, CHILD_ID)).toEqual([
      ['cursor/ak', 'changed', { field: 'memory', from: `memory/${TASK_ID}.md`, to: `memory/${CHILD_ID}.md` }],
      ['cursor/ak', 'memory', { path: `memory/${CHILD_ID}.md` }],
    ])
  })
})

describe('status, priority and sprint on a task', () => {
  it('accepts in review as a status', () => {
    const { root } = makeProject(fixtureV2())
    updateTask(root, TASK_ID, { title: 'Flaky e2e login test', status: 'in review', tags: ['e2e'], body: 'b\n', today: TODAY })
    expect(str(task(root, TASK_ID).data.status)).toBe('in review')
    expect(read(root, 'tasks/index')).toContain('| in review (codex/sz) |')
  })

  it('sets and clears a priority', () => {
    const { root } = makeProject(fixtureV2())
    setTaskPriority(root, TASK_ID, 'low', TODAY, 'salman/sz')
    expect(priorityOf(task(root, TASK_ID))).toBe('low')
    expect(str(task(root, TASK_ID).data.updated)).toBe(TODAY)
    setTaskPriority(root, TASK_ID, '', TODAY, 'salman/sz')
    expect(task(root, TASK_ID).raw).toContain('priority:\n')
    expect(priorityOf(task(root, TASK_ID))).toBe('normal')
    expect(() => setTaskPriority(root, TASK_ID, 'urgent', TODAY)).toThrow(/unknown priority: urgent/)
    expect(() => setTaskPriority(root, 'T-missing', 'low', TODAY)).toThrow(NotFoundError)
    expect(events(root, TASK_ID)).toEqual([
      ['salman/sz', 'changed', { field: 'priority', from: '', to: 'low' }],
      ['salman/sz', 'changed', { field: 'priority', from: 'low', to: '' }],
    ])
  })

  it('moves a task into a sprint and back to the backlog', () => {
    const { root } = makeProject(fixtureV3())
    setTaskSprint(root, CHILD_ID, SPRINT_ID, TODAY, 'salman/sz')
    expect(sprintOf(task(root, CHILD_ID))).toBe(SPRINT_ID)
    setTaskSprint(root, CHILD_ID, '', TODAY, 'salman/sz')
    expect(sprintOf(task(root, CHILD_ID))).toBe('')
    expect(() => setTaskSprint(root, CHILD_ID, 'S-nope', TODAY)).toThrow(NotFoundError)
    expect(events(root, CHILD_ID)).toEqual([
      ['salman/sz', 'sprint', { from: '', to: SPRINT_ID }],
      ['salman/sz', 'sprint', { from: SPRINT_ID, to: '' }],
    ])
  })

  it('does not add an empty priority or sprint field to a task that has none', () => {
    const { root } = makeProject(fixtureV2())
    const before = read(root, TASK_FILE)
    setTaskPriority(root, TASK_ID, '', '2026-10-01')
    setTaskSprint(root, TASK_ID, '', '2026-10-01')
    expect(read(root, TASK_FILE)).toBe(before)
  })

  it('takes a priority and a sprint when creating or editing, and leaves them alone when not given', () => {
    const { root } = makeProject(fixtureV3())
    const id = createTask(root, { title: 'New', tags: [], goal: '', initials: 'sz', today: TODAY, priority: 'high', sprint: SPRINT_ID })
    expect([priorityOf(task(root, id)), sprintOf(task(root, id))]).toEqual(['high', SPRINT_ID])
    const edit = { title: 'New', status: 'open', tags: [], body: '', today: TODAY }
    updateTask(root, id, edit)
    expect([priorityOf(task(root, id)), sprintOf(task(root, id))]).toEqual(['high', SPRINT_ID])
    updateTask(root, id, { ...edit, priority: 'low', sprint: '' })
    expect([priorityOf(task(root, id)), sprintOf(task(root, id))]).toEqual(['low', ''])
    expect(() => updateTask(root, id, { ...edit, priority: 'nope' })).toThrow(/unknown priority/)
    expect(() => updateTask(root, id, { ...edit, sprint: 'S-nope' })).toThrow(NotFoundError)
    expect(() => createTask(root, { title: 'x', tags: [], goal: '', initials: 'sz', today: TODAY, sprint: 'S-nope' })).toThrow(NotFoundError)
    const plain = createTask(root, { title: 'Plain', tags: [], goal: '', initials: 'sz', today: TODAY })
    expect(Object.keys(parseDoc(task(root, plain).raw).data)).not.toContain('priority')
    expect(Object.keys(parseDoc(task(root, plain).raw).data)).not.toContain('sprint')
  })
})

describe('sprints', () => {
  const sprint = (root: string, id: string) => loadRegister(root).sprints.find((s) => s.id === id)!
  const NEW = { name: 'Board | foundations', start: '2026-10-06', end: '2026-10-19', goal: 'A board on files.', today: '2026-10-05' }

  it('creates a sprint file and its index line, and the folder when the register has none', () => {
    const { root } = makeProject(fixtureV2())
    expect(fs.existsSync(path.join(root, 'sprints'))).toBe(false)
    const id = createSprint(root, NEW)
    expect(id).toBe('S-20261006-1')
    const rel = 'sprints/S-20261006-1-board-foundations.md'
    expect(read(root, rel)).toBe(
      '---\nid: S-20261006-1\nname: Board foundations\nstart: 2026-10-06\nend: 2026-10-19\nstatus: planned\n---\n## Goal\nA board on files.\n',
    )
    expect(sprint(root, id).error).toBeUndefined()
    expect(read(root, 'sprints/index')).toMatch(/^# One line per entry[\s\S]*\n- S-20261006-1 \| Board foundations \| planned \| 2026-10-05 \| sprints\/S-20261006-1-board-foundations\.md\n$/)
  })

  it('numbers sprints by the day they start', () => {
    const { root } = makeProject(fixtureV3())
    expect(createSprint(root, NEW)).toBe('S-20261006-2')
    expect(createSprint(root, { ...NEW, start: '2026-10-20', end: '2026-10-20' })).toBe('S-20261020-1')
  })

  it('refuses a sprint with no name, a date that is not a date, or an end before its start', () => {
    const { root } = makeProject()
    expect(() => createSprint(root, { ...NEW, name: ' ' })).toThrow(/name/)
    expect(() => createSprint(root, { ...NEW, start: '06/10/2026' })).toThrow(/YYYY-MM-DD/)
    expect(() => createSprint(root, { ...NEW, end: '2026-13-45' })).toThrow(/YYYY-MM-DD/)
    expect(() => createSprint(root, { ...NEW, start: '2026-02-30', end: '2026-03-10' })).toThrow(/YYYY-MM-DD/)
    expect(() => createSprint(root, { ...NEW, start: '2026-04-31' })).toThrow(/YYYY-MM-DD/)
    expect(() => createSprint(root, { ...NEW, start: '2027-02-29', end: '2027-03-10' })).toThrow(/YYYY-MM-DD/)
    expect(() => createSprint(root, { ...NEW, end: '2026-10-05' })).toThrow(/end before/)
    expect(loadRegister(root).sprints).toEqual([])
    expect(createSprint(root, { ...NEW, start: '2028-02-29', end: '2028-03-10' })).toBe('S-20280229-1')
  })

  it('updates a sprint and its index line, keeping the comment after the status', () => {
    const { root } = makeProject(fixtureV3())
    const edit = { name: 'Foundations', start: '2026-10-07', end: '2026-10-20', status: 'closed', body: '## Goal\r\nDone.\r\n', today: TODAY }
    updateSprint(root, SPRINT_ID, edit)
    const s = sprint(root, SPRINT_ID)
    expect(s.path).toBe(SPRINT_FILE)
    expect([s.title, str(s.data.start), str(s.data.end), str(s.data.status), s.body]).toEqual(
      ['Foundations', '2026-10-07', '2026-10-20', 'closed', '## Goal\nDone.\n'],
    )
    expect(s.raw).toContain('# planned | active | closed')
    expect(read(root, 'sprints/index')).toBe(`${HEADER}- ${SPRINT_ID} | Foundations | closed | ${TODAY} | ${SPRINT_FILE}\n`)
    expect(() => updateSprint(root, SPRINT_ID, { ...edit, status: 'nope' })).toThrow(/unknown status/)
    expect(() => updateSprint(root, SPRINT_ID, { ...edit, end: '2026-10-01' })).toThrow(/end before/)
    expect(() => updateSprint(root, SPRINT_ID, { ...edit, expectedHash: 'x' })).toThrow(StaleError)
    expect(() => updateSprint(root, 'S-missing', edit)).toThrow(NotFoundError)
  })

  it('allows only one active sprint', () => {
    const { root } = makeProject(fixtureV3())
    const id = createSprint(root, { ...NEW, start: '2026-10-20', end: '2026-11-02' })
    const edit = { name: 'Next', start: '2026-10-20', end: '2026-11-02', status: 'active', body: '## Goal\n', today: TODAY }
    expect(() => updateSprint(root, id, edit)).toThrow(ActiveSprintError)
    expect(() => updateSprint(root, id, edit)).toThrow(`${SPRINT_ID} is already active. Close it before starting ${id}.`)
    const active = sprint(root, SPRINT_ID)
    // Saving the active sprint again is not a second active sprint.
    updateSprint(root, SPRINT_ID, { name: 'Board foundations', start: '2026-10-06', end: '2026-10-19', status: 'active', body: active.body, today: TODAY })
    updateSprint(root, SPRINT_ID, { name: 'Board foundations', start: '2026-10-06', end: '2026-10-19', status: 'closed', body: active.body, today: TODAY })
    updateSprint(root, id, edit)
    expect(loadRegister(root).sprints.map((s) => str(s.data.status))).toEqual(['closed', 'active'])
  })
})

describe('history written by the library', () => {
  it('records a task from creation to release', () => {
    const { root } = makeProject()
    const id = createTask(root, { title: 'New', tags: ['api'], goal: 'g', initials: 'sz', today: TODAY, actor: 'salman/sz' })
    claimTask(root, id, 'codex/sz', new Date('2026-10-06T10:00:00Z'), TODAY)
    updateTask(root, id, { title: 'Newer', status: 'in review', tags: ['api'], body: '## Goal\nh\n', today: TODAY, actor: 'codex/sz' })
    releaseTask(root, id, TODAY, 'salman/sz')
    expect(events(root, id)).toEqual([
      ['salman/sz', 'created', { title: 'New' }],
      ['codex/sz', 'claimed', { by: 'codex/sz' }],
      ['codex/sz', 'changed', { field: 'status', from: 'open', to: 'in progress' }],
      ['codex/sz', 'changed', { field: 'title', from: 'New', to: 'Newer' }],
      ['codex/sz', 'changed', { field: 'status', from: 'in progress', to: 'in review' }],
      ['codex/sz', 'changed', { body: true }],
      ['salman/sz', 'released', { by: 'codex/sz' }],
    ])
    expect(readHistory(root, id).map((e) => e.id)).toEqual(['1', '2', '3', '4', '5', '6', '7'])
  })

  it('records a claim made for someone else under the one who made it', () => {
    const { root } = makeProject(fixtureV3())
    claimTask(root, CHILD_ID, 'cursor/ak', new Date('2026-10-06T10:00:00Z'), TODAY, 'salman/sz')
    expect(events(root, CHILD_ID)[0]).toEqual(['salman/sz', 'claimed', { by: 'cursor/ak' }])
  })

  it('records memory writes and mistakes against the task', () => {
    const { root } = makeProject(fixtureV2())
    saveMemory(root, TASK_ID, { agent: 'codex', commit: '', body: '## Done\nMore.\n', today: TODAY, actor: 'codex/sz' })
    const body = '## What happened\nx\n\n## Rule for next time\nClear the cache first.\n'
    const m = createMistake(root, { taskId: TASK_ID, summary: 'Stale cache', tags: ['e2e'], body, initials: 'sz', today: TODAY, actor: 'codex/sz' })
    updateMistake(root, m, { status: 'promoted', tags: ['e2e'], supersededBy: '', promotedTo: 'AGENTS.md', body, today: TODAY, actor: 'salman/sz' })
    expect(events(root, TASK_ID)).toEqual([
      ['codex/sz', 'memory', { path: `memory/${TASK_ID}.md` }],
      ['codex/sz', 'mistake', { mistake: m, status: 'active' }],
      ['salman/sz', 'mistake', { mistake: m, status: 'promoted', edited: true }],
    ])
  })

  it('records unknown when no actor is given, and nothing when a save changes nothing', () => {
    const { root } = makeProject(fixtureV2())
    const t = task(root, TASK_ID)
    updateTask(root, TASK_ID, { title: t.title, status: 'in progress', tags: ['e2e', 'auth'], body: t.body, today: TODAY })
    expect(fs.existsSync(path.join(root, 'history'))).toBe(false)
    updateTask(root, TASK_ID, { title: t.title, status: 'blocked', tags: ['e2e', 'auth'], body: t.body, today: TODAY })
    expect(events(root, TASK_ID)).toEqual([['unknown', 'changed', { field: 'status', from: 'in progress', to: 'blocked' }]])
  })

  it('records nothing for a write that is refused', () => {
    const { root } = makeProject(fixtureV3())
    const t = task(root, TASK_ID)
    expect(() => updateTask(root, TASK_ID, { title: 'x', status: 'done', tags: [], body: t.body, today: TODAY })).toThrow()
    expect(() => updateTask(root, TASK_ID, { title: 'x', status: 'open', tags: [], body: 'b', expectedHash: 'x', today: TODAY })).toThrow()
    expect(fs.existsSync(path.join(root, 'history'))).toBe(false)
  })
})

describe('taking over an expired claim', () => {
  const soon = () => new Date(Date.now() + 5 * 3600_000)
  const NOTE = `- ${TODAY} salman/sz started. Took over from codex/sz, whose claim of 2026-10-01 had expired.`

  it('writes the takeover note under Done in the existing memory file, without touching its other text', () => {
    const { root } = makeProject(fixtureV2())
    claimTask(root, TASK_ID, 'salman/sz', soon(), TODAY)
    const mem = read(root, `memory/${TASK_ID}.md`)
    expect(mem).toContain(`## Done\nAdded a retry wrapper.\n${NOTE}\n\n## Decisions`)
    expect(parseDoc(mem).data.updated).toBe(TODAY)
    expect(parseDoc(mem).data.agent).toBe('claude-code')
    expect(read(root, 'memory/index').split('\n').filter((l) => l.startsWith('- '))).toHaveLength(1)
  })

  it('creates the memory file when there is none, and indexes it', () => {
    const files = fixtureV2()
    delete files[`memory/${TASK_ID}.md`]
    files['memory/index'] = HEADER
    const { root } = makeProject(files)
    claimTask(root, TASK_ID, 'salman/sz', soon(), TODAY)
    const raw = read(root, `memory/${TASK_ID}.md`)
    expect(raw).toContain(`## Done\n${NOTE}\n\n## Decisions`)
    expect(parseDoc(raw).data.task).toBe(TASK_ID)
    expect(read(root, 'memory/index')).toContain(`- ${TASK_ID} |`)
    expect(loadRegister(root).memory[0].error).toBeUndefined()
  })

  it('writes no note for a first claim, a refreshed claim or a live claim', () => {
    const { root } = makeProject(fixtureV2())
    const before = read(root, `memory/${TASK_ID}.md`)
    claimTask(root, TASK_ID, 'codex/sz', soon(), TODAY)
    expect(read(root, `memory/${TASK_ID}.md`)).toBe(before)
    claimTask(root, TASK_ID, 'salman/sz', new Date(), TODAY)
    expect(read(root, `memory/${TASK_ID}.md`)).toBe(before)
    releaseTask(root, TASK_ID, TODAY)
    claimTask(root, TASK_ID, 'salman/sz', soon(), TODAY)
    expect(read(root, `memory/${TASK_ID}.md`)).toBe(before)
  })

  it('records the memory change once in history', () => {
    const { root } = makeProject(fixtureV2())
    claimTask(root, TASK_ID, 'salman/sz', soon(), TODAY)
    expect(events(root, TASK_ID).filter(([, type]) => type === 'memory')).toHaveLength(1)
  })
})

describe('moveTask', () => {
  it('changes the status and date only, keeping every other byte of the file', () => {
    const { root } = makeProject(fixtureV3())
    const before = read(root, TASK_FILE)
    expect(() => moveTask(root, TASK_ID, 'done', TODAY)).toThrow(UnfinishedChildrenError)
    expect(() => moveTask(root, TASK_ID, 'flying', TODAY)).toThrow(/unknown status/)
    expect(() => moveTask(root, 'T-nope', 'done', TODAY)).toThrow(NotFoundError)
    expect(read(root, TASK_FILE)).toBe(before)
    moveTask(root, TASK_ID, 'in review', TODAY, 'salman/sz')
    expect(read(root, TASK_FILE)).toBe(before.replace('status: in progress', 'status: in review').replace('updated: 2026-10-01', `updated: ${TODAY}`))
    expect(events(root, TASK_ID)).toEqual([['salman/sz', 'changed', { field: 'status', from: 'in progress', to: 'in review' }]])
  })
})
