import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readHistory } from '../src/core/history'
import { loadRegister } from '../src/core/register'
import { diffSnapshots, recordChanges, takeSnapshot } from '../src/core/snapshot'
import {
  CHILD_FILE, CHILD_ID, MISTAKE_FILE, MISTAKE_ID, SPRINT_ID, TASK_FILE, TASK_ID, fixtureV3, makeProject,
} from './helpers'

// What an agent does: edit the files directly. Returns the changes that explain the edit.
function after(edit: (root: string, read: (rel: string) => string, write: (rel: string, text: string) => void) => void) {
  const { root } = makeProject(fixtureV3())
  const before = takeSnapshot(loadRegister(root))
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), text)
  }
  edit(root, read, write)
  return diffSnapshots(before, takeSnapshot(loadRegister(root)))
}
const swap = (rel: string, from: string | RegExp, to: string) =>
  after((_root, read, write) => write(rel, read(rel).replace(from, to)))

describe('takeSnapshot', () => {
  it('fingerprints every task: fields, body, memory, mistakes and children', () => {
    const snap = takeSnapshot(loadRegister(makeProject(fixtureV3()).root))
    expect(Object.keys(snap)).toEqual([TASK_ID, CHILD_ID])
    const print = snap[TASK_ID]
    expect(print.fields).toMatchObject({
      id: TASK_ID, status: 'in progress', claimed_by: 'codex/sz', tags: ['e2e', 'auth'], priority: 'high', sprint: SPRINT_ID,
    })
    expect(print.body).toMatch(/^[0-9a-f]{64}$/)
    expect(print.memory).toMatch(/^[0-9a-f]{64}$/)
    expect(print.mistakes).toEqual([{ id: MISTAKE_ID, status: 'active', hash: expect.stringMatching(/^[0-9a-f]{64}$/) }])
    expect(print.children).toEqual([CHILD_ID, `${TASK_ID}.2`])
    expect(snap[CHILD_ID]).toMatchObject({ memory: '', mistakes: [], children: [] })
    expect(snap[CHILD_ID].fields.parent).toBe(TASK_ID)
  })

  it('is the same for the same files, so nothing is reported', () => {
    expect(after(() => {})).toEqual([])
    // A new date or a refreshed claim time alone is not a change worth an event.
    expect(swap(TASK_FILE, 'updated: 2026-10-01', 'updated: 2026-10-06')).toEqual([])
    expect(swap(TASK_FILE, 'claimed_at: 2026-10-01T09:12:00Z', 'claimed_at: 2026-10-06T09:12:00Z')).toEqual([])
    // An empty optional field is the same as no field.
    expect(swap(CHILD_FILE, 'parent:', 'sprint:\npriority:\nparent:')).toEqual([])
  })
})

