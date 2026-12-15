import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeCommitsBehind } from '../src/core/git'
import { checkHealth, checkNotes, claimState } from '../src/core/health'
import type { RegisterFiles } from '../src/core/files'
import { loadRegister } from '../src/core/register'
import {
  addChild, claimTask, createMistake, createSprint, createTask, saveMemory, setTaskPriority, setTaskSprint, updateMistake,
  updateSprint, updateTask,
} from '../src/core/write'
import { learningFile } from './cards-helpers'
import { CONTENTS_HEADER, contentsText } from '../src/core/write'
import {
  CHILD_FILE, CHILD_ID, HEADER, MISTAKE_FILE, MISTAKE_ID, SPRINT_FILE, SPRINT_ID, TASK_FILE, TASK_ID, fixture, fixtureV2,
  BACKENDS, type Backend, type Fx, fixtureV3, makeFx, tempDir,
} from './helpers'

const kindsOf = async (files: RegisterFiles, opts: Partial<Parameters<typeof checkHealth>[1]> = {}) =>
  (await checkHealth(await loadRegister(files), { now: new Date(), ...opts })).map((w) => `${w.kind}:${w.where}`)

// Make a file's last change `hours` ago.
const age = (fx: Fx, rel: string, hours: number): Promise<void> => fx.age(rel, Date.now() - hours * 3600_000)

