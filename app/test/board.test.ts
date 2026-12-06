import { describe, expect, it } from 'vitest'
import { BOARD_STAGES, buildBoard, compareCards, stageCounts, subtaskProgress } from '../src/core/board'
import { type Entry, effectiveSprint, loadRegister } from '../src/core/register'
import { BACKENDS, type Backend, CHILD_FILE, CHILD_ID, HEADER, SPRINT_ID, TASK_FILE, TASK_ID, fixtureV3, makeFx } from './helpers'

const OTHER_ID = 'T-20261002-sz-1'
const OTHER_FILE = `tasks/${OTHER_ID}-other.md`
const task = (id: string, fields: string) => `---\nid: ${id}\ntitle: ${id} title\n${fields}\n---\n## Goal\n`

const setupOn = (backend: Backend) => async (extra: Record<string, string> = {}, change: (f: Record<string, string>) => void = () => {}) => {
  const f = { ...fixtureV3(), [OTHER_FILE]: task(OTHER_ID, 'status: open\ntags: [api]\nupdated: 2026-10-02'), ...extra }
  change(f)
  const fx = makeFx(backend, f)
  return { fx, reg: await loadRegister(fx.files) }
}
const byId = (reg: { tasks: Entry[] }, id: string) => reg.tasks.find((t) => t.id === id)!
const ids = (reg: Awaited<ReturnType<typeof loadRegister>>, stage: string, filter = {}) =>
  buildBoard(reg, filter).columns.find((c) => c.stage === stage)!.cards.map((c) => c.task.id)

