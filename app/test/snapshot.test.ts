import { describe, expect, it } from 'vitest'
import { readHistory } from '../src/core/history'
import { loadRegister } from '../src/core/register'
import { diffSnapshots, recordChanges, takeSnapshot } from '../src/core/snapshot'
import {
  BACKENDS, type Backend, CHILD_FILE, CHILD_ID, type Fx, MISTAKE_FILE, MISTAKE_ID, SPRINT_ID, TASK_FILE, TASK_ID, fixtureV3, makeFx,
} from './helpers'

type Read = (rel: string) => string
type Write = (rel: string, text: string) => void

// What an agent does: edit the files directly. `read` gives a file as the fixture has it, or as the edit last wrote it.
// Returns the changes that explain the edit.
const afterOn = (backend: Backend) => async (edit: (fx: Fx, read: Read, write: Write) => void | Promise<void>) => {
  const fx = makeFx(backend, fixtureV3())
  const before = takeSnapshot(await loadRegister(fx.files))
  const content = fixtureV3()
  const writes: [string, string][] = []
  const read: Read = (rel) => content[rel]
  const write: Write = (rel, text) => {
    content[rel] = text
    writes.push([rel, text])
  }
  await edit(fx, read, write)
  for (const [rel, text] of writes) await fx.put(rel, text)
  return diffSnapshots(before, takeSnapshot(await loadRegister(fx.files)))
}

