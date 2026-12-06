// Core's card helpers: which card a path is, whether a card can be taken, which is next, which rules apply, and
// keeping index lines in step with files. The ones that read or write a register run on every place one can be kept.
import { describe, expect, it } from 'vitest'
import {
  CardRefusal, checkEntryText, checkTake, classifyPath, learningNameParts, pickNext, refreshIndexFor, rulesFor, taskNameParts,
} from '../src/core/cards'
import { loadRegister } from '../src/core/register'
import { CONTENTS_HEADER, INDEX_HEADER } from '../src/core/write'
import { BACKENDS, HEADER, makeFx } from './helpers'
import { learningFile, memoryFile, mistakeFile, register, sprintFile, taskPath } from './cards-helpers'

const id = (n: number | string) => `T-20261001-sz-${n}`
const NOW = new Date('2026-10-08T10:00:00Z')

describe('classifyPath', () => {
  it('says what a register path is', () => {
    const k = (p: string) => classifyPath(p).kind
    expect(k('tasks/T-1-x.md')).toBe('task')
    expect(k('memory/T-1.md')).toBe('memory')
    expect(k('mistakes/M-1-x.md')).toBe('mistake')
    expect(k('sprints/S-1-x.md')).toBe('sprint')
    expect(k('artifacts/T-1/report.md')).toBe('artifact')
    expect(k('artifacts/loose.bin')).toBe('artifact')
    for (const f of ['tasks', 'memory', 'mistakes', 'artifacts', 'sprints', 'learnings']) expect(k(`${f}/index`)).toBe('index')
    expect(k('learnings/L-20261206-sz-1-tokens.md')).toBe('learning')
    expect(classifyPath('learnings/L-20261206-sz-1-tokens.md').name).toBe('L-20261206-sz-1-tokens')
    // The contents page: generated, and in no folder.
    expect(classifyPath('index')).toEqual({ kind: 'index' })
    for (const p of ['learnings/sub/x.md', 'learnings/x.txt', 'learnings/.hidden.md', 'learnings', 'index/x', 'notes.md', 'index.md']) expect(k(p), p).toBe('other')
    expect(k('history/T-1.ndjson')).toBe('history')
    for (const p of ['README.md', 'tasks/x.txt', 'tasks/.md', 'tasks/sub/x.md', 'artifacts', 'tasks', 'other/x.md', 'tasks/.hidden.md', 'artifacts/.x']) expect(k(p), p).toBe('other')
    expect(classifyPath('memory/T-1.md').name).toBe('T-1')
  })

  it('reads a learning ID from a file name', () => {
    expect(learningNameParts('L-20261206-sz-1-tokens')).toEqual({ id: 'L-20261206-sz-1', code: 'sz' })
    expect(learningNameParts('L-20261206-ab12-34')).toEqual({ id: 'L-20261206-ab12-34', code: 'ab12' })
    for (const bad of ['M-20261206-sz-1-x', 'L-2026-sz-1', 'L-20261206-SZ-1', 'L-20261206-sz', 'L-20261206-sz-1x', 'tokens']) expect(learningNameParts(bad), bad).toBeUndefined()
  })

  it('reads a task ID from a file name', () => {
    expect(taskNameParts('T-20261001-sz-1-fix-login')).toEqual({ id: 'T-20261001-sz-1', code: 'sz' })
    expect(taskNameParts('T-20261001-sz-12')).toEqual({ id: 'T-20261001-sz-12', code: 'sz' })
    expect(taskNameParts('T-20261001-ab12-3.4-sub')).toEqual({ id: 'T-20261001-ab12-3.4', code: 'ab12', parent: 'T-20261001-ab12-3' })
    for (const bad of ['fix-login', 'T-2026-sz-1', 'T-20261001-sz', 'T-20261001-SZ-1', 'T-20261001-sz-1.2.3x']) expect(taskNameParts(bad), bad).toBeUndefined()
  })
})