describe.each(BACKENDS)('the board on %s', (backend) => {
const setup = setupOn(backend)

describe('effectiveSprint', () => {
  it('is the task\'s own sprint, or its parent\'s for a subtask with none', async () => {
    const { reg } = await setup()
    expect(effectiveSprint(reg, byId(reg, TASK_ID))).toBe(SPRINT_ID)
    expect(effectiveSprint(reg, byId(reg, CHILD_ID))).toBe(SPRINT_ID)
    expect(effectiveSprint(reg, byId(reg, OTHER_ID))).toBe('')
  })

  it('keeps a subtask\'s own sprint and writes nothing', async () => {
    const { fx, reg } = await setup({}, (f) => {
      f[CHILD_FILE] = f[CHILD_FILE].replace('status: open', 'status: open\nsprint: S-20261020-1')
    })
    expect(effectiveSprint(reg, byId(reg, CHILD_ID))).toBe('S-20261020-1')
    expect(await fx.read(TASK_FILE)).toBe(fixtureV3()[TASK_FILE])
  })
})

describe('buildBoard', () => {
  it('has a column per stage in order, and hides dropped unless asked', async () => {
    const { reg } = await setup({ 'tasks/T-20261002-sz-2-gone.md': task('T-20261002-sz-2', 'status: dropped\nupdated: 2026-10-02') })
    expect(buildBoard(reg).columns.map((c) => c.stage)).toEqual(['open', 'in progress', 'in review', 'blocked', 'done'])
    expect(BOARD_STAGES).toEqual(['open', 'in progress', 'in review', 'blocked', 'done'])
    const withDropped = buildBoard(reg, { dropped: true })
    expect(withDropped.columns.map((c) => c.stage)).toEqual([...BOARD_STAGES, 'dropped'])
    expect(withDropped.columns[5].cards.map((c) => c.task.id)).toEqual(['T-20261002-sz-2'])
  })

  it('places a card by its own status, with subtasks as cards of their own', async () => {
    const { reg } = await setup()
    expect(ids(reg, 'in progress')).toEqual([TASK_ID])
    expect(ids(reg, 'open')).toEqual([OTHER_ID, CHILD_ID])
    expect(ids(reg, 'open', { subtasks: false })).toEqual([OTHER_ID])
  })

  it('places a subtask of a blocked parent in the blocked column, marked, with its own status kept', async () => {
    const { reg } = await setup({}, (f) => {
      f[TASK_FILE] = f[TASK_FILE].replace('status: in progress', 'status: blocked')
    })
    const blocked = buildBoard(reg).columns.find((c) => c.stage === 'blocked')!.cards
    expect(blocked.map((c) => [c.task.id, c.byParent, c.status])).toEqual([[TASK_ID, false, 'blocked'], [CHILD_ID, true, 'open']])
    expect(ids(reg, 'open')).toEqual([OTHER_ID])
  })

  it('orders a column by priority, then by the most recent update', async () => {
    const { reg } = await setup({
      'tasks/T-a.md': task('T-a', 'status: open\npriority: low\nupdated: 2026-10-09'),
      'tasks/T-b.md': task('T-b', 'status: open\npriority: high\nupdated: 2026-10-01'),
      'tasks/T-c.md': task('T-c', 'status: open\nupdated: 2026-10-05'),
      'tasks/T-d.md': task('T-d', 'status: open\npriority: high\nupdated: 2026-10-03'),
    })
    expect(ids(reg, 'open')).toEqual(['T-d', 'T-b', 'T-c', OTHER_ID, CHILD_ID, 'T-a'])
    expect([byId(reg, 'T-a'), byId(reg, 'T-d')].sort(compareCards).map((t) => t.id)).toEqual(['T-d', 'T-a'])
  })

  it('filters by sprint, backlog, tag and holder; a subtask follows its parent\'s sprint', async () => {
    const { reg } = await setup()
    const all = (filter: object) => buildBoard(reg, filter).columns.flatMap((c) => c.cards.map((x) => x.task.id)).sort()
    expect(all({ sprint: SPRINT_ID })).toEqual([TASK_ID, CHILD_ID])
    expect(all({ sprint: 'backlog' })).toEqual([OTHER_ID])
    expect(all({ tag: 'api' })).toEqual([OTHER_ID])
    expect(all({ holder: 'codex/sz' })).toEqual([TASK_ID])
    expect(all({ sprint: SPRINT_ID, subtasks: false })).toEqual([TASK_ID])
    expect(all({})).toHaveLength(3)
  })

  it('gives each card its effective sprint and its subtask progress', async () => {
    const { reg } = await setup({
      [`tasks/${TASK_ID}.3-x.md`]: task(`${TASK_ID}.3`, `parent: ${TASK_ID}\nstatus: done\nupdated: 2026-10-02`),
      [`tasks/${TASK_ID}.4-y.md`]: task(`${TASK_ID}.4`, `parent: ${TASK_ID}\nstatus: blocked\nupdated: 2026-10-02`),
      [`tasks/${TASK_ID}.5-z.md`]: task(`${TASK_ID}.5`, `parent: ${TASK_ID}\nstatus: dropped\nupdated: 2026-10-02`),
    })
    const card = buildBoard(reg).columns[1].cards[0]
    expect(card.task.id).toBe(TASK_ID)
    expect(card.sprint).toBe(SPRINT_ID)
    // The dropped subtask is left out of the count; the inline child has no status and is not counted.
    expect(card.progress).toEqual({ done: 1, total: 3, blocked: 1 })
    expect(subtaskProgress(reg, byId(reg, OTHER_ID))).toBeUndefined()
    expect(buildBoard(reg).columns[0].cards.find((c) => c.task.id === CHILD_ID)!.sprint).toBe(SPRINT_ID)
  })

  it('lists tasks that have no place on the board instead of losing them', async () => {
    const { reg } = await setup({
      'tasks/T-bad.md': 'no front matter',
      'tasks/T-odd.md': task('T-odd', 'status: waiting\nupdated: 2026-10-02'),
    })
    const board = buildBoard(reg)
    expect(board.off.map((t) => t.id).sort()).toEqual(['T-bad', 'T-odd'])
    expect(board.columns.flatMap((c) => c.cards)).toHaveLength(3)
  })
})

describe('stageCounts', () => {
  it('counts tasks per stage by effective status', async () => {
    const { reg } = await setup({}, (f) => {
      f[TASK_FILE] = f[TASK_FILE].replace('status: in progress', 'status: blocked')
      f['tasks/index'] = HEADER
    })
    expect(stageCounts(reg, reg.tasks)).toEqual({ open: 1, 'in progress': 0, 'in review': 0, blocked: 2, done: 0, dropped: 0 })
  })
})
})