describe.each(BACKENDS)('snapshots on %s', (backend) => {
const after = afterOn(backend)
const swap = (rel: string, from: string | RegExp, to: string) =>
  after((_fx, read, write) => write(rel, read(rel).replace(from, to)))

describe('takeSnapshot', () => {
  it('fingerprints every task: fields, body, memory, mistakes and children', async () => {
    const snap = takeSnapshot(await loadRegister(makeFx(backend, fixtureV3()).files))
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

  it('is the same for the same files, so nothing is reported', async () => {
    expect(await after(() => {})).toEqual([])
    // A new date or a refreshed claim time alone is not a change worth an event.
    expect(await swap(TASK_FILE, 'updated: 2026-10-01', 'updated: 2026-10-06')).toEqual([])
    expect(await swap(TASK_FILE, 'claimed_at: 2026-10-01T09:12:00Z', 'claimed_at: 2026-10-06T09:12:00Z')).toEqual([])
    // An empty optional field is the same as no field.
    expect(await swap(CHILD_FILE, 'parent:', 'sprint:\npriority:\nparent:')).toEqual([])
  })
})

describe('diffSnapshots', () => {
  it('explains a status change', async () => {
    expect(await swap(TASK_FILE, 'status: in progress', 'status: in review')).toEqual([
      { task: TASK_ID, type: 'changed', actor: 'codex/sz', data: { field: 'status', from: 'in progress', to: 'in review' } },
    ])
  })

  it('reports one event per changed field, with lists as lists and unknown for an unclaimed task', async () => {
    const edited = await after((_fx, read, write) => write(CHILD_FILE, read(CHILD_FILE)
      .replace('title: retry wrapper', 'title: Retry wrapper').replace('tags: [e2e, auth]', 'tags: [e2e]\npriority: low')))
    expect(edited).toEqual([
      { task: CHILD_ID, type: 'changed', actor: 'unknown', data: { field: 'title', from: 'retry wrapper', to: 'Retry wrapper' } },
      { task: CHILD_ID, type: 'changed', actor: 'unknown', data: { field: 'tags', from: ['e2e', 'auth'], to: ['e2e'] } },
      { task: CHILD_ID, type: 'changed', actor: 'unknown', data: { field: 'priority', from: '', to: 'low' } },
    ])
  })

  it('explains a claim, with the status change that came with it', async () => {
    const claimed = await after((_fx, read, write) => write(CHILD_FILE, read(CHILD_FILE)
      .replace('status: open', 'status: in progress')
      .replace('claimed_by:', 'claimed_by: cursor/ak').replace('claimed_at:', 'claimed_at: 2026-10-06T10:00:00Z')))
    expect(claimed).toEqual([
      { task: CHILD_ID, type: 'claimed', actor: 'cursor/ak', data: { by: 'cursor/ak' } },
      { task: CHILD_ID, type: 'changed', actor: 'cursor/ak', data: { field: 'status', from: 'open', to: 'in progress' } },
    ])
  })

  it('explains a release, by the agent that held the claim', async () => {
    const released = await after((_fx, read, write) => write(TASK_FILE, read(TASK_FILE)
      .replace('claimed_by: codex/sz', 'claimed_by:').replace(/claimed_at: .*/, 'claimed_at:')))
    expect(released).toEqual([{ task: TASK_ID, type: 'released', actor: 'codex/sz', data: { by: 'codex/sz' } }])
  })

  it('explains a claim taken over from another agent', async () => {
    expect(await swap(TASK_FILE, 'claimed_by: codex/sz', 'claimed_by: claude-code/sz')).toEqual([
      { task: TASK_ID, type: 'claimed', actor: 'claude-code/sz', data: { by: 'claude-code/sz', from: 'codex/sz' } },
    ])
  })

  it('explains a new inline child without calling it a change to the body', async () => {
    expect(await swap(TASK_FILE, /$/, `### ${TASK_ID}.3 — third\n`)).toEqual([
      { task: TASK_ID, type: 'child', actor: 'codex/sz', data: { child: `${TASK_ID}.3` } },
    ])
  })

  it('explains a new child with a file: created on the child, child on the parent', async () => {
    const id = `${TASK_ID}.3`
    const added = await after((_fx, read, write) => {
      write(TASK_FILE, `${read(TASK_FILE)}### ${id} — third\n`)
      write(`tasks/${id}-third.md`, read(CHILD_FILE).replace(`id: ${CHILD_ID}`, `id: ${id}`).replace('title: retry wrapper', 'title: third'))
    })
    expect(added).toEqual([
      { task: TASK_ID, type: 'child', actor: 'codex/sz', data: { child: id } },
      { task: id, type: 'created', actor: 'unknown', data: { title: 'third', parent: TASK_ID } },
    ])
  })

  it('explains an inline child that is given a file as a new task, not a new child', async () => {
    const id = `${TASK_ID}.2`
    const added = await after((_fx, read, write) => write(`tasks/${id}-tune.md`, read(CHILD_FILE)
      .replace(`id: ${CHILD_ID}`, `id: ${id}`).replace('claimed_by:', 'claimed_by: cursor/ak').replace('parent:', `sprint: ${SPRINT_ID}\nparent:`)))
    expect(added).toEqual([
      { task: id, type: 'created', actor: 'cursor/ak', data: { title: 'retry wrapper', parent: TASK_ID } },
      { task: id, type: 'claimed', actor: 'cursor/ak', data: { by: 'cursor/ak' } },
      { task: id, type: 'sprint', actor: 'cursor/ak', data: { from: '', to: SPRINT_ID } },
    ])
  })

  it('explains a memory write, and a first memory file', async () => {
    const mem = `memory/${TASK_ID}.md`
    expect(await swap(mem, 'Added a retry wrapper.', 'Added a retry wrapper. Tuned it.')).toEqual([
      { task: TASK_ID, type: 'memory', actor: 'codex/sz', data: { path: mem } },
    ])
    const own = `memory/${CHILD_ID}.md`
    const first = await after((_fx, _read, write) => write(own, `---\ntask: ${CHILD_ID}\nagent: codex\nupdated: 2026-10-06\ncommit:\n---\n## Done\n`))
    expect(first).toEqual([{ task: CHILD_ID, type: 'memory', actor: 'unknown', data: { path: own } }])
  })

  it('explains a new mistake, without a second event for the task listing it', async () => {
    const rel = 'mistakes/M-20261006-sz-1-stale-cache.md'
    const added = await after((_fx, read, write) => {
      write(rel, read(MISTAKE_FILE).replace(`id: ${MISTAKE_ID}`, 'id: M-20261006-sz-1'))
      write(TASK_FILE, read(TASK_FILE).replace(`mistakes: [${MISTAKE_FILE}]`, `mistakes: [${MISTAKE_FILE}, ${rel}]`))
    })
    expect(added).toEqual([
      { task: TASK_ID, type: 'mistake', actor: 'codex/sz', data: { mistake: 'M-20261006-sz-1', status: 'active' } },
    ])
  })

  it('says nothing when a task starts listing a learning', async () => {
    const added = await after((_fx, read, write) => {
      write(TASK_FILE, read(TASK_FILE).replace(/\n---\n/, '\nlearnings: [learnings/L-20261206-sz-1-x.md]\n---\n'))
    })
    expect(added).toEqual([])
  })

  it('explains an edit to a mistake the task already had', async () => {
    expect(await swap(MISTAKE_FILE, 'status: active', 'status: promoted')).toEqual([
      { task: TASK_ID, type: 'mistake', actor: 'codex/sz', data: { mistake: MISTAKE_ID, status: 'promoted', edited: true } },
    ])
  })

  it('explains a sprint change, into a sprint and back to the backlog', async () => {
    expect(await swap(TASK_FILE, `sprint: ${SPRINT_ID}`, 'sprint: S-20261020-1')).toEqual([
      { task: TASK_ID, type: 'sprint', actor: 'codex/sz', data: { from: SPRINT_ID, to: 'S-20261020-1' } },
    ])
    expect(await swap(TASK_FILE, `sprint: ${SPRINT_ID}\n`, '')).toEqual([
      { task: TASK_ID, type: 'sprint', actor: 'codex/sz', data: { from: SPRINT_ID, to: '' } },
    ])
  })

  it('explains a body-only change', async () => {
    expect(await swap(TASK_FILE, 'The login test passes 50 runs in a row.', 'The login test passes 100 runs in a row.')).toEqual([
      { task: TASK_ID, type: 'changed', actor: 'codex/sz', data: { body: true } },
    ])
  })

  it('explains a new task and says nothing about a file that went away', async () => {
    const rel = 'tasks/T-20261006-sz-1-new.md'
    const made = await after((_fx, _read, write) => write(rel, '---\nid: T-20261006-sz-1\ntitle: New\nstatus: open\n---\n## Goal\n'))
    expect(made).toEqual([{ task: 'T-20261006-sz-1', type: 'created', actor: 'unknown', data: { title: 'New' } }])
    expect(await after((fx) => fx.remove(CHILD_FILE))).toEqual([])
  })

  it('keeps the last good fingerprint of a task whose file cannot be read just now', async () => {
    const fx = makeFx(backend, fixtureV3())
    const before = takeSnapshot(await loadRegister(fx.files))
    const good = await fx.read(CHILD_FILE)
    await fx.put(CHILD_FILE, '---\nid: [half writ')
    expect(Object.keys(takeSnapshot(await loadRegister(fx.files)))).toEqual([TASK_ID])
    const during = takeSnapshot(await loadRegister(fx.files), before)
    expect(during).toEqual(before)
    await fx.put(CHILD_FILE, good.replace('status: open', 'status: blocked'))
    expect(diffSnapshots(during, takeSnapshot(await loadRegister(fx.files), during)).map((c) => [c.task, c.type])).toEqual([[CHILD_ID, 'changed']])
  })
})

describe('recordChanges', () => {
  it('appends each change to its task\'s history, with the given actor in place of the guessed one', async () => {
    const fx = makeFx(backend, fixtureV3())
    const changes = [
      { task: TASK_ID, type: 'changed' as const, actor: 'codex/sz', data: { body: true } },
      { task: CHILD_ID, type: 'claimed' as const, actor: 'unknown', data: { by: 'cursor/ak' } },
    ]
    const at = new Date('2026-10-06T10:00:00Z')
    expect((await recordChanges(fx.files, changes, { at })).map((e) => [e.task, e.id, e.actor, e.at])).toEqual([
      [TASK_ID, '1', 'codex/sz', '2026-10-06T10:00:00Z'],
      [CHILD_ID, '1', 'unknown', '2026-10-06T10:00:00Z'],
    ])
    await recordChanges(fx.files, changes, { actor: 'salman/sz' })
    expect((await readHistory(fx.files, TASK_ID)).map((e) => [e.id, e.actor, e.type, e.data])).toEqual([
      ['1', 'codex/sz', 'changed', { body: true }],
      ['2', 'salman/sz', 'changed', { body: true }],
    ])
    expect((await readHistory(fx.files, CHILD_ID))[1]).toMatchObject({ id: '2', actor: 'salman/sz', type: 'claimed', data: { by: 'cursor/ak' } })
  })
})
})