describe('checkEntryText', () => {
  it('accepts a good entry and says what is wrong with a bad one', () => {
    const good = checkEntryText('task', `---\nid: a\ntitle: t\nstatus: open\n---\nbody\n`)
    expect(good).toMatchObject({ ok: true, body: 'body\n' })
    const bad = (kind: 'task' | 'memory' | 'mistake' | 'sprint', raw: string) => (checkEntryText(kind, raw) as { reason: string }).reason
    expect(bad('task', 'x')).toMatch(/no front matter/)
    expect(bad('task', '---\nid: [\n---\n')).toMatch(/cannot be parsed/)
    expect(bad('task', '---\nid: a\n---\n')).toMatch(/missing required field: title, status/)
    expect(bad('task', '---\nid: a\ntitle: t\nstatus: soon\n---\n')).toMatch(/unknown status: soon/)
    expect(bad('memory', '---\nagent: x\n---\n')).toMatch(/missing required field: task/)
    expect(bad('mistake', '---\nid: m\ntask: t\nstatus: odd\n---\n')).toMatch(/unknown status/)
    expect(bad('sprint', '---\nid: s\nname: n\nstatus: odd\n---\n')).toMatch(/unknown status/)
    expect(checkEntryText('mistake', '---\nid: m\ntask: t\n---\n').ok).toBe(true)
    expect(checkEntryText('learning', learningFile('L-20261206-sz-1', 'T-1', ['auth'])).ok).toBe(true)
    expect(checkEntryText('learning', '---\nid: L-1\n---\n')).toEqual({ ok: false, reason: 'missing required field: task' })
    // A learning has no status, and one that is there is not judged.
    expect(checkEntryText('learning', '---\nid: L-1\ntask: t\nstatus: odd\n---\n').ok).toBe(true)
  })
})

