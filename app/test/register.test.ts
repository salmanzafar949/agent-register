import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { str } from '../src/core/parse'
import { PathEscapeError, registerRoot, resolveInside } from '../src/core/paths'
import {
  FOLDERS, RegisterNotFoundError, blockedByParent, blockedChildCount, childrenOf, effectiveStatus, fileChildrenOf,
  loadRegister, memoryOf, parentOf, priorityOf, ruleOf, sprintOf, titleOf,
} from '../src/core/register'
import {
  CHILD_FILE, CHILD_ID, MISTAKE_FILE, MISTAKE_ID, SPRINT_FILE, SPRINT_ID, TASK_FILE, TASK_ID, fixture, fixtureV2, fixtureV3,
  makeProject, tempDir,
} from './helpers'

describe('resolveInside', () => {
  it('returns an absolute path inside the root', () => {
    const { root, project } = makeProject()
    expect(resolveInside(root, 'tasks/index')).toBe(path.join(root, 'tasks', 'index'))
    expect(resolveInside(root, 'tasks/new.md')).toBe(path.join(root, 'tasks', 'new.md'))
    expect(registerRoot(project)).toBe(root)
  })

  it('rejects paths that leave the root', () => {
    const { root } = makeProject()
    expect(() => resolveInside(root, '../secret')).toThrow(PathEscapeError)
    expect(() => resolveInside(root, '/etc/passwd')).toThrow(PathEscapeError)
    expect(() => resolveInside(root, 'tasks/\0x')).toThrow(PathEscapeError)
  })

  it('rejects a symlink that points outside the root', () => {
    const { root } = makeProject()
    const outside = path.join(tempDir(), 'secret.md')
    fs.writeFileSync(outside, 'secret')
    fs.symlinkSync(outside, path.join(root, 'artifacts', 'link.md'))
    expect(() => resolveInside(root, 'artifacts/link.md')).toThrow(PathEscapeError)
  })

  it('rejects a new file under a symlinked folder that points outside the root', () => {
    const { root } = makeProject()
    const outside = tempDir()
    fs.symlinkSync(outside, path.join(root, 'tasks', 'out'))
    expect(() => resolveInside(root, 'tasks/out/new.md')).toThrow(PathEscapeError)
    expect(() => resolveInside(root, 'tasks/out/deeper/new.md')).toThrow(PathEscapeError)
  })

  it('rejects a dangling symlink that points outside the root', () => {
    const { root } = makeProject()
    fs.symlinkSync(path.join(tempDir(), 'not-there.md'), path.join(root, 'tasks', 'dangling.md'))
    expect(() => resolveInside(root, 'tasks/dangling.md')).toThrow(PathEscapeError)
  })

  it('allows a symlink that stays inside the root', () => {
    const { root } = makeProject(fixture())
    fs.symlinkSync(path.join(root, TASK_FILE), path.join(root, 'artifacts', 'link.md'))
    expect(resolveInside(root, 'artifacts/link.md')).toBe(path.join(root, 'artifacts', 'link.md'))
  })
})

