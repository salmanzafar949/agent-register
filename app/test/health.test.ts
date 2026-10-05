import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeCommitsBehind } from '../src/core/git'
import { checkHealth, checkNotes, claimState } from '../src/core/health'
import { loadRegister } from '../src/core/register'
import { claimTask, createMistake, createTask, saveMemory, updateMistake } from '../src/core/write'
import { HEADER, MISTAKE_FILE, MISTAKE_ID, TASK_FILE, TASK_ID, fixture, fixtureV2, makeProject, tempDir } from './helpers'

const kinds = (root: string, opts: Partial<Parameters<typeof checkHealth>[1]> = {}) =>
  checkHealth(loadRegister(root), { now: new Date(), ...opts }).map((w) => `${w.kind}:${w.where}`)
const details = (files: Record<string, string>) =>
  checkHealth(loadRegister(makeProject(files).root), { now: new Date() }).map((w) => `${w.kind}:${w.where}:${w.detail}`)

function age(root: string, rel: string, hours: number): void {
  const t = new Date(Date.now() - hours * 3600_000)
  fs.utimesSync(path.join(root, rel), t, t)
}

describe('checkHealth', () => {
  it('reports nothing for a healthy register', () => {
    const { root } = makeProject(fixture())
    expect(kinds(root)).toEqual([])
  })

  it('reports nothing for a healthy register in the v0.2 shape', () => {
    const { root } = makeProject(fixtureV2())
    expect(kinds(root)).toEqual([])
  })

  it('flags a claim with no activity for over 4 hours', () => {
    const { root } = makeProject(fixture())
    age(root, TASK_FILE, 6)
    expect(kinds(root)).toEqual([])
    age(root, `memory/${TASK_ID}.md`, 5)
    const reg = loadRegister(root)
    expect(claimState(reg.tasks[0], reg.memory[0], new Date())).toBe('expired')
    const [w] = checkHealth(reg, { now: new Date() })
    expect(w.kind).toBe('expired-claim')
    expect(w.detail).toBe('Claimed by codex, no update for 5 hours')
  })

  it('reads claim state for an agent/initials claim and for no claim', () => {
    const { root } = makeProject(fixtureV2())
    let reg = loadRegister(root)
    expect(claimState(reg.tasks[0], reg.memory[0], new Date())).toBe('live')
    age(root, TASK_FILE, 5)
    age(root, `memory/${TASK_ID}.md`, 5)
    reg = loadRegister(root)
    expect(checkHealth(reg, { now: new Date() })[0].detail).toBe('Claimed by codex/sz, no update for 5 hours')
    fs.writeFileSync(path.join(root, TASK_FILE), reg.tasks[0].raw.replace('claimed_by: codex/sz', 'claimed_by:'))
    age(root, TASK_FILE, 5)
    reg = loadRegister(root)
    expect(claimState(reg.tasks[0], reg.memory[0], new Date())).toBe('none')
  })

  it('flags index problems', () => {
    const files = fixture()
    files['tasks/index'] = `${HEADER}- ${TASK_ID} | Old title | done | 2026-10-01 | ${TASK_FILE}\n- T-gone | gone | done | 2026-09-01 | tasks/T-gone.md\n`
    files['memory/index'] = HEADER
    const { root } = makeProject(files)
    expect(kinds(root).sort()).toEqual([
      `index-out-of-date:${TASK_ID}`,
      'missing-file:tasks/index',
      `not-indexed:memory/${TASK_ID}.md`,
    ])
  })

  it('compares only the status before a claim or a tag list', () => {
    const files = fixtureV2()
    files['tasks/index'] = files['tasks/index'].replace('(codex/sz)', '(someone/else)')
    files['mistakes/index'] = files['mistakes/index'].replace('active [auth]', 'active [auth, e2e, more]')
    expect(details(files)).toEqual([])
    files['tasks/index'] = files['tasks/index'].replace('in progress (someone/else)', 'in (progress)')
    files['mistakes/index'] = files['mistakes/index'].replace('active [auth, e2e, more]', 'superseded [auth]')
    expect(details(files)).toEqual([
      `index-out-of-date:${TASK_ID}:Index says status in; the file says in progress`,
      `index-out-of-date:${MISTAKE_ID}:Index says status superseded; the file says active`,
    ])
  })

  it('does not mind what a mistakes index line has for a title, or its older shape', () => {
    const files = fixtureV2()
    files['mistakes/index'] = files['mistakes/index'].replace('Refresh the token before each login step.', 'Some other wording')
    expect(details(files)).toEqual([])
    files['mistakes/index'] = `${HEADER}- ${MISTAKE_ID} | token expiry | active | 2026-09-28 | ${MISTAKE_FILE}\n`
    expect(details(files)).toEqual([])
    files['mistakes/index'] = `${HEADER}- ${MISTAKE_ID} | token expiry | promoted | 2026-09-28 | ${MISTAKE_FILE}\n`
    expect(details(files)).toEqual([`index-out-of-date:${MISTAKE_ID}:Index says status promoted; the file says active`])
  })

  it('flags an index line whose title or date differs from the file', () => {
    const files = fixtureV2()
    files['tasks/index'] = files['tasks/index'].replace('Flaky e2e login test', 'flaky E2E login test').replace('2026-10-01', '2026-09-30')
    files['mistakes/index'] = files['mistakes/index'].replace('2026-09-28', '2026-09-29')
    files['memory/index'] = files['memory/index'].replace('claude-code', 'codex')
    expect(details(files)).toEqual([
      `index-out-of-date:${TASK_ID}:Index says updated 2026-09-30; the file says 2026-10-01`,
      `index-out-of-date:${TASK_ID}:Index says agent codex; the file says claude-code`,
      `index-out-of-date:${MISTAKE_ID}:Index says date 2026-09-29; the file says 2026-09-28`,
    ])
  })

  it('flags broken links', () => {
    const files = fixture()
    delete files[`artifacts/${TASK_ID}/retry-report.md`]
    files['artifacts/index'] = HEADER
    files[`mistakes/${MISTAKE_ID}-token-expiry.md`] = files[`mistakes/${MISTAKE_ID}-token-expiry.md`]
      .replace(`task: ${TASK_ID}`, 'task: T-nope')
      .replace('superseded_by:', 'superseded_by: M-nope')
    const { root } = makeProject(files)
    const w = checkHealth(loadRegister(root), { now: new Date() })
    expect(w.map((x) => `${x.kind}:${x.where}:${x.detail}`).sort()).toEqual([
      `broken-link:${MISTAKE_ID}:superseded_by M-nope does not exist`,
      `broken-link:${MISTAKE_ID}:task T-nope does not exist`,
      `broken-link:${TASK_ID}:artifact artifacts/${TASK_ID}/retry-report.md does not exist`,
    ])
  })

  it('flags a task that lists a mistake that does not exist, by path or by ID', () => {
    const files = fixtureV2()
    files[TASK_FILE] = files[TASK_FILE].replace(`mistakes: [${MISTAKE_FILE}]`, `mistakes: [${MISTAKE_FILE}, mistakes/M-nope.md, M-nope, ../outside.md]`)
    expect(details(files)).toEqual([
      `broken-link:${TASK_ID}:mistake mistakes/M-nope.md does not exist`,
      `broken-link:${TASK_ID}:mistake M-nope does not exist`,
      `broken-link:${TASK_ID}:mistake ../outside.md does not exist`,
    ])
  })

  it('flags a memory file whose task does not exist', () => {
    const files = fixture()
    files['memory/T-orphan.md'] = '---\ntask: T-orphan\nagent: codex\nupdated: 2026-10-01\ncommit:\n---\n'
    files['memory/index'] += '- T-orphan | orphan | codex | 2026-10-01 | memory/T-orphan.md\n'
    expect(details(files)).toEqual(['broken-link:T-orphan:task T-orphan does not exist'])
  })

  it('does not ask an open task for its memory file, but asks once it has started', () => {
    const open = `---\nid: T-1\ntitle: one\nstatus: open\nmemory: memory/T-1.md\n---\n`
    const { root } = makeProject({ 'tasks/T-1-one.md': open, 'tasks/index': `${HEADER}- T-1 | one | open | 2026-10-01 | tasks/T-1-one.md\n` })
    expect(kinds(root)).toEqual([])
    fs.writeFileSync(path.join(root, 'tasks/T-1-one.md'), open.replace('status: open', 'status: done'))
    fs.writeFileSync(path.join(root, 'tasks/index'), `${HEADER}- T-1 | one | done | 2026-10-01 | tasks/T-1-one.md\n`)
    expect(kinds(root)).toEqual(['broken-link:T-1'])
  })

  it('flags malformed files', () => {
    const { root } = makeProject({ 'tasks/T-bad.md': 'nothing', 'tasks/index': `${HEADER}- T-bad | bad | open | 2026-10-01 | tasks/T-bad.md\n` })
    expect(kinds(root)).toEqual(['malformed:tasks/T-bad.md'])
  })

  it('flags stale and unknown memory commits', () => {
    const files = fixture()
    const mem = `memory/${TASK_ID}.md`
    files[mem] = files[mem].replace('commit:', 'commit: abc1234')
    const { root } = makeProject(files)
    expect(kinds(root, { commitsBehind: () => 20 })).toEqual([])
    expect(kinds(root, { commitsBehind: () => 21 })).toEqual([`stale-memory:${TASK_ID}`])
    expect(kinds(root, { commitsBehind: () => null })).toEqual([`stale-memory:${TASK_ID}`])
    expect(kinds(root)).toEqual([])
  })

  it('flags two files in one folder with the same ID', () => {
    const files = fixtureV2()
    const copy = `tasks/${TASK_ID}-copy.md`
    files[copy] = files[TASK_FILE]
    files['mistakes/M-other.md'] = files[MISTAKE_FILE]
    expect(details(files)).toEqual([
      `duplicate-id:${TASK_ID}:${copy} and ${TASK_FILE} carry the same ID`,
      `duplicate-id:${MISTAKE_ID}:${MISTAKE_FILE} and mistakes/M-other.md carry the same ID`,
      `one-way-link:${MISTAKE_ID}:Task ${TASK_ID} does not list mistakes/M-other.md in its mistakes`,
      `not-indexed:${copy}:No line in tasks/index`,
      `not-indexed:mistakes/M-other.md:No line in mistakes/index`,
    ])
  })

  it('flags two lines in one index with the same ID, but not two artifacts of one task', () => {
    const files = fixtureV2()
    files['tasks/index'] += files['tasks/index'].split('\n')[1] + '\n'
    files['memory/index'] += files['memory/index'].split('\n')[1] + '\n'
    files[`artifacts/${TASK_ID}/run.log`] = 'log'
    files['artifacts/index'] += `- ${TASK_ID} | Run log | log | 2026-10-01 | artifacts/${TASK_ID}/run.log\n`
    expect(details(files)).toEqual([
      `duplicate-id:tasks/index:2 lines for ${TASK_ID}`,
      `duplicate-id:memory/index:2 lines for ${TASK_ID}`,
    ])
    files['artifacts/index'] += `- ${TASK_ID} | Run log again | log | 2026-10-01 | artifacts/${TASK_ID}/run.log\n`
    expect(details(files)).toContain(`duplicate-id:artifacts/index:2 lines for artifacts/${TASK_ID}/run.log`)
  })

  it('flags a mistake whose task does not list it', () => {
    const files = fixtureV2()
    files[TASK_FILE] = files[TASK_FILE].replace(`mistakes: [${MISTAKE_FILE}]`, 'mistakes: []')
    expect(details(files)).toEqual([`one-way-link:${MISTAKE_ID}:Task ${TASK_ID} does not list ${MISTAKE_FILE} in its mistakes`])
    // The older form, the mistake's ID in the list, still counts as a link back.
    files[TASK_FILE] = files[TASK_FILE].replace('mistakes: []', `mistakes: [${MISTAKE_ID}]`)
    expect(details(files)).toEqual([])
  })

  it('flags an active mistake with nothing under "Rule for next time"', () => {
    const files = fixtureV2()
    const full = files[MISTAKE_FILE]
    files[MISTAKE_FILE] = full.replace('Refresh the token before each login step.\n', '<!-- First sentence must stand alone. -->\n')
    expect(details(files)).toEqual([`empty-rule:${MISTAKE_ID}:Active, with nothing under "Rule for next time"`])
    files[MISTAKE_FILE] = full.replace('## Rule for next time\nRefresh the token before each login step.\n', '')
    expect(details(files)).toEqual([`empty-rule:${MISTAKE_ID}:Active, with nothing under "Rule for next time"`])
    files[MISTAKE_FILE] = files[MISTAKE_FILE].replace('status: active', 'status: promoted')
    files['mistakes/index'] = files['mistakes/index'].replace('active [auth]', 'promoted [auth]')
    expect(details(files)).toEqual([])
  })

  it('finds nothing wrong with what the library itself writes', () => {
    const { root } = makeProject(fixtureV2())
    const id = createTask(root, { title: 'Rate | limit', tags: ['api'], goal: 'g', initials: 'sz', today: '2026-10-03' })
    claimTask(root, id, 'codex/sz', new Date(), '2026-10-03')
    saveMemory(root, id, { agent: 'codex', commit: '', phase: 'build', body: '', today: '2026-10-03' })
    const body = '## What happened\nx\n\n## Rule for next time\nCheck the limit | first. Then go.\n'
    const m = createMistake(root, { taskId: id, summary: 'Limit', tags: ['api', 'e2e'], body, initials: 'sz', today: '2026-10-03' })
    updateMistake(root, MISTAKE_ID, { status: 'promoted', tags: ['auth'], supersededBy: '', promotedTo: 'AGENTS.md', body, today: '2026-10-03' })
    createMistake(root, { taskId: TASK_ID, summary: 'Second', tags: [], body, initials: 'sz', today: '2026-10-03' })
    expect(m).toBe('M-20261003-sz-1')
    expect(checkHealth(loadRegister(root), { now: new Date() })).toEqual([])
    expect(checkNotes(loadRegister(root))).toEqual([])
  })
})

describe('checkNotes', () => {
  it('mentions the older format once, as a note and not a warning', () => {
    const reg = loadRegister(makeProject(fixture()).root)
    expect(checkHealth(reg, { now: new Date() })).toEqual([])
    expect(checkNotes(reg)).toEqual([
      '1 line in mistakes/index is in the older format (a title instead of a rule, no tags)',
      '1 task has a claimed_by without initials',
    ])
    expect(checkNotes(loadRegister(makeProject(fixtureV2()).root))).toEqual([])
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