describe.each(BACKENDS)('card decisions over a register (%s)', (backend) => {
  const make = async (cards: Parameters<typeof register>[0], extra: Record<string, string> = {}) => {
    const fx = makeFx(backend, register(cards, extra))
    return { fx, reg: await loadRegister(fx.files) }
  }

  it('checkTake says why a card cannot be taken', async () => {
    const { reg } = await make([
      { id: id(1), by: 'x/ak', at: '2026-10-08T09:00:00Z' }, { id: id(2), status: 'done' }, { id: id(3), status: 'blocked' },
      { id: `${id(3)}.1`, parent: id(3) }, { id: id(4) },
    ])
    const code = (cid: string, who = 'me/sz') => { try { checkTake(reg, cid, who, NOW); return 'ok' } catch (e) { return (e as CardRefusal).code } }
    expect(code(id(1))).toBe('held')
    expect(code(id(1), 'x/ak')).toBe('ok')
    expect(code(id(2))).toBe('finished')
    expect(code(`${id(3)}.1`)).toBe('blocked_by_parent')
    expect(code(id(3))).toBe('ok') // a blocked card is not blocked through a parent
    expect(code(id(4))).toBe('ok')
    expect(code(id(9))).toBe('card_not_found')
  })

  it('pickNext follows the active sprint, then the backlog, in board order', async () => {
    const { reg } = await make([
      { id: id(1) }, { id: id(2), sprint: 'S-1' }, { id: id(3), sprint: 'S-1', priority: 'high' }, { id: id(4), by: 'x/ak', at: '2026-10-08T09:30:00Z', sprint: 'S-1' },
    ], { 'sprints/S-1-a.md': sprintFile('S-1') })
    expect(pickNext(reg, { who: 'me/sz', now: NOW })?.id).toBe(id(3))
    expect(pickNext(reg, { who: 'me/sz', now: NOW, sprint: 'backlog' })?.id).toBe(id(1))
    expect(pickNext(reg, { who: 'me/sz', now: NOW, tags: ['none'] })).toBeUndefined()
  })

  it('rulesFor returns the active rules whose tags match, ignoring case', async () => {
    const { reg } = await make([{ id: id(1), tags: ['Auth'] }], {
      'mistakes/M-1-a.md': mistakeFile('M-1', id(1), ['auth']),
      'mistakes/M-2-a.md': mistakeFile('M-2', id(1), ['auth'], 'promoted'),
      'mistakes/M-3-a.md': mistakeFile('M-3', id(1), ['db']),
    })
    expect(rulesFor(reg, reg.tasks[0]!).map((r) => r.id)).toEqual(['M-1'])
  })

  it('refreshIndexFor brings lines up to date, removes the lines of missing files, and writes nothing when they are right', async () => {
    const { fx } = await make([{ id: id(1), memory: true }])
    // an agent edits the task and adds a memory file and an artifact without touching any index
    await fx.put(taskPath(id(1), 'card'), (await fx.read(taskPath(id(1), 'card'))).replace('status: open', 'status: in review').replace('claimed_by: ', 'claimed_by: x/sz'))
    await fx.put(`memory/${id(2)}.md`, memoryFile(id(2)))
    await fx.put(`artifacts/${id(1)}/r.md`, '# r')
    const paths = [taskPath(id(1), 'card'), `memory/${id(2)}.md`, `artifacts/${id(1)}/r.md`, 'tasks/gone.md']
    await refreshIndexFor(fx.files, paths, '2026-10-08')
    expect(await fx.read('tasks/index')).toContain(`${id(1)} | Card ${id(1)} | in review (x/sz) | 2026-10-01 | ${taskPath(id(1), 'card')}`)
    expect(await fx.read('artifacts/index')).toContain(`${id(1)} | r.md | file | 2026-10-08 | artifacts/${id(1)}/r.md`)
    // a memory file for a task that is not there has no title to show: the ID stands in
    expect(await fx.read('memory/index')).toContain(`${id(2)} | ${id(2)} | claude-code | 2026-10-01 | memory/${id(2)}.md`)
    const before = { tasks: await fx.read('tasks/index'), art: await fx.read('artifacts/index'), mem: await fx.read('memory/index') }
    const rev = fx.files.revisions ? await fx.files.currentRev() : 0
    await refreshIndexFor(fx.files, paths, '2026-10-09')
    expect({ tasks: await fx.read('tasks/index'), art: await fx.read('artifacts/index'), mem: await fx.read('memory/index') }).toEqual(before)
    if (fx.files.revisions) expect(await fx.files.currentRev()).toBe(rev)
    // removing the files removes their lines
    await fx.remove(`artifacts/${id(1)}/r.md`)
    await fx.remove(`memory/${id(2)}.md`)
    await refreshIndexFor(fx.files, [`artifacts/${id(1)}/r.md`, `memory/${id(2)}.md`], '2026-10-09')
    expect(await fx.read('artifacts/index')).toBe(HEADER)
    expect(await fx.read('memory/index')).not.toContain(id(2))
  })

  describe('refreshIndexFor and learnings', () => {
    const [A, B, C] = ['L-20261206-sz-1', 'L-20261210-ak-1', 'L-20261211-sz-1']
    const pA = `learnings/${A}-tokens.md`, pB = `learnings/${B}-tokens.md`, pC = `learnings/${C}-node.md`
    const lineA = (status: string) => `- ${A} | Tokens rotate hourly. | ${status} | 2026-12-06 | ${pA}\n`
    const lineB = `- ${B} | Tokens rotate every 15 minutes. | active [auth] supersedes ${A} | 2026-12-10 | ${pB}\n`

    it('writes a learning line, marks the one it supersedes, and keeps the contents page topics', async () => {
      const { fx } = await make([{ id: id(1) }])
      await fx.put(pA, learningFile(A, id(1), ['auth', 'tokens'], 'Tokens rotate hourly.'))
      await refreshIndexFor(fx.files, [pA], '2026-12-06')
      expect(await fx.read('learnings/index')).toBe(INDEX_HEADER + lineA('active [auth, tokens]'))
      expect(await fx.read('index')).toBe(CONTENTS_HEADER + '- auth\n')

      // B supersedes A. Only B's path is passed: A's line still becomes right.
      await fx.put(pB, learningFile(B, id(1), ['auth'], 'Tokens rotate every 15 minutes.', [A], '2026-12-10'))
      await refreshIndexFor(fx.files, [pB], '2026-12-10')
      expect(await fx.read('learnings/index')).toBe(INDEX_HEADER + lineA('superseded [auth, tokens]') + lineB)
      expect(await fx.read(pA)).toBe(learningFile(A, id(1), ['auth', 'tokens'], 'Tokens rotate hourly.'))

      // Nothing changed: nothing is written.
      const rev = fx.files.revisions ? await fx.files.currentRev() : 0
      await refreshIndexFor(fx.files, [pA, pB], '2026-12-31')
      if (fx.files.revisions) expect(await fx.files.currentRev()).toBe(rev)
      expect(await fx.read('learnings/index')).toBe(INDEX_HEADER + lineA('superseded [auth, tokens]') + lineB)

      // B is deleted: its line goes and A is active again.
      await fx.remove(pB)
      await refreshIndexFor(fx.files, [pB], '2026-12-11')
      expect(await fx.read('learnings/index')).toBe(INDEX_HEADER + lineA('active [auth, tokens]'))
      expect(await fx.read('index')).toBe(CONTENTS_HEADER + '- auth\n')

      // A is deleted too: the index is empty and so are the topics.
      await fx.remove(pA)
      await refreshIndexFor(fx.files, [pA], '2026-12-11')
      expect(await fx.read('learnings/index')).toBe(INDEX_HEADER)
      expect(await fx.read('index')).toBe(CONTENTS_HEADER)
    })

    it('a learning with no tags gets "active []" and no topic; supersedes written as one value is one ID', async () => {
      const { fx } = await make([{ id: id(1) }])
      await fx.put(pC, learningFile(C, id(1), [], 'The build needs Node 20.', A, '2026-12-11'))
      await refreshIndexFor(fx.files, [pC], '2026-12-11')
      expect(await fx.read('learnings/index')).toBe(INDEX_HEADER + `- ${C} | The build needs Node 20. | active [] supersedes ${A} | 2026-12-11 | ${pC}\n`)
      expect(await fx.read('index')).toBe(CONTENTS_HEADER)
    })

    it('a learning with no date keeps the date its line was first given', async () => {
      const { fx } = await make([{ id: id(1) }])
      await fx.put(pA, learningFile(A, id(1), ['auth'], 'Tokens rotate hourly.').replace('date: 2026-12-06\n', ''))
      await refreshIndexFor(fx.files, [pA], '2026-12-06')
      expect(await fx.read('learnings/index')).toContain(`| active [auth] | 2026-12-06 | ${pA}`)
      await fx.put(pC, learningFile(C, id(1), ['auth'], 'The build needs Node 20.', [], '2026-12-09'))
      await refreshIndexFor(fx.files, [pC], '2026-12-09')
      expect(await fx.read('learnings/index')).toContain(`| active [auth] | 2026-12-06 | ${pA}`)
    })

    it('keeps what a person wrote above "## Topics" on the contents page', async () => {
      const { fx } = await make([{ id: id(1) }], { index: '# Our register\n\nNotes by hand.\n\n## Topics\n- stale\n' })
      await fx.put(pA, learningFile(A, id(1), ['auth'], 'Tokens rotate hourly.'))
      await refreshIndexFor(fx.files, [pA], '2026-12-06')
      expect(await fx.read('index')).toBe('# Our register\n\nNotes by hand.\n\n## Topics\n- auth\n')
    })

    it('does not create a contents page for a register with no learnings', async () => {
      const { fx } = await make([{ id: id(1) }])
      await refreshIndexFor(fx.files, [taskPath(id(1), 'card'), 'learnings/gone.md'], '2026-12-06')
      expect(await fx.has('index')).toBe(false)
      expect(await fx.has('learnings/index')).toBe(false)
    })

    it('leaves a learning that does not parse out of the index, and it supersedes nothing', async () => {
      const { fx } = await make([{ id: id(1) }])
      await fx.put(pA, learningFile(A, id(1), ['auth'], 'Tokens rotate hourly.'))
      await fx.put(pB, `---\nid: ${B}\nsupersedes: [${A}]\n---\n## What is true\nNo task.\n`)
      await refreshIndexFor(fx.files, [pA, pB], '2026-12-06')
      expect(await fx.read('learnings/index')).toBe(INDEX_HEADER + `- ${A} | Tokens rotate hourly. | active [auth] | 2026-12-06 | ${pA}\n`)
    })
  })
})