describe('loadRegister', () => {
  it('loads tasks, memory, mistakes, artifacts and indexes', () => {
    const { root } = makeProject(fixture())
    const reg = loadRegister(root)
    expect(reg.tasks.map((t) => t.id)).toEqual([TASK_ID])
    expect(reg.tasks[0].path).toBe(`tasks/${TASK_ID}-e2e-flaky-login.md`)
    expect(reg.tasks[0].error).toBeUndefined()
    expect(reg.memory[0].id).toBe(TASK_ID)
    expect(reg.mistakes[0].id).toBe(MISTAKE_ID)
    expect(reg.artifacts).toEqual([
      { taskId: TASK_ID, path: `artifacts/${TASK_ID}/retry-report.md`, size: expect.any(Number) },
    ])
    expect(reg.indexes.tasks).toHaveLength(1)
    expect(reg.indexes.artifacts[0].path).toBe(`artifacts/${TASK_ID}/retry-report.md`)
  })

  it('keeps malformed files as entries with an error', () => {
    const { root } = makeProject({
      'tasks/T-broken.md': 'no front matter here',
      'tasks/T-partial.md': '---\nid: T-partial\n---\nbody',
    })
    const reg = loadRegister(root)
    const broken = reg.tasks.find((t) => t.path === 'tasks/T-broken.md')!
    expect(broken.id).toBe('T-broken')
    expect(broken.error).toBe('no front matter')
    const partial = reg.tasks.find((t) => t.id === 'T-partial')!
    expect(partial.error).toBe('missing required field: title, status')
  })

  it('treats a missing folder as empty and a missing register as an error', () => {
    const { root } = makeProject()
    fs.rmSync(path.join(root, 'mistakes'), { recursive: true })
    expect(loadRegister(root).mistakes).toEqual([])
    expect(() => loadRegister(path.join(tempDir(), '.register'))).toThrow(RegisterNotFoundError)
  })

  it('does not follow a symlinked artifact that leaves the register', () => {
    const { root } = makeProject()
    const outside = path.join(tempDir(), 'secret.md')
    fs.writeFileSync(outside, 'secret')
    fs.mkdirSync(path.join(root, 'artifacts', 'T-1'))
    fs.symlinkSync(outside, path.join(root, 'artifacts', 'T-1', 'link.md'))
    expect(loadRegister(root).artifacts).toEqual([])
  })

  it('skips symlinked entries that leave the register, dangling links and dot files', () => {
    const { root } = makeProject(fixture())
    const outside = path.join(tempDir(), 'T-out.md')
    fs.writeFileSync(outside, '---\nid: T-out\ntitle: out\nstatus: open\n---\n')
    fs.symlinkSync(outside, path.join(root, 'tasks', 'T-out.md'))
    fs.symlinkSync(path.join(root, 'tasks', 'nowhere.md'), path.join(root, 'tasks', 'T-dangling.md'))
    fs.symlinkSync(path.join(root, 'tasks'), path.join(root, 'artifacts', 'loop'))
    fs.writeFileSync(path.join(root, 'artifacts', '.DS_Store'), 'x')
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, '.DS_Store'), 'x')
    const reg = loadRegister(root)
    expect(reg.tasks.map((t) => t.id)).toEqual([TASK_ID])
    expect(reg.artifacts.map((a) => a.path)).toEqual([`artifacts/${TASK_ID}/retry-report.md`])
  })

  it('gives a file directly under artifacts/ no task', () => {
    const { root } = makeProject({ 'artifacts/loose.md': 'x', 'artifacts/T-1/sub/deep.md': 'y' })
    expect(loadRegister(root).artifacts.map((a) => [a.taskId, a.path])).toEqual([
      ['T-1', 'artifacts/T-1/sub/deep.md'],
      ['', 'artifacts/loose.md'],
    ])
  })

  it('loads the v0.2 shape: agent/initials claims and the memory phase', () => {
    const { root } = makeProject(fixtureV2())
    const reg = loadRegister(root)
    expect(str(reg.tasks[0].data.claimed_by)).toBe('codex/sz')
    expect(reg.memory[0].phase).toBe('build')
    expect(reg.memory[0].error).toBeUndefined()
    expect(reg.indexes.mistakes[0].status).toBe('active [auth]')
    expect(reg.indexes.tasks[0].status).toBe('in progress (codex/sz)')
  })

  it('leaves phase undefined when the memory has none or it is empty', () => {
    const files = fixture()
    expect(loadRegister(makeProject(files).root).memory[0].phase).toBeUndefined()
    files[`memory/${TASK_ID}.md`] = files[`memory/${TASK_ID}.md`].replace('commit:\n', 'commit:\nphase:      # optional\n')
    const mem = loadRegister(makeProject(files).root).memory[0]
    expect(mem.phase).toBeUndefined()
    expect(mem.error).toBeUndefined()
  })
})

describe('titleOf', () => {
  it('uses the title field for a task and the id for a memory', () => {
    const { root } = makeProject(fixture())
    const reg = loadRegister(root)
    expect(titleOf(reg.tasks[0])).toBe('Flaky e2e login test')
    expect(reg.tasks[0].title).toBe('Flaky e2e login test')
    expect(titleOf(reg.memory[0])).toBe(TASK_ID)
  })

  it('uses the first sentence of the rule for a mistake', () => {
    const files = fixture()
    files[MISTAKE_FILE] = files[MISTAKE_FILE].replace(
      'Refresh the token before each login step.',
      'Refresh the token | before\neach login step. It expires after five minutes.',
    )
    const m = loadRegister(makeProject(files).root).mistakes[0]
    expect(titleOf(m)).toBe('Refresh the token before each login step.')
    expect(m.title).toBe('Refresh the token before each login step.')
    expect(ruleOf(m)).toBe('Refresh the token before each login step.')
  })

  it('falls back to the slug of the file name when a mistake has no rule', () => {
    const files = fixture()
    files[MISTAKE_FILE] = files[MISTAKE_FILE].replace(
      'Refresh the token before each login step.\n',
      '<!-- First sentence must stand alone: it is copied into mistakes/index. -->\n',
    )
    files['mistakes/M-odd.md'] = '---\nid: M-9\ntask: T-1\n---\nno sections\n'
    const reg = loadRegister(makeProject(files).root)
    const m = reg.mistakes.find((x) => x.id === MISTAKE_ID)!
    expect(ruleOf(m)).toBe('')
    expect(m.title).toBe('token expiry')
    expect(reg.mistakes.find((x) => x.id === 'M-9')!.title).toBe('M-9')
  })
})

