import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { appendEvent, describeEvent, readHistory, readNewEvents } from '../src/core/history'
import { RegisterNotFoundError, loadRegister } from '../src/core/register'
import { search } from '../src/core/search'
import { recordOutsideChanges } from '../src/core/snapshot'
import { claimTask, moveTask, updateTask } from '../src/core/write'
import { CHILD_ID, MISTAKE_ID, SPRINT_FILE, TASK_FILE, TASK_ID, fixtureV3, makeProject } from './helpers'

const setup = () => {
  const { root, project } = makeProject(fixtureV3())
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
  const write = (rel: string, text: string) => fs.writeFileSync(path.join(root, rel), text)
  const swap = (rel: string, from: string, to: string) => write(rel, read(rel).replace(from, to))
  return { root, project, read, write, swap }
}
const brief = (events: { type: string; actor: string; data: Record<string, unknown> }[]) =>
  events.map((e) => [e.type, e.actor, e.data])

describe('readNewEvents', () => {
  it('returns the events after the ones already seen, and where it got to', () => {
    const { root } = setup()
    expect(readNewEvents(root, {})).toEqual({ events: [], seen: {} })
    appendEvent(root, TASK_ID, { type: 'created' })
    appendEvent(root, CHILD_ID, { type: 'created' })
    const first = readNewEvents(root, {})
    expect(first.events.map((e) => [e.task, e.id])).toEqual([[TASK_ID, '1'], [CHILD_ID, '1']])
    expect(readNewEvents(root, first.seen).events).toEqual([])
    appendEvent(root, TASK_ID, { type: 'memory' })
    const second = readNewEvents(root, first.seen)
    expect(second.events.map((e) => [e.task, e.id, e.type])).toEqual([[TASK_ID, '2', 'memory']])
    expect(second.seen[TASK_ID].last).toBe(2)
  })

  it('ignores files that are not history files and survives a missing folder', () => {
    const { root } = setup()
    fs.mkdirSync(path.join(root, 'history'))
    fs.writeFileSync(path.join(root, 'history', 'notes.txt'), '{"id":"1"}')
    fs.writeFileSync(path.join(root, 'history', '.hidden.ndjson'), '{"id":"1","type":"created","at":"x"}\n')
    expect(readNewEvents(root, {}).events).toEqual([])
  })
})

