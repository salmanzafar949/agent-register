import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { appendEvent, describeEvent, readHistory, readNewEvents } from '../src/core/history'
import { RegisterNotFoundError, loadRegister } from '../src/core/register'
import { search } from '../src/core/search'
import { recordOutsideChanges } from '../src/core/snapshot'
import { claimTask, moveTask, updateTask } from '../src/core/write'
import { MemoryFiles } from './memory-files'
import { BACKENDS, type Backend, CHILD_ID, MISTAKE_ID, SPRINT_FILE, TASK_FILE, TASK_ID, fixtureV3, makeFx } from './helpers'

// The register on one backend, and ways to edit its files as an agent does, without core.
const setupOn = (backend: Backend) => () => {
  const fx = makeFx(backend, fixtureV3())
  const read = (rel: string) => fx.read(rel)
  const write = (rel: string, text: string) => fx.put(rel, text)
  const swap = async (rel: string, from: string, to: string) => await write(rel, (await read(rel)).replace(from, to))
  return { fx, files: fx.files, read, write, swap }
}
const brief = (events: { type: string; actor: string; data: Record<string, unknown> }[]) =>
  events.map((e) => [e.type, e.actor, e.data])

describe.each(BACKENDS)('outside changes on %s', (backend) => {
const setup = setupOn(backend)

describe('readNewEvents', () => {
  it('returns the events after the ones already seen, and where it got to', async () => {
    const { fx, files } = setup()
    expect(await readNewEvents(files, {})).toEqual({ events: [], seen: {} })
    await appendEvent(files, TASK_ID, { type: 'created' })
    await appendEvent(files, CHILD_ID, { type: 'created' })
    const first = await readNewEvents(files, {})
    expect(first.events.map((e) => [e.task, e.id])).toEqual([[TASK_ID, '1'], [CHILD_ID, '1']])
    expect((await readNewEvents(files, first.seen)).events).toEqual([])
    await appendEvent(files, TASK_ID, { type: 'memory' })
    const second = await readNewEvents(files, first.seen)
    expect(second.events.map((e) => [e.task, e.id, e.type])).toEqual([[TASK_ID, '2', 'memory']])
    expect(second.seen[TASK_ID].last).toBe(2)
  })

  it('ignores files that are not history files and survives a missing folder', async () => {
    const { files, write } = setup()
    await write('history/notes.txt', '{"id":"1"}')
    await write('history/.hidden.ndjson', '{"id":"1","type":"created","at":"x"}\n')
    expect((await readNewEvents(files, {})).events).toEqual([])
  })
})

describe('recordOutsideChanges', () => {
  it('baselines silently the first time', async () => {
    const { files } = setup()
    const { state, events } = await recordOutsideChanges(files, undefined)
    expect(events).toEqual([])
    expect(Object.keys(state.snapshot)).toEqual([TASK_ID, CHILD_ID])
    expect(await files.exists('history')).toBe(false)
  })

  it('records what an agent changed directly in the files, under the claim holder', async () => {
    const { files, swap } = setup()
    const { state } = await recordOutsideChanges(files, undefined)
    await swap(`tasks/${CHILD_ID}-retry-wrapper.md`, 'status: open\nclaimed_by:\nclaimed_at:', 'status: in progress\nclaimed_by: kimi/ak\nclaimed_at: 2026-10-06T10:00:00Z')
    const next = await recordOutsideChanges(files, state)
    expect(brief(next.events)).toEqual([
      ['claimed', 'kimi/ak', { by: 'kimi/ak' }],
      ['changed', 'kimi/ak', { field: 'status', from: 'open', to: 'in progress' }],
    ])
    expect(await readHistory(files, CHILD_ID)).toEqual(next.events)
    // Nothing more to say until something else changes.
    expect((await recordOutsideChanges(files, next.state)).events).toEqual([])
    expect(await readHistory(files, CHILD_ID)).toHaveLength(2)
  })

  it('hands on the events the app already recorded without recording them again', async () => {
    const { fx, files } = setup()
    const { state } = await recordOutsideChanges(files, undefined)
    await claimTask(files, CHILD_ID, 'salman/sz', new Date('2026-10-06T10:00:00Z'), '2026-10-06')
    const next = await recordOutsideChanges(files, state)
    expect(brief(next.events)).toEqual([
      ['claimed', 'salman/sz', { by: 'salman/sz' }],
      ['changed', 'salman/sz', { field: 'status', from: 'open', to: 'in progress' }],
    ])
    expect(await readHistory(files, CHILD_ID)).toHaveLength(2)
    expect((await recordOutsideChanges(files, next.state)).events).toEqual([])
    expect(await readHistory(files, CHILD_ID)).toHaveLength(2)
  })

  it('records an agent\'s change and the app\'s change made between two checks, each once', async () => {
    const { files, swap } = setup()
    const { state } = await recordOutsideChanges(files, undefined)
    await swap(`tasks/${CHILD_ID}-retry-wrapper.md`, 'tags: [e2e, auth]', 'tags: [e2e]')
    const t = (await loadRegister(files)).tasks.find((x) => x.id === TASK_ID)!
    await updateTask(files, TASK_ID, { title: t.title, status: 'in review', tags: ['e2e', 'auth'], body: t.body, today: '2026-10-06', actor: 'salman/sz' })
    const next = await recordOutsideChanges(files, state)
    expect(brief(next.events)).toEqual([
      ['changed', 'salman/sz', { field: 'status', from: 'in progress', to: 'in review' }],
      ['changed', 'unknown', { field: 'tags', from: ['e2e', 'auth'], to: ['e2e'] }],
    ])
    expect(await readHistory(files, TASK_ID)).toHaveLength(1)
    expect(await readHistory(files, CHILD_ID)).toHaveLength(1)
  })

  it('keeps the last good print of a half-written file, and reports it once it can be read again', async () => {
    const { files, read, write } = setup()
    const { state } = await recordOutsideChanges(files, undefined)
    const whole = await read(TASK_FILE)
    await write(TASK_FILE, '---\nid: T-2026')
    const half = await recordOutsideChanges(files, state)
    expect(half.events).toEqual([])
    await write(TASK_FILE, 'tags: [unclosed\n')
    expect((await recordOutsideChanges(files, half.state)).events).toEqual([])
    await write(TASK_FILE, whole.replace('status: in progress', 'status: in review'))
    const done = await recordOutsideChanges(files, half.state)
    expect(brief(done.events)).toEqual([['changed', 'codex/sz', { field: 'status', from: 'in progress', to: 'in review' }]])
  })

  it('throws RegisterNotFoundError when the folder has gone, leaving the state for later', async () => {
    const { fx, files } = setup()
    const { state } = await recordOutsideChanges(files, undefined)
    // The folder is deleted on disk; a register in memory is made to say it is not there.
    const gone = fx.root ? (fs.rmSync(path.dirname(fx.root), { recursive: true }), files) : new MemoryFiles({}, { rootExists: false })
    await expect(recordOutsideChanges(gone, state)).rejects.toThrow(RegisterNotFoundError)
  })
})

describe('describeEvent', () => {
  const say = (type: string, data: Record<string, unknown>, actor = 'claude-code/sz') =>
    describeEvent({ id: '1', at: '2026-10-06T10:00:00Z', actor, type: type as never, task: TASK_ID, data })

  it('puts each kind of event in plain words', async () => {
    expect(say('created', { title: 'x' })).toBe('card created')
    expect(say('created', { title: 'x', parent: TASK_ID })).toBe(`card created as a subtask of ${TASK_ID}`)
    expect(say('claimed', { by: 'claude-code/sz' })).toBe('claude-code/sz took this card')
    expect(say('claimed', { by: 'claude-code/sz', from: 'codex/ak' })).toBe('claude-code/sz took this card over from codex/ak')
    expect(say('released', { by: 'claude-code/sz' })).toBe('claude-code/sz let go of this card')
    expect(say('released', { by: 'codex/ak' }, 'salman/sz')).toBe('salman/sz released the lock held by codex/ak')
    expect(say('changed', { field: 'status', from: 'open', to: 'in progress' })).toBe('status changed from open to in progress')
    expect(say('changed', { field: 'tags', from: ['a', 'b'], to: ['a'] })).toBe('tags changed from a, b to a')
    expect(say('changed', { field: 'priority', from: '', to: 'high' })).toBe('priority set to high')
    expect(say('changed', { field: 'priority', from: 'high', to: '' })).toBe('priority cleared (was high)')
    expect(say('changed', { body: true })).toBe('description edited')
    expect(say('sprint', { from: '', to: 'S-1' })).toBe('added to sprint S-1')
    expect(say('sprint', { from: 'S-1', to: '' })).toBe('moved from sprint S-1 to the backlog')
    expect(say('sprint', { from: 'S-1', to: 'S-2' })).toBe('moved from sprint S-1 to sprint S-2')
    expect(say('memory', { path: 'memory/x.md' })).toBe('memory updated')
    expect(say('mistake', { mistake: MISTAKE_ID, status: 'active' })).toBe(`mistake ${MISTAKE_ID} recorded`)
    expect(say('mistake', { mistake: MISTAKE_ID, status: 'active', edited: true })).toBe(`mistake ${MISTAKE_ID} edited`)
    expect(say('child', { child: `${TASK_ID}.2` })).toBe(`subtask ${TASK_ID}.2 added`)
  })

  it('does not fall over on an event it does not know or one with no data', async () => {
    expect(say('renamed', {})).toBe('renamed')
    expect(describeEvent({ id: '1', at: '', actor: 'x', type: 'changed', task: TASK_ID } as never)).toBe('card changed')
    expect(say('claimed', {}, 'kimi/ak')).toBe('kimi/ak took this card')
  })
})

describe('search', () => {
  it('finds text in sprints', async () => {
    const { fx, files } = setup()
    expect((await search(await loadRegister(files), 'board on files')).map((h) => h.path)).toEqual([SPRINT_FILE])
  })
})

describe('a task whose ID cannot name a history file', () => {
  const BAD = '---\nid: T bad/1\ntitle: bad id\nstatus: open\ntags: []\nupdated: 2026-10-06\n---\nbody\n'

  it('does not stop the other tasks being recorded, and is recorded once', async () => {
    const { files, write, swap } = setup()
    await write('tasks/bad-id.md', BAD)
    const first = await recordOutsideChanges(files, undefined)
    await swap(TASK_FILE, 'status: in progress', 'status: in review')
    await write('tasks/bad-id.md', BAD.replace('status: open', 'status: done'))
    const second = await recordOutsideChanges(files, first.state)
    expect(brief(second.events)).toEqual([['changed', 'codex/sz', { field: 'status', from: 'in progress', to: 'in review' }]])
    expect((await recordOutsideChanges(files, second.state)).events).toEqual([])
  })

  it('can still be moved, and the move is not reported as an error after the file was written', async () => {
    const { files, write, read } = setup()
    await write('tasks/bad-id.md', BAD)
    await moveTask(files, 'T bad/1', 'in progress', '2026-10-06')
    expect(await read('tasks/bad-id.md')).toContain('status: in progress')
  })
})
})