describe('spec v0.3', () => {
  const load = (files: Record<string, string>) => loadRegister(makeProject(files).root)
  const byId = (reg: ReturnType<typeof loadRegister>, id: string) => reg.tasks.find((t) => t.id === id)!

  it('has a fifth folder, sprints', () => {
    expect(FOLDERS).toEqual(['tasks', 'memory', 'mistakes', 'artifacts', 'sprints'])
  })

  it('loads a register with no sprints or history folder as before', () => {
    const reg = load(fixtureV2())
    expect(reg.sprints).toEqual([])
    expect(reg.indexes.sprints).toEqual([])
    expect(parentOf(reg.tasks[0])).toBe('')
    expect(sprintOf(reg.tasks[0])).toBe('')
    expect(priorityOf(reg.tasks[0])).toBe('normal')
  })

  it('loads a child task file with its parent, and a task\'s sprint and priority', () => {
    const reg = load(fixtureV3())
    expect(reg.tasks.map((t) => t.id)).toEqual([TASK_ID, CHILD_ID])
    const child = byId(reg, CHILD_ID)
    expect(child.path).toBe(CHILD_FILE)
    expect(child.error).toBeUndefined()
    expect(child.title).toBe('retry wrapper')
    expect(parentOf(child)).toBe(TASK_ID)
    const parent = byId(reg, TASK_ID)
    expect(sprintOf(parent)).toBe(SPRINT_ID)
    expect(priorityOf(parent)).toBe('high')
    expect(priorityOf(child)).toBe('normal')
  })

  it('reads an unknown or empty priority as normal', () => {
    const files = fixtureV3()
    files[TASK_FILE] = files[TASK_FILE].replace('priority: high', 'priority: urgent')
    expect(priorityOf(load(files).tasks[0])).toBe('normal')
    files[TASK_FILE] = files[TASK_FILE].replace('priority: urgent', 'priority:      # optional')
    expect(priorityOf(load(files).tasks[0])).toBe('normal')
  })

  it('lists a task\'s children, telling file children from inline ones', () => {
    const reg = load(fixtureV3())
    const kids = childrenOf(reg, byId(reg, TASK_ID))
    expect(kids.map((k) => [k.id, k.title, k.task?.path])).toEqual([
      [CHILD_ID, 'retry wrapper', CHILD_FILE],
      [`${TASK_ID}.2`, 'tune timeouts', undefined],
    ])
    expect(fileChildrenOf(reg, byId(reg, TASK_ID)).map((t) => t.id)).toEqual([CHILD_ID])
    expect(childrenOf(reg, byId(reg, CHILD_ID))).toEqual([])
  })

  it('lists a file child whose heading is missing from the parent, and ignores other headings', () => {
    const files = fixtureV3()
    files[TASK_FILE] = files[TASK_FILE]
      .replace(`### ${TASK_ID}.1 — retry wrapper\n`, '### Not a child\n<!-- ### T-x.1 — example -->\n')
    const reg = load(files)
    expect(childrenOf(reg, byId(reg, TASK_ID)).map((k) => [k.id, Boolean(k.task)])).toEqual([
      [`${TASK_ID}.2`, false],
      [CHILD_ID, true],
    ])
  })

  it('keeps the older inline-only shape valid: every child of a v0.2 task is inline', () => {
    const reg = load(fixtureV2())
    expect(childrenOf(reg, reg.tasks[0])).toEqual([{ id: `${TASK_ID}.1`, title: 'retry wrapper' }])
  })

  it('finds a subtask\'s memory: its own file, or its parent\'s', () => {
    const files = fixtureV3()
    let reg = load(files)
    expect(memoryOf(reg, byId(reg, CHILD_ID))?.path).toBe(`memory/${TASK_ID}.md`)
    expect(memoryOf(reg, byId(reg, TASK_ID))?.path).toBe(`memory/${TASK_ID}.md`)
    files[`memory/${CHILD_ID}.md`] = `---\ntask: ${CHILD_ID}\nagent: codex\nupdated: 2026-10-01\ncommit:\n---\n## Done\n`
    reg = load(files)
    expect(memoryOf(reg, byId(reg, CHILD_ID))?.path).toBe(`memory/${CHILD_ID}.md`)
  })

  it('loads sprints and the sprints index', () => {
    const reg = load(fixtureV3())
    expect(reg.sprints).toHaveLength(1)
    const s = reg.sprints[0]
    expect([s.kind, s.id, s.path, s.title, s.error]).toEqual(['sprint', SPRINT_ID, SPRINT_FILE, 'Board foundations', undefined])
    expect([str(s.data.start), str(s.data.end), str(s.data.status)]).toEqual(['2026-10-06', '2026-10-19', 'active'])
    expect(reg.indexes.sprints).toEqual([
      { id: SPRINT_ID, title: 'Board foundations', status: 'active', updated: '2026-10-06', path: SPRINT_FILE },
    ])
    const bad = load({ 'sprints/S-1-x.md': '---\nid: S-1\n---\n' }).sprints[0]
    expect(bad.error).toBe('missing required field: name, status')
  })
})