describe('recordOutsideChanges', () => {
  it('baselines silently the first time', () => {
    const { root } = setup()
    const { state, events } = recordOutsideChanges(root, undefined)
    expect(events).toEqual([])
    expect(Object.keys(state.snapshot)).toEqual([TASK_ID, CHILD_ID])
    expect(fs.existsSync(path.join(root, 'history'))).toBe(false)
  })

  it('records what an agent changed directly in the files, under the claim holder', () => {
    const { root, swap } = setup()
    const { state } = recordOutsideChanges(root, undefined)
    swap(`tasks/${CHILD_ID}-retry-wrapper.md`, 'status: open\nclaimed_by:\nclaimed_at:', 'status: in progress\nclaimed_by: kimi/ak\nclaimed_at: 2026-10-06T10:00:00Z')
    const next = recordOutsideChanges(root, state)
    expect(brief(next.events)).toEqual([
      ['claimed', 'kimi/ak', { by: 'kimi/ak' }],
      ['changed', 'kimi/ak', { field: 'status', from: 'open', to: 'in progress' }],
    ])
    expect(readHistory(root, CHILD_ID)).toEqual(next.events)
    // Nothing more to say until something else changes.
    expect(recordOutsideChanges(root, next.state).events).toEqual([])
    expect(readHistory(root, CHILD_ID)).toHaveLength(2)
  })

  it('hands on the events the app already recorded without recording them again', () => {
    const { root } = setup()
    const { state } = recordOutsideChanges(root, undefined)
    claimTask(root, CHILD_ID, 'salman/sz', new Date('2026-10-06T10:00:00Z'), '2026-10-06')
    const next = recordOutsideChanges(root, state)
    expect(brief(next.events)).toEqual([
      ['claimed', 'salman/sz', { by: 'salman/sz' }],
      ['changed', 'salman/sz', { field: 'status', from: 'open', to: 'in progress' }],
    ])
    expect(readHistory(root, CHILD_ID)).toHaveLength(2)
    expect(recordOutsideChanges(root, next.state).events).toEqual([])
    expect(readHistory(root, CHILD_ID)).toHaveLength(2)
  })

  it('records an agent\'s change and the app\'s change made between two checks, each once', () => {
    const { root, swap } = setup()
    const { state } = recordOutsideChanges(root, undefined)
    swap(`tasks/${CHILD_ID}-retry-wrapper.md`, 'tags: [e2e, auth]', 'tags: [e2e]')
    const t = loadRegister(root).tasks.find((x) => x.id === TASK_ID)!
    updateTask(root, TASK_ID, { title: t.title, status: 'in review', tags: ['e2e', 'auth'], body: t.body, today: '2026-10-06', actor: 'salman/sz' })
    const next = recordOutsideChanges(root, state)
    expect(brief(next.events)).toEqual([
      ['changed', 'salman/sz', { field: 'status', from: 'in progress', to: 'in review' }],
      ['changed', 'unknown', { field: 'tags', from: ['e2e', 'auth'], to: ['e2e'] }],
    ])
    expect(readHistory(root, TASK_ID)).toHaveLength(1)
    expect(readHistory(root, CHILD_ID)).toHaveLength(1)
  })

  it('keeps the last good print of a half-written file, and reports it once it can be read again', () => {
    const { root, read, write } = setup()
    const { state } = recordOutsideChanges(root, undefined)
    const whole = read(TASK_FILE)
    write(TASK_FILE, '---\nid: T-2026')
    const half = recordOutsideChanges(root, state)
    expect(half.events).toEqual([])
    write(TASK_FILE, 'tags: [unclosed\n')
    expect(recordOutsideChanges(root, half.state).events).toEqual([])
    write(TASK_FILE, whole.replace('status: in progress', 'status: in review'))
    const done = recordOutsideChanges(root, half.state)
    expect(brief(done.events)).toEqual([['changed', 'codex/sz', { field: 'status', from: 'in progress', to: 'in review' }]])
  })

  it('throws RegisterNotFoundError when the folder has gone, leaving the state for later', () => {
    const { root, project } = setup()
    const { state } = recordOutsideChanges(root, undefined)
    fs.rmSync(project, { recursive: true })
    expect(() => recordOutsideChanges(root, state)).toThrow(RegisterNotFoundError)
  })
})

describe('describeEvent', () => {
  const say = (type: string, data: Record<string, unknown>, actor = 'claude-code/sz') =>
    describeEvent({ id: '1', at: '2026-10-06T10:00:00Z', actor, type: type as never, task: TASK_ID, data })

  it('puts each kind of event in plain words', () => {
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

  it('does not fall over on an event it does not know or one with no data', () => {
    expect(say('renamed', {})).toBe('renamed')
    expect(describeEvent({ id: '1', at: '', actor: 'x', type: 'changed', task: TASK_ID } as never)).toBe('card changed')
    expect(say('claimed', {}, 'kimi/ak')).toBe('kimi/ak took this card')
  })
})

describe('search', () => {
  it('finds text in sprints', () => {
    const { root } = setup()
    expect(search(loadRegister(root), 'board on files').map((h) => h.path)).toEqual([SPRINT_FILE])
  })
})

describe('a task whose ID cannot name a history file', () => {
  const BAD = '---\nid: T bad/1\ntitle: bad id\nstatus: open\ntags: []\nupdated: 2026-10-06\n---\nbody\n'

  it('does not stop the other tasks being recorded, and is recorded once', () => {
    const { root, write, swap } = setup()
    write('tasks/bad-id.md', BAD)
    const first = recordOutsideChanges(root, undefined)
    swap(TASK_FILE, 'status: in progress', 'status: in review')
    write('tasks/bad-id.md', BAD.replace('status: open', 'status: done'))
    const second = recordOutsideChanges(root, first.state)
    expect(brief(second.events)).toEqual([['changed', 'codex/sz', { field: 'status', from: 'in progress', to: 'in review' }]])
    expect(recordOutsideChanges(root, second.state).events).toEqual([])
  })

  it('can still be moved, and the move is not reported as an error after the file was written', () => {
    const { root, write, read } = setup()
    write('tasks/bad-id.md', BAD)
    moveTask(root, 'T bad/1', 'in progress', '2026-10-06')
    expect(read('tasks/bad-id.md')).toContain('status: in progress')
  })
})