describe.each(BACKENDS)('health on %s', (backend) => {
const kinds = kindsOf
const details = async (files: Record<string, string>) =>
  (await checkHealth(await loadRegister(makeFx(backend, files).files), { now: new Date() })).map((w) => `${w.kind}:${w.where}:${w.detail}`)

describe('checkHealth', () => {
  describe('learnings', () => {
    const [A, B] = ['L-20261206-sz-1', 'L-20261210-ak-1']
    const pA = `learnings/${A}-tokens.md`, pB = `learnings/${B}-tokens.md`
    const line = (id: string, status: string, date: string, p: string) => `- ${id} | Tokens rotate. | ${status} | ${date} | ${p}\n`
    /** The healthy fixture plus learning A (and B superseding it when asked), every link and index in step. */
    const withLearnings = (opts: { b?: boolean; change?: (f: Record<string, string>) => void } = {}): Record<string, string> => {
      const f = fixture()
      const paths = opts.b ? [pA, pB] : [pA]
      f[TASK_FILE] = f[TASK_FILE].replace(/\n---\n/, `\nlearnings: [${paths.join(', ')}]\n---\n`)
      f[pA] = learningFile(A, TASK_ID, ['auth'], 'Tokens rotate.')
      f['learnings/index'] = HEADER + line(A, 'active [auth]', '2026-12-06', pA)
      if (opts.b) {
        f[pB] = learningFile(B, TASK_ID, ['auth'], 'Tokens rotate.', [A], '2026-12-10')
        f['learnings/index'] += line(B, `active [auth] supersedes ${A}`, '2026-12-10', pB)
      }
      f.index = CONTENTS_HEADER + '- auth\n'
      opts.change?.(f)
      return f
    }
    const kindsFor = (f: Record<string, string>) => kinds(makeFx(backend, f).files)

    it('reports nothing for a register whose learnings are in step', async () => {
      expect(await kindsFor(withLearnings())).toEqual([])
      expect(await kindsFor(withLearnings({ b: true }))).toEqual([])
    })

    it('does not mind a superseded learning whose index line still says active, or one that says superseded', async () => {
      const f = withLearnings({ b: true })
      expect(f['learnings/index']).toContain(`${A} | Tokens rotate. | active [auth]`)
      expect(await kindsFor(f)).toEqual([])
      f['learnings/index'] = f['learnings/index'].replace(`${A} | Tokens rotate. | active [auth]`, `${A} | Tokens rotate. | superseded [auth]`)
      expect(await kindsFor(f)).toEqual([])
    })

    it('does not mind a register with learnings and no contents page', async () => {
      expect(await kindsFor(withLearnings({ change: (f) => { delete f.index } }))).toEqual([])
    })

    it.each([
      ['a learning whose task does not exist', (f: Record<string, string>) => { f[pA] = f[pA].replace(`task: ${TASK_ID}`, 'task: T-none') }, [`broken-link:${A}`]],
      ['a task that does not list the learning', (f: Record<string, string>) => { f[TASK_FILE] = f[TASK_FILE].replace(`learnings: [${pA}]`, 'learnings: []') }, [`one-way-link:${A}`]],
      ['a task that lists a learning that is not there', (f: Record<string, string>) => { f[TASK_FILE] = f[TASK_FILE].replace(`learnings: [${pA}]`, `learnings: [${pA}, learnings/L-gone.md]`) }, [`broken-link:${TASK_ID}`]],
      ['a learning that supersedes one that is not there', (f: Record<string, string>) => { f[pA] = f[pA].replace('supersedes: []', 'supersedes: [L-20200101-zz-9]'); f['learnings/index'] = f['learnings/index'].replace('active [auth]', 'active [auth] supersedes L-20200101-zz-9') }, [`broken-link:${A}`]],
      ['a learning with no index line', (f: Record<string, string>) => { f['learnings/index'] = HEADER }, [`not-indexed:${pA}`]],
      ['an index line whose file is gone', (f: Record<string, string>) => { f['learnings/index'] += line('L-20261201-sz-9', 'active [auth]', '2026-12-01', 'learnings/L-20261201-sz-9-x.md') }, ['missing-file:learnings/index']],
      ['an index date that differs from the file', (f: Record<string, string>) => { f['learnings/index'] = f['learnings/index'].replace('2026-12-06', '2026-12-01') }, [`index-out-of-date:${A}`]],
      ['a contents page without the learning\'s topic', (f: Record<string, string>) => { f.index = CONTENTS_HEADER }, ['index-out-of-date:index']],
      ['a contents page with a topic no learning has', (f: Record<string, string>) => { f.index = CONTENTS_HEADER + '- auth\n- ghosts\n' }, ['index-out-of-date:index']],
      ['a learning with no task field', (f: Record<string, string>) => { f[pA] = f[pA].replace(`task: ${TASK_ID}\n`, '') }, [`malformed:${pA}`]],
    ])('flags %s', async (_name, change, expected) => {
      expect(await kindsFor(withLearnings({ change }))).toEqual(expected)
    })

    it('does not flag the topics the server itself writes for a tag with a pipe in it', async () => {
      const f = withLearnings({ change: (x) => {
        x[pA] = x[pA].replace('tags: [auth]', 'tags: ["a|b"]')
        x.index = contentsText(undefined, ['a b'])
      } })
      expect(await kindsFor(f)).toEqual([])
    })

    it('flags a superseding learning whose index line does not say so', async () => {
      const f = withLearnings({ b: true })
      f['learnings/index'] = f['learnings/index'].replace(` supersedes ${A}`, '')
      expect(await kindsFor(f)).toEqual([`index-out-of-date:${B}`])
    })

    it('does not call a learning written by a small change (task: log) a broken or one-way link', async () => {
      const f = withLearnings({ change: (x) => {
        x[pA] = x[pA].replace(`task: ${TASK_ID}`, 'task: log')
        x[TASK_FILE] = x[TASK_FILE].replace(`\nlearnings: [${pA}]`, '')
      } })
      expect(f[pA]).toContain('task: log')
      expect(await kindsFor(f)).toEqual([])
    })

    it('flags two learnings with one ID', async () => {
      const f = withLearnings()
      f[`learnings/${A}-again.md`] = f[pA]
      f['learnings/index'] += line(A, 'active [auth]', '2026-12-06', `learnings/${A}-again.md`)
      expect((await kindsFor(f)).filter((k) => k.startsWith('duplicate-id'))).toContain(`duplicate-id:${A}`)
    })
  })

  it('reports nothing for a healthy register', async () => {
    const fx = makeFx(backend, fixture())
    expect(await kinds(fx.files)).toEqual([])
  })

  it('reports nothing for a healthy register in the v0.2 shape', async () => {
    const fx = makeFx(backend, fixtureV2())
    expect(await kinds(fx.files)).toEqual([])
  })

  it('flags a claim with no activity for over 4 hours', async () => {
    const fx = makeFx(backend, fixture())
    await age(fx, TASK_FILE, 6)
    expect(await kinds(fx.files)).toEqual([])
    await age(fx, `memory/${TASK_ID}.md`, 5)
    const reg = await loadRegister(fx.files)
    expect(claimState(reg.tasks[0], reg.memory[0], new Date())).toBe('expired')
    const [w] = await checkHealth(reg, { now: new Date() })
    expect(w.kind).toBe('expired-claim')
    expect(w.detail).toBe('Claimed by codex, no update for 5 hours')
  })

  it('reads claim state for an agent/initials claim and for no claim', async () => {
    const fx = makeFx(backend, fixtureV2())
    let reg = await loadRegister(fx.files)
    expect(claimState(reg.tasks[0], reg.memory[0], new Date())).toBe('live')
    await age(fx, TASK_FILE, 5)
    await age(fx, `memory/${TASK_ID}.md`, 5)
    reg = await loadRegister(fx.files)
    expect((await checkHealth(reg, { now: new Date() }))[0].detail).toBe('Claimed by codex/sz, no update for 5 hours')
    await fx.put(TASK_FILE, reg.tasks[0].raw.replace('claimed_by: codex/sz', 'claimed_by:'))
    await age(fx, TASK_FILE, 5)
    reg = await loadRegister(fx.files)
    expect(claimState(reg.tasks[0], reg.memory[0], new Date())).toBe('none')
  })

  it('flags index problems', async () => {
    const files = fixture()
    files['tasks/index'] = `${HEADER}- ${TASK_ID} | Old title | done | 2026-10-01 | ${TASK_FILE}\n- T-gone | gone | done | 2026-09-01 | tasks/T-gone.md\n`
    files['memory/index'] = HEADER
    const fx = makeFx(backend, files)
    expect((await kinds(fx.files)).sort()).toEqual([
      `index-out-of-date:${TASK_ID}`,
      'missing-file:tasks/index',
      `not-indexed:memory/${TASK_ID}.md`,
    ])
  })

  it('compares only the status before a claim or a tag list', async () => {
    const files = fixtureV2()
    files['tasks/index'] = files['tasks/index'].replace('(codex/sz)', '(someone/else)')
    files['mistakes/index'] = files['mistakes/index'].replace('active [auth]', 'active [auth, e2e, more]')
    expect(await details(files)).toEqual([])
    files['tasks/index'] = files['tasks/index'].replace('in progress (someone/else)', 'in (progress)')
    files['mistakes/index'] = files['mistakes/index'].replace('active [auth, e2e, more]', 'superseded [auth]')
    expect(await details(files)).toEqual([
      `index-out-of-date:${TASK_ID}:Index says status in; the file says in progress`,
      `index-out-of-date:${MISTAKE_ID}:Index says status superseded; the file says active`,
    ])
  })

  it('does not mind what a mistakes index line has for a title, or its older shape', async () => {
    const files = fixtureV2()
    files['mistakes/index'] = files['mistakes/index'].replace('Refresh the token before each login step.', 'Some other wording')
    expect(await details(files)).toEqual([])
    files['mistakes/index'] = `${HEADER}- ${MISTAKE_ID} | token expiry | active | 2026-09-28 | ${MISTAKE_FILE}\n`
    expect(await details(files)).toEqual([])
    files['mistakes/index'] = `${HEADER}- ${MISTAKE_ID} | token expiry | promoted | 2026-09-28 | ${MISTAKE_FILE}\n`
    expect(await details(files)).toEqual([`index-out-of-date:${MISTAKE_ID}:Index says status promoted; the file says active`])
  })

  it('flags an index line whose title or date differs from the file', async () => {
    const files = fixtureV2()
    files['tasks/index'] = files['tasks/index'].replace('Flaky e2e login test', 'flaky E2E login test').replace('2026-10-01', '2026-09-30')
    files['mistakes/index'] = files['mistakes/index'].replace('2026-09-28', '2026-09-29')
    files['memory/index'] = files['memory/index'].replace('claude-code', 'codex')
    expect(await details(files)).toEqual([
      `index-out-of-date:${TASK_ID}:Index says updated 2026-09-30; the file says 2026-10-01`,
      `index-out-of-date:${TASK_ID}:Index says agent codex; the file says claude-code`,
      `index-out-of-date:${MISTAKE_ID}:Index says date 2026-09-29; the file says 2026-09-28`,
    ])
  })

  it('flags broken links', async () => {
    const files = fixture()
    delete files[`artifacts/${TASK_ID}/retry-report.md`]
    files['artifacts/index'] = HEADER
    files[`mistakes/${MISTAKE_ID}-token-expiry.md`] = files[`mistakes/${MISTAKE_ID}-token-expiry.md`]
      .replace(`task: ${TASK_ID}`, 'task: T-nope')
      .replace('superseded_by:', 'superseded_by: M-nope')
    const fx = makeFx(backend, files)
    const w = await checkHealth(await loadRegister(fx.files), { now: new Date() })
    expect(w.map((x) => `${x.kind}:${x.where}:${x.detail}`).sort()).toEqual([
      `broken-link:${MISTAKE_ID}:superseded_by M-nope does not exist`,
      `broken-link:${MISTAKE_ID}:task T-nope does not exist`,
      `broken-link:${TASK_ID}:artifact artifacts/${TASK_ID}/retry-report.md does not exist`,
    ])
  })

  it('flags a task that lists a mistake that does not exist, by path or by ID', async () => {
    const files = fixtureV2()
    files[TASK_FILE] = files[TASK_FILE].replace(`mistakes: [${MISTAKE_FILE}]`, `mistakes: [${MISTAKE_FILE}, mistakes/M-nope.md, M-nope, ../outside.md]`)
    expect(await details(files)).toEqual([
      `broken-link:${TASK_ID}:mistake mistakes/M-nope.md does not exist`,
      `broken-link:${TASK_ID}:mistake M-nope does not exist`,
      `broken-link:${TASK_ID}:mistake ../outside.md does not exist`,
    ])
  })

  it('flags a memory file whose task does not exist', async () => {
    const files = fixture()
    files['memory/T-orphan.md'] = '---\ntask: T-orphan\nagent: codex\nupdated: 2026-10-01\ncommit:\n---\n'
    files['memory/index'] += '- T-orphan | orphan | codex | 2026-10-01 | memory/T-orphan.md\n'
    expect(await details(files)).toEqual(['broken-link:T-orphan:task T-orphan does not exist'])
  })

  it('expects a task\'s memory file only once the task is in review or done', async () => {
    const open = `---\nid: T-1\ntitle: one\nstatus: open\nmemory: memory/T-1.md\n---\n`
    const fx = makeFx(backend, { 'tasks/T-1-one.md': open, 'tasks/index': `${HEADER}- T-1 | one | open | 2026-10-01 | tasks/T-1-one.md\n` })
    for (const status of ['open', 'in progress', 'blocked', 'dropped']) {
      await fx.put('tasks/T-1-one.md', open.replace('status: open', `status: ${status}`))
      await fx.put('tasks/index', `${HEADER}- T-1 | one | ${status} | 2026-10-01 | tasks/T-1-one.md\n`)
      expect(await kinds(fx.files), status).toEqual([])
    }
    for (const status of ['in review', 'done']) {
      await fx.put('tasks/T-1-one.md', open.replace('status: open', `status: ${status}`))
      await fx.put('tasks/index', `${HEADER}- T-1 | one | ${status} | 2026-10-01 | tasks/T-1-one.md\n`)
      expect(await kinds(fx.files), status).toEqual(['broken-link:T-1'])
    }
  })

  it('flags malformed files', async () => {
    const fx = makeFx(backend, { 'tasks/T-bad.md': 'nothing', 'tasks/index': `${HEADER}- T-bad | bad | open | 2026-10-01 | tasks/T-bad.md\n` })
    expect(await kinds(fx.files)).toEqual(['malformed:tasks/T-bad.md'])
  })

  it('flags stale and unknown memory commits', async () => {
    const files = fixture()
    const mem = `memory/${TASK_ID}.md`
    files[mem] = files[mem].replace('commit:', 'commit: abc1234')
    const fx = makeFx(backend, files)
    expect(await kinds(fx.files, { commitsBehind: () => 20 })).toEqual([])
    expect(await kinds(fx.files, { commitsBehind: () => 21 })).toEqual([`stale-memory:${TASK_ID}`])
    expect(await kinds(fx.files, { commitsBehind: () => null })).toEqual([`stale-memory:${TASK_ID}`])
    expect(await kinds(fx.files)).toEqual([])
  })

  it('does not call the memory of a done or dropped task stale', async () => {
    const files = fixture()
    const mem = `memory/${TASK_ID}.md`
    files[mem] = files[mem].replace('commit:', 'commit: abc1234')
    const fx = makeFx(backend, files)
    expect(await kinds(fx.files, { commitsBehind: () => 99 })).toEqual([`stale-memory:${TASK_ID}`])
    for (const status of ['done', 'dropped']) {
      await fx.put(TASK_FILE, files[TASK_FILE].replace('status: in progress', `status: ${status}`).replace('claimed_by: codex', 'claimed_by:'))
      await fx.put('tasks/index', `${HEADER}- ${TASK_ID} | Flaky e2e login test | ${status} | 2026-10-01 | ${TASK_FILE}\n`)
      expect(await kinds(fx.files, { commitsBehind: () => 99 }), status).toEqual([])
      expect(await kinds(fx.files, { commitsBehind: () => null }), status).toEqual([])
    }
  })

  it('flags two files in one folder with the same ID', async () => {
    const files = fixtureV2()
    const copy = `tasks/${TASK_ID}-copy.md`
    files[copy] = files[TASK_FILE]
    files['mistakes/M-other.md'] = files[MISTAKE_FILE]
    expect(await details(files)).toEqual([
      `duplicate-id:${TASK_ID}:${copy} and ${TASK_FILE} carry the same ID`,
      `duplicate-id:${MISTAKE_ID}:${MISTAKE_FILE} and mistakes/M-other.md carry the same ID`,
      `one-way-link:${MISTAKE_ID}:Task ${TASK_ID} does not list mistakes/M-other.md in its mistakes`,
      `not-indexed:${copy}:No line in tasks/index`,
      `not-indexed:mistakes/M-other.md:No line in mistakes/index`,
    ])
  })

  it('flags two lines in one index with the same ID, but not two artifacts of one task', async () => {
    const files = fixtureV2()
    files['tasks/index'] += files['tasks/index'].split('\n')[1] + '\n'
    files['memory/index'] += files['memory/index'].split('\n')[1] + '\n'
    files[`artifacts/${TASK_ID}/run.log`] = 'log'
    files['artifacts/index'] += `- ${TASK_ID} | Run log | log | 2026-10-01 | artifacts/${TASK_ID}/run.log\n`
    expect(await details(files)).toEqual([
      `duplicate-id:tasks/index:2 lines for ${TASK_ID}`,
      `duplicate-id:memory/index:2 lines for ${TASK_ID}`,
    ])
    files['artifacts/index'] += `- ${TASK_ID} | Run log again | log | 2026-10-01 | artifacts/${TASK_ID}/run.log\n`
    expect(await details(files)).toContain(`duplicate-id:artifacts/index:2 lines for artifacts/${TASK_ID}/run.log`)
  })

  it('flags a mistake whose task does not list it', async () => {
    const files = fixtureV2()
    files[TASK_FILE] = files[TASK_FILE].replace(`mistakes: [${MISTAKE_FILE}]`, 'mistakes: []')
    expect(await details(files)).toEqual([`one-way-link:${MISTAKE_ID}:Task ${TASK_ID} does not list ${MISTAKE_FILE} in its mistakes`])
    // The older form, the mistake's ID in the list, still counts as a link back.
    files[TASK_FILE] = files[TASK_FILE].replace('mistakes: []', `mistakes: [${MISTAKE_ID}]`)
    expect(await details(files)).toEqual([])
  })

  it('does not call a mistake written by a small change (task: log) a broken or one-way link', async () => {
    const files = fixtureV2()
    files[TASK_FILE] = files[TASK_FILE].replace(`mistakes: [${MISTAKE_FILE}]`, 'mistakes: []')
    files[MISTAKE_FILE] = files[MISTAKE_FILE].replace(`task: ${TASK_ID}`, 'task: log')
    expect(files[MISTAKE_FILE]).toContain('task: log')
    expect(await details(files)).toEqual([])
    // Its other checks still run.
    files[MISTAKE_FILE] = files[MISTAKE_FILE].replace(/superseded_by:.*/, 'superseded_by: M-nope')
    expect(await details(files)).toEqual([`broken-link:${MISTAKE_ID}:superseded_by M-nope does not exist`])
  })

  it('flags an active mistake with nothing under "Rule for next time"', async () => {
    const files = fixtureV2()
    const full = files[MISTAKE_FILE]
    files[MISTAKE_FILE] = full.replace('Refresh the token before each login step.\n', '<!-- First sentence must stand alone. -->\n')
    expect(await details(files)).toEqual([`empty-rule:${MISTAKE_ID}:Active, with nothing under "Rule for next time"`])
    files[MISTAKE_FILE] = full.replace('## Rule for next time\nRefresh the token before each login step.\n', '')
    expect(await details(files)).toEqual([`empty-rule:${MISTAKE_ID}:Active, with nothing under "Rule for next time"`])
    files[MISTAKE_FILE] = files[MISTAKE_FILE].replace('status: active', 'status: promoted')
    files['mistakes/index'] = files['mistakes/index'].replace('active [auth]', 'promoted [auth]')
    expect(await details(files)).toEqual([])
  })

  it('finds nothing wrong with what the library itself writes', async () => {
    const fx = makeFx(backend, fixtureV2())
    const id = await createTask(fx.files, { title: 'Rate | limit', tags: ['api'], goal: 'g', initials: 'sz', today: '2026-10-03' })
    await claimTask(fx.files, id, 'codex/sz', new Date(), '2026-10-03')
    await saveMemory(fx.files, id, { agent: 'codex', commit: '', phase: 'build', body: '', today: '2026-10-03' })
    const body = '## What happened\nx\n\n## Rule for next time\nCheck the limit | first. Then go.\n'
    const m = await createMistake(fx.files, { taskId: id, summary: 'Limit', tags: ['api', 'e2e'], body, initials: 'sz', today: '2026-10-03' })
    await updateMistake(fx.files, MISTAKE_ID, { status: 'promoted', tags: ['auth'], supersededBy: '', promotedTo: 'AGENTS.md', body, today: '2026-10-03' })
    await createMistake(fx.files, { taskId: TASK_ID, summary: 'Second', tags: [], body, initials: 'sz', today: '2026-10-03' })
    expect(m).toBe('M-20261003-sz-1')
    expect(await checkHealth(await loadRegister(fx.files), { now: new Date() })).toEqual([])
    expect(checkNotes(await loadRegister(fx.files))).toEqual([])
  })
})

describe('checkHealth, spec v0.3', () => {
  it('reports nothing for a healthy register with a subtask, an inline child, a sprint and a priority', async () => {
    const reg = await loadRegister(makeFx(backend, fixtureV3()).files)
    expect(await checkHealth(reg, { now: new Date() })).toEqual([])
    expect(checkNotes(reg)).toEqual([])
  })

  it('does not mind a history folder, or a register with no sprints folder', async () => {
    const files = fixtureV2()
    files[`history/${TASK_ID}.ndjson`] = '{"id":"1","at":"2026-10-06T09:00:00Z","actor":"unknown","type":"created","task":"x","data":{}}\n'
    files['history/notes.md'] = 'not an entry'
    const fx = makeFx(backend, files)
    expect(await fx.has('sprints')).toBe(false)
    expect(await kinds(fx.files)).toEqual([])
  })

  it('does not mind empty optional fields, as the task template has them', async () => {
    const files = fixtureV2()
    files[TASK_FILE] = files[TASK_FILE].replace('updated: 2026-10-01\n', 'updated: 2026-10-01\npriority:    # optional\nsprint:\nparent:\n')
    expect(await details(files)).toEqual([])
  })

  it('flags a parent that names no existing task', async () => {
    const files = fixtureV3()
    files[CHILD_FILE] = files[CHILD_FILE].replace(`parent: ${TASK_ID}`, 'parent: T-nope')
    expect(await details(files)).toEqual([`broken-link:${CHILD_ID}:parent T-nope does not exist`])
  })

  it('flags a sprint that names no existing sprint', async () => {
    const files = fixtureV3()
    files[TASK_FILE] = files[TASK_FILE].replace(`sprint: ${SPRINT_ID}`, 'sprint: S-nope')
    expect(await details(files)).toEqual([`broken-link:${TASK_ID}:sprint S-nope does not exist`])
    // A register with no sprints folder at all has no sprint to name either.
    const bare = fixtureV2()
    bare[TASK_FILE] = bare[TASK_FILE].replace('updated: 2026-10-01\n', `updated: 2026-10-01\nsprint: ${SPRINT_ID}\n`)
    expect(await details(bare)).toEqual([`broken-link:${TASK_ID}:sprint ${SPRINT_ID} does not exist`])
  })

  it('flags more than one active sprint, on each of them', async () => {
    const files = fixtureV3()
    const second = 'sprints/S-20261020-1-next.md'
    files[second] = files[SPRINT_FILE].replace(`id: ${SPRINT_ID}`, 'id: S-20261020-1').replace('name: Board foundations', 'name: Next')
    files['sprints/index'] += `- S-20261020-1 | Next | active | 2026-10-06 | ${second}\n`
    expect(await details(files)).toEqual([
      `active-sprints:${SPRINT_ID}:Active at the same time as S-20261020-1; at most one sprint is active`,
      `active-sprints:S-20261020-1:Active at the same time as ${SPRINT_ID}; at most one sprint is active`,
    ])
    files[second] = files[second].replace('status: active', 'status: planned')
    files['sprints/index'] = files['sprints/index'].replace('Next | active', 'Next | planned')
    expect(await details(files)).toEqual([])
  })

  it('flags a parent marked done with an unfinished child, but not for inline, done or dropped children', async () => {
    const files = fixtureV3()
    files[TASK_FILE] = files[TASK_FILE].replace('status: in progress', 'status: done')
    files['tasks/index'] = files['tasks/index'].replace('in progress (codex/sz)', 'done (codex/sz)')
    expect(await details(files)).toEqual([`unfinished-child:${TASK_ID}:Done, but ${CHILD_ID} is open`])
    for (const status of ['in progress', 'in review', 'blocked']) {
      const f: Record<string, string> = { ...files, [CHILD_FILE]: files[CHILD_FILE].replace('status: open', `status: ${status}`) }
      f['tasks/index'] = f['tasks/index'].replace('retry wrapper | open', `retry wrapper | ${status}`)
      expect((await details(f)).filter((d) => d.startsWith('unfinished-child'))).toEqual([`unfinished-child:${TASK_ID}:Done, but ${CHILD_ID} is ${status}`])
    }
    for (const status of ['done', 'dropped']) {
      const f: Record<string, string> = { ...files, [CHILD_FILE]: files[CHILD_FILE].replace('status: open', `status: ${status}`) }
      f['tasks/index'] = f['tasks/index'].replace('retry wrapper | open', `retry wrapper | ${status}`)
      expect(await details(f)).toEqual([])
    }
  })

  it('checks sprints like the other folders: index lines, their files, and malformed files', async () => {
    const files = fixtureV3()
    files['sprints/index'] = `${HEADER}- ${SPRINT_ID} | Old name | closed | 2026-09-01 | ${SPRINT_FILE}\n- S-gone | gone | closed | 2026-09-01 | sprints/S-gone.md\n`
    files['sprints/S-20261101-1-loose.md'] = files[SPRINT_FILE].replace(`id: ${SPRINT_ID}`, 'id: S-20261101-1').replace('status: active', 'status: planned')
    files['sprints/S-bad.md'] = '---\nid: S-bad\n---\n'
    expect(await details(files)).toEqual([
      'malformed:sprints/S-bad.md:missing required field: name, status',
      'missing-file:sprints/index:Line for S-gone points at sprints/S-gone.md, which does not exist',
      'not-indexed:sprints/S-20261101-1-loose.md:No line in sprints/index',
      'not-indexed:sprints/S-bad.md:No line in sprints/index',
      `index-out-of-date:${SPRINT_ID}:Index says name "Old name", status closed; the file says "Board foundations", active`,
    ])
  })

  it('flags a subtask file with no index line, and two sprint files with one ID', async () => {
    const files = fixtureV3()
    files['tasks/index'] = files['tasks/index'].split('\n').slice(0, 2).join('\n') + '\n'
    const copy = 'sprints/S-copy.md'
    files[copy] = files[SPRINT_FILE].replace('status: active', 'status: closed')
    expect(await details(files)).toEqual([
      `duplicate-id:${SPRINT_ID}:${SPRINT_FILE} and ${copy} carry the same ID`,
      `not-indexed:${CHILD_FILE}:No line in tasks/index`,
      `not-indexed:${copy}:No line in sprints/index`,
    ])
  })

  it('keeps a subtask\'s claim alive while the parent\'s memory file, where its notes go, is being written', async () => {
    const files = fixtureV3()
    files[CHILD_FILE] = files[CHILD_FILE].replace('status: open', 'status: in progress')
      .replace('claimed_by:', 'claimed_by: cursor/ak').replace('claimed_at:', 'claimed_at: 2026-10-01T09:12:00Z')
    files['tasks/index'] = files['tasks/index'].replace('retry wrapper | open', 'retry wrapper | in progress (cursor/ak)')
    const fx = makeFx(backend, files)
    await age(fx, CHILD_FILE, 6)
    expect(await kinds(fx.files)).toEqual([])
    await age(fx, `memory/${TASK_ID}.md`, 5)
    await age(fx, TASK_FILE, 5)
    expect(await kinds(fx.files)).toEqual([`expired-claim:${TASK_ID}`, `expired-claim:${CHILD_ID}`])
  })

  it('finds nothing wrong with the subtasks, sprints and history the library writes', async () => {
    const fx = makeFx(backend, fixtureV2())
    const child = await addChild(fx.files, TASK_ID, 'Tune | timeouts', '2026-10-06', 'salman/sz')
    const sprint = await createSprint(fx.files, { name: 'Board | foundations', start: '2026-10-06', end: '2026-10-19', goal: 'g', today: '2026-10-06' })
    await updateSprint(fx.files, sprint, { name: 'Foundations', start: '2026-10-06', end: '2026-10-19', status: 'active', body: '## Goal\ng\n', today: '2026-10-06' })
    await setTaskSprint(fx.files, TASK_ID, sprint, '2026-10-06')
    await setTaskPriority(fx.files, child, 'high', '2026-10-06')
    await claimTask(fx.files, child, 'cursor/ak', new Date(), '2026-10-06')
    await saveMemory(fx.files, child, { agent: 'cursor', commit: '', body: '', today: '2026-10-06' })
    await updateTask(fx.files, child, { title: 'Tune timeouts', status: 'in review', tags: ['e2e'], body: '## Goal\n', today: '2026-10-06', sprint })
    expect(new Set((await fx.files.list('history')).map((e) => e.name))).toEqual(new Set([`${TASK_ID}.ndjson`, `${child}.ndjson`]))
    expect(await checkHealth(await loadRegister(fx.files), { now: new Date() })).toEqual([])
    expect(checkNotes(await loadRegister(fx.files))).toEqual([])
  })
})

describe('checkNotes', () => {
  it('mentions the older format once, as a note and not a warning', async () => {
    const reg = await loadRegister(makeFx(backend, fixture()).files)
    expect(await checkHealth(reg, { now: new Date() })).toEqual([])
    expect(checkNotes(reg)).toEqual([
      '1 line in mistakes/index is in the older format (a title instead of a rule, no tags)',
      '1 task has a claimed_by without initials',
    ])
    expect(checkNotes(await loadRegister(makeFx(backend, fixtureV2()).files))).toEqual([])
  })
})
})

describe('makeCommitsBehind', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim()

  it('is undefined outside a Git repository', () => {
    expect(makeCommitsBehind(tempDir())).toBeUndefined()
    expect(makeCommitsBehind(path.join(tempDir(), 'gone'))).toBeUndefined()
  })

  it('counts commits and never passes a non-hash to git', () => {
    const dir = tempDir()
    git(dir, 'init', '-q')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'one')
    const first = git(dir, 'rev-parse', '--short', 'HEAD')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'two')
    const behind = makeCommitsBehind(dir)!
    expect(behind(first)).toBe(1)
    expect(behind(git(dir, 'rev-parse', 'HEAD'))).toBe(0)
    expect(behind('deadbeef')).toBeNull()
    expect(behind(`--output=${path.join(dir, 'pwned')}`)).toBeNull()
    expect(fs.existsSync(path.join(dir, 'pwned'))).toBe(false)
    // Only 7 to 40 hex characters reach git, so a ref name never does.
    expect(behind('HEAD')).toBeNull()
    expect(behind(first.slice(0, 6))).toBeNull()
    expect(behind('a'.repeat(41))).toBeNull()
  })
})