describe('diffSnapshots', () => {
  it('explains a status change', () => {
    expect(swap(TASK_FILE, 'status: in progress', 'status: in review')).toEqual([
      { task: TASK_ID, type: 'changed', actor: 'codex/sz', data: { field: 'status', from: 'in progress', to: 'in review' } },
    ])
  })

  it('reports one event per changed field, with lists as lists and unknown for an unclaimed task', () => {
    const edited = after((_root, read, write) => write(CHILD_FILE, read(CHILD_FILE)
      .replace('title: retry wrapper', 'title: Retry wrapper').replace('tags: [e2e, auth]', 'tags: [e2e]\npriority: low')))
    expect(edited).toEqual([
      { task: CHILD_ID, type: 'changed', actor: 'unknown', data: { field: 'title', from: 'retry wrapper', to: 'Retry wrapper' } },
      { task: CHILD_ID, type: 'changed', actor: 'unknown', data: { field: 'tags', from: ['e2e', 'auth'], to: ['e2e'] } },
      { task: CHILD_ID, type: 'changed', actor: 'unknown', data: { field: 'priority', from: '', to: 'low' } },
    ])
  })

  it('explains a claim, with the status change that came with it', () => {
    const claimed = after((_root, read, write) => write(CHILD_FILE, read(CHILD_FILE)
      .replace('status: open', 'status: in progress')
      .replace('claimed_by:', 'claimed_by: cursor/ak').replace('claimed_at:', 'claimed_at: 2026-10-06T10:00:00Z')))
    expect(claimed).toEqual([
      { task: CHILD_ID, type: 'claimed', actor: 'cursor/ak', data: { by: 'cursor/ak' } },
      { task: CHILD_ID, type: 'changed', actor: 'cursor/ak', data: { field: 'status', from: 'open', to: 'in progress' } },
    ])
  })

  it('explains a release, by the agent that held the claim', () => {
    const released = after((_root, read, write) => write(TASK_FILE, read(TASK_FILE)
      .replace('claimed_by: codex/sz', 'claimed_by:').replace(/claimed_at: .*/, 'claimed_at:')))
    expect(released).toEqual([{ task: TASK_ID, type: 'released', actor: 'codex/sz', data: { by: 'codex/sz' } }])
  })

  it('explains a claim taken over from another agent', () => {
    expect(swap(TASK_FILE, 'claimed_by: codex/sz', 'claimed_by: claude-code/sz')).toEqual([
      { task: TASK_ID, type: 'claimed', actor: 'claude-code/sz', data: { by: 'claude-code/sz', from: 'codex/sz' } },
    ])
  })

  it('explains a new inline child without calling it a change to the body', () => {
    expect(swap(TASK_FILE, /$/, `### ${TASK_ID}.3 — third\n`)).toEqual([
      { task: TASK_ID, type: 'child', actor: 'codex/sz', data: { child: `${TASK_ID}.3` } },
    ])
  })

  it('explains a new child with a file: created on the child, child on the parent', () => {
    const id = `${TASK_ID}.3`
    const added = after((_root, read, write) => {
      write(TASK_FILE, `${read(TASK_FILE)}### ${id} — third\n`)
      write(`tasks/${id}-third.md`, read(CHILD_FILE).replace(`id: ${CHILD_ID}`, `id: ${id}`).replace('title: retry wrapper', 'title: third'))
    })
    expect(added).toEqual([
      { task: TASK_ID, type: 'child', actor: 'codex/sz', data: { child: id } },
      { task: id, type: 'created', actor: 'unknown', data: { title: 'third', parent: TASK_ID } },
    ])
  })

  it('explains an inline child that is given a file as a new task, not a new child', () => {
    const id = `${TASK_ID}.2`
    const added = after((_root, read, write) => write(`tasks/${id}-tune.md`, read(CHILD_FILE)
      .replace(`id: ${CHILD_ID}`, `id: ${id}`).replace('claimed_by:', 'claimed_by: cursor/ak').replace('parent:', `sprint: ${SPRINT_ID}\nparent:`)))
    expect(added).toEqual([
      { task: id, type: 'created', actor: 'cursor/ak', data: { title: 'retry wrapper', parent: TASK_ID } },
      { task: id, type: 'claimed', actor: 'cursor/ak', data: { by: 'cursor/ak' } },
      { task: id, type: 'sprint', actor: 'cursor/ak', data: { from: '', to: SPRINT_ID } },
    ])
  })

  it('explains a memory write, and a first memory file', () => {
    const mem = `memory/${TASK_ID}.md`
    expect(swap(mem, 'Added a retry wrapper.', 'Added a retry wrapper. Tuned it.')).toEqual([
      { task: TASK_ID, type: 'memory', actor: 'codex/sz', data: { path: mem } },
    ])
    const own = `memory/${CHILD_ID}.md`
    const first = after((_root, _read, write) => write(own, `---\ntask: ${CHILD_ID}\nagent: codex\nupdated: 2026-10-06\ncommit:\n---\n## Done\n`))
    expect(first).toEqual([{ task: CHILD_ID, type: 'memory', actor: 'unknown', data: { path: own } }])
  })

  it('explains a new mistake, without a second event for the task listing it', () => {
    const rel = 'mistakes/M-20261006-sz-1-stale-cache.md'
    const added = after((_root, read, write) => {
      write(rel, read(MISTAKE_FILE).replace(`id: ${MISTAKE_ID}`, 'id: M-20261006-sz-1'))
      write(TASK_FILE, read(TASK_FILE).replace(`mistakes: [${MISTAKE_FILE}]`, `mistakes: [${MISTAKE_FILE}, ${rel}]`))
    })
    expect(added).toEqual([
      { task: TASK_ID, type: 'mistake', actor: 'codex/sz', data: { mistake: 'M-20261006-sz-1', status: 'active' } },
    ])
  })

  it('explains an edit to a mistake the task already had', () => {
    expect(swap(MISTAKE_FILE, 'status: active', 'status: promoted')).toEqual([
      { task: TASK_ID, type: 'mistake', actor: 'codex/sz', data: { mistake: MISTAKE_ID, status: 'promoted', edited: true } },
    ])
  })

  it('explains a sprint change, into a sprint and back to the backlog', () => {
    expect(swap(TASK_FILE, `sprint: ${SPRINT_ID}`, 'sprint: S-20261020-1')).toEqual([
      { task: TASK_ID, type: 'sprint', actor: 'codex/sz', data: { from: SPRINT_ID, to: 'S-20261020-1' } },
    ])
    expect(swap(TASK_FILE, `sprint: ${SPRINT_ID}\n`, '')).toEqual([
      { task: TASK_ID, type: 'sprint', actor: 'codex/sz', data: { from: SPRINT_ID, to: '' } },
    ])
  })

  it('explains a body-only change', () => {
    expect(swap(TASK_FILE, 'The login test passes 50 runs in a row.', 'The login test passes 100 runs in a row.')).toEqual([
      { task: TASK_ID, type: 'changed', actor: 'codex/sz', data: { body: true } },
    ])
  })

  it('explains a new task and says nothing about a file that went away', () => {
    const rel = 'tasks/T-20261006-sz-1-new.md'
    const made = after((_root, _read, write) => write(rel, '---\nid: T-20261006-sz-1\ntitle: New\nstatus: open\n---\n## Goal\n'))
    expect(made).toEqual([{ task: 'T-20261006-sz-1', type: 'created', actor: 'unknown', data: { title: 'New' } }])
    expect(after((root) => fs.rmSync(path.join(root, CHILD_FILE)))).toEqual([])
  })

  it('keeps the last good fingerprint of a task whose file cannot be read just now', () => {
    const { root } = makeProject(fixtureV3())
    const before = takeSnapshot(loadRegister(root))
    const good = fs.readFileSync(path.join(root, CHILD_FILE), 'utf8')
    fs.writeFileSync(path.join(root, CHILD_FILE), '---\nid: [half writ')
    expect(Object.keys(takeSnapshot(loadRegister(root)))).toEqual([TASK_ID])
    const during = takeSnapshot(loadRegister(root), before)
    expect(during).toEqual(before)
    fs.writeFileSync(path.join(root, CHILD_FILE), good.replace('status: open', 'status: blocked'))
    expect(diffSnapshots(during, takeSnapshot(loadRegister(root), during)).map((c) => [c.task, c.type])).toEqual([[CHILD_ID, 'changed']])
  })
})