describe('blocked parents', () => {
  const second = `${TASK_ID}.2`
  // The fixture with a second file child, in progress.
  const files = (parentStatus: string, firstChild = 'open') => {
    const f = fixtureV3()
    f[TASK_FILE] = f[TASK_FILE].replace('status: in progress', `status: ${parentStatus}`)
    f[CHILD_FILE] = f[CHILD_FILE].replace('status: open', `status: ${firstChild}`)
    f[`tasks/${second}-tune-timeouts.md`] = f[CHILD_FILE]
      .replace(`id: ${CHILD_ID}`, `id: ${second}`).replace(/status: .*/, 'status: in progress')
    return f
  }
  const statuses = (f: Record<string, string>) => {
    const reg = loadRegister(makeProject(f).root)
    return reg.tasks.map((t) => [t.id, str(t.data.status), effectiveStatus(reg, t), blockedByParent(reg, t)])
  }

  it('makes every unfinished child of a blocked parent effectively blocked, without changing its own status', () => {
    expect(statuses(files('blocked'))).toEqual([
      [TASK_ID, 'blocked', 'blocked', false],
      [CHILD_ID, 'open', 'blocked', true],
      [second, 'in progress', 'blocked', true],
    ])
  })

  it('gives each child its own status back when the parent is unblocked, with no change to the child files', () => {
    const { root } = makeProject(files('blocked'))
    const before = fs.readFileSync(path.join(root, CHILD_FILE), 'utf8')
    const parent = path.join(root, TASK_FILE)
    fs.writeFileSync(parent, fs.readFileSync(parent, 'utf8').replace('status: blocked', 'status: in progress'))
    const reg = loadRegister(root)
    expect(reg.tasks.map((t) => effectiveStatus(reg, t))).toEqual(['in progress', 'open', 'in progress'])
    expect(fs.readFileSync(path.join(root, CHILD_FILE), 'utf8')).toBe(before)
  })

  it('leaves the siblings and the parent alone when one child is blocked', () => {
    expect(statuses(files('in progress', 'blocked'))).toEqual([
      [TASK_ID, 'in progress', 'in progress', false],
      [CHILD_ID, 'blocked', 'blocked', false],
      [second, 'in progress', 'in progress', false],
    ])
  })

  it('leaves a done or dropped child of a blocked parent as it is', () => {
    expect(statuses(files('blocked', 'done'))[1]).toEqual([CHILD_ID, 'done', 'done', false])
    expect(statuses(files('blocked', 'dropped'))[1]).toEqual([CHILD_ID, 'dropped', 'dropped', false])
  })

  it('counts a parent\'s blocked children', () => {
    const count = (f: Record<string, string>) => {
      const reg = loadRegister(makeProject(f).root)
      return blockedChildCount(reg, reg.tasks[0])
    }
    expect(count(files('in progress'))).toBe(0)
    expect(count(files('in progress', 'blocked'))).toBe(1)
    expect(count(files('blocked', 'done'))).toBe(1)
    expect(count(files('blocked'))).toBe(2)
    expect(count(fixtureV2())).toBe(0)
  })
})