describe('recordChanges', () => {
  it('appends each change to its task\'s history, with the given actor in place of the guessed one', () => {
    const { root } = makeProject(fixtureV3())
    const changes = [
      { task: TASK_ID, type: 'changed' as const, actor: 'codex/sz', data: { body: true } },
      { task: CHILD_ID, type: 'claimed' as const, actor: 'unknown', data: { by: 'cursor/ak' } },
    ]
    const at = new Date('2026-10-06T10:00:00Z')
    expect(recordChanges(root, changes, { at }).map((e) => [e.task, e.id, e.actor, e.at])).toEqual([
      [TASK_ID, '1', 'codex/sz', '2026-10-06T10:00:00Z'],
      [CHILD_ID, '1', 'unknown', '2026-10-06T10:00:00Z'],
    ])
    recordChanges(root, changes, { actor: 'salman/sz' })
    expect(readHistory(root, TASK_ID).map((e) => [e.id, e.actor, e.type, e.data])).toEqual([
      ['1', 'codex/sz', 'changed', { body: true }],
      ['2', 'salman/sz', 'changed', { body: true }],
    ])
    expect(readHistory(root, CHILD_ID)[1]).toMatchObject({ id: '2', actor: 'salman/sz', type: 'claimed', data: { by: 'cursor/ak' } })
  })
})
