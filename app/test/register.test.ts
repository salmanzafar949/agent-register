import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { str } from '../src/core/parse'
import { PathEscapeError, registerRoot, resolveInside } from '../src/core/paths'
import {
  FOLDERS, RegisterNotFoundError, blockedByParent, blockedChildCount, childrenOf, effectiveStatus, fileChildrenOf,
  learningStatus, loadRegister, memoryOf, parentOf, priorityOf, ruleOf, sprintOf, supersededIds, titleOf, topicsOf,
} from '../src/core/register'
import { learningFile, register } from './cards-helpers'
import {
  CHILD_FILE, CHILD_ID, MISTAKE_FILE, MISTAKE_ID, SPRINT_FILE, SPRINT_ID, TASK_FILE, TASK_ID, fixture, fixtureV2, fixtureV3,
  BACKENDS, makeFx, makeProject, tempDir,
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

describe.each(BACKENDS)('loadRegister on %s', (backend) => {
  it('loads tasks, memory, mistakes, artifacts and indexes', async () => {
    const fx = makeFx(backend, fixture())
    const reg = await loadRegister(fx.files)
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

  it('keeps malformed files as entries with an error', async () => {
    const fx = makeFx(backend, {
      'tasks/T-broken.md': 'no front matter here',
      'tasks/T-partial.md': '---\nid: T-partial\n---\nbody',
    })
    const reg = await loadRegister(fx.files)
    const broken = reg.tasks.find((t) => t.path === 'tasks/T-broken.md')!
    expect(broken.id).toBe('T-broken')
    expect(broken.error).toBe('no front matter')
    const partial = reg.tasks.find((t) => t.id === 'T-partial')!
    expect(partial.error).toBe('missing required field: title, status')
  })

  it('gives a file directly under artifacts/ no task', async () => {
    const fx = makeFx(backend, { 'artifacts/loose.md': 'x', 'artifacts/T-1/sub/deep.md': 'y' })
    expect((await loadRegister(fx.files)).artifacts.map((a) => [a.taskId, a.path])).toEqual([
      ['T-1', 'artifacts/T-1/sub/deep.md'],
      ['', 'artifacts/loose.md'],
    ])
  })

  it('loads the v0.2 shape: agent/initials claims and the memory phase', async () => {
    const fx = makeFx(backend, fixtureV2())
    const reg = await loadRegister(fx.files)
    expect(str(reg.tasks[0].data.claimed_by)).toBe('codex/sz')
    expect(reg.memory[0].phase).toBe('build')
    expect(reg.memory[0].error).toBeUndefined()
    expect(reg.indexes.mistakes[0].status).toBe('active [auth]')
    expect(reg.indexes.tasks[0].status).toBe('in progress (codex/sz)')
  })

  it('leaves phase undefined when the memory has none or it is empty', async () => {
    const files = fixture()
    expect((await loadRegister(makeFx(backend, files).files)).memory[0].phase).toBeUndefined()
    files[`memory/${TASK_ID}.md`] = files[`memory/${TASK_ID}.md`].replace('commit:\n', 'commit:\nphase:      # optional\n')
    const mem = (await loadRegister(makeFx(backend, files).files)).memory[0]
    expect(mem.phase).toBeUndefined()
    expect(mem.error).toBeUndefined()
  })

  it('treats a missing folder as empty and a missing register as an error', async () => {
    const fx = makeFx(backend)
    await fx.remove('mistakes')
    expect((await loadRegister(fx.files)).mistakes).toEqual([])
    const gone = await fx.vanish()
    await expect(loadRegister(gone)).rejects.toThrow(RegisterNotFoundError)
  })
})

describe('loadRegister on a disk', () => {
  it('does not follow a symlinked artifact that leaves the register', async () => {
    const { root, files } = makeProject()
    const outside = path.join(tempDir(), 'secret.md')
    fs.writeFileSync(outside, 'secret')
    fs.mkdirSync(path.join(root, 'artifacts', 'T-1'))
    fs.symlinkSync(outside, path.join(root, 'artifacts', 'T-1', 'link.md'))
    expect((await loadRegister(files)).artifacts).toEqual([])
  })

  it('skips symlinked entries that leave the register, dangling links and dot files', async () => {
    const { root, files } = makeProject(fixture())
    const outside = path.join(tempDir(), 'T-out.md')
    fs.writeFileSync(outside, '---\nid: T-out\ntitle: out\nstatus: open\n---\n')
    fs.symlinkSync(outside, path.join(root, 'tasks', 'T-out.md'))
    fs.symlinkSync(path.join(root, 'tasks', 'nowhere.md'), path.join(root, 'tasks', 'T-dangling.md'))
    fs.symlinkSync(path.join(root, 'tasks'), path.join(root, 'artifacts', 'loop'))
    fs.writeFileSync(path.join(root, 'artifacts', '.DS_Store'), 'x')
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, '.DS_Store'), 'x')
    const reg = await loadRegister(files)
    expect(reg.tasks.map((t) => t.id)).toEqual([TASK_ID])
    expect(reg.artifacts.map((a) => a.path)).toEqual([`artifacts/${TASK_ID}/retry-report.md`])
  })

})

describe.each(BACKENDS)('titles on %s', (backend) => {
describe('titleOf', () => {
  it('uses the title field for a task and the id for a memory', async () => {
    const reg = await loadRegister(makeFx(backend, fixture()).files)
    expect(titleOf(reg.tasks[0])).toBe('Flaky e2e login test')
    expect(reg.tasks[0].title).toBe('Flaky e2e login test')
    expect(titleOf(reg.memory[0])).toBe(TASK_ID)
  })

  it('uses the first sentence of the rule for a mistake', async () => {
    const files = fixture()
    files[MISTAKE_FILE] = files[MISTAKE_FILE].replace(
      'Refresh the token before each login step.',
      'Refresh the token | before\neach login step. It expires after five minutes.',
    )
    const m = (await loadRegister(makeFx(backend, files).files)).mistakes[0]
    expect(titleOf(m)).toBe('Refresh the token before each login step.')
    expect(m.title).toBe('Refresh the token before each login step.')
    expect(ruleOf(m)).toBe('Refresh the token before each login step.')
  })

  it('falls back to the slug of the file name when a mistake has no rule', async () => {
    const files = fixture()
    files[MISTAKE_FILE] = files[MISTAKE_FILE].replace(
      'Refresh the token before each login step.\n',
      '<!-- First sentence must stand alone: it is copied into mistakes/index. -->\n',
    )
    files['mistakes/M-odd.md'] = '---\nid: M-9\ntask: T-1\n---\nno sections\n'
    const reg = await loadRegister(makeFx(backend, files).files)
    const m = reg.mistakes.find((x) => x.id === MISTAKE_ID)!
    expect(ruleOf(m)).toBe('')
    expect(m.title).toBe('token expiry')
    expect(reg.mistakes.find((x) => x.id === 'M-9')!.title).toBe('M-9')
  })
})

describe('spec v0.3', () => {
  const load = (files: Record<string, string>) => loadRegister(makeFx(backend, files).files)
  const byId = (reg: Awaited<ReturnType<typeof loadRegister>>, id: string) => reg.tasks.find((t) => t.id === id)!

  it('has a fifth folder, sprints, and a sixth, learnings', async () => {
    expect(FOLDERS).toEqual(['tasks', 'memory', 'mistakes', 'artifacts', 'sprints', 'learnings'])
  })

  it('loads a register with no sprints or history folder as before', async () => {
    const reg = await load(fixtureV2())
    expect(reg.sprints).toEqual([])
    expect(reg.indexes.sprints).toEqual([])
    expect(parentOf(reg.tasks[0])).toBe('')
    expect(sprintOf(reg.tasks[0])).toBe('')
    expect(priorityOf(reg.tasks[0])).toBe('normal')
  })

  it('loads a child task file with its parent, and a task\'s sprint and priority', async () => {
    const reg = await load(fixtureV3())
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

  it('reads an unknown or empty priority as normal', async () => {
    const files = fixtureV3()
    files[TASK_FILE] = files[TASK_FILE].replace('priority: high', 'priority: urgent')
    expect(priorityOf((await load(files)).tasks[0])).toBe('normal')
    files[TASK_FILE] = files[TASK_FILE].replace('priority: urgent', 'priority:      # optional')
    expect(priorityOf((await load(files)).tasks[0])).toBe('normal')
  })

  it('lists a task\'s children, telling file children from inline ones', async () => {
    const reg = await load(fixtureV3())
    const kids = childrenOf(reg, byId(reg, TASK_ID))
    expect(kids.map((k) => [k.id, k.title, k.task?.path])).toEqual([
      [CHILD_ID, 'retry wrapper', CHILD_FILE],
      [`${TASK_ID}.2`, 'tune timeouts', undefined],
    ])
    expect(fileChildrenOf(reg, byId(reg, TASK_ID)).map((t) => t.id)).toEqual([CHILD_ID])
    expect(childrenOf(reg, byId(reg, CHILD_ID))).toEqual([])
  })

  it('lists a file child whose heading is missing from the parent, and ignores other headings', async () => {
    const files = fixtureV3()
    files[TASK_FILE] = files[TASK_FILE]
      .replace(`### ${TASK_ID}.1 — retry wrapper\n`, '### Not a child\n<!-- ### T-x.1 — example -->\n')
    const reg = await load(files)
    expect(childrenOf(reg, byId(reg, TASK_ID)).map((k) => [k.id, Boolean(k.task)])).toEqual([
      [`${TASK_ID}.2`, false],
      [CHILD_ID, true],
    ])
  })

  it('keeps the older inline-only shape valid: every child of a v0.2 task is inline', async () => {
    const reg = await load(fixtureV2())
    expect(childrenOf(reg, reg.tasks[0])).toEqual([{ id: `${TASK_ID}.1`, title: 'retry wrapper' }])
  })

  it('finds a subtask\'s memory: its own file, or its parent\'s', async () => {
    const files = fixtureV3()
    let reg = await load(files)
    expect(memoryOf(reg, byId(reg, CHILD_ID))?.path).toBe(`memory/${TASK_ID}.md`)
    expect(memoryOf(reg, byId(reg, TASK_ID))?.path).toBe(`memory/${TASK_ID}.md`)
    files[`memory/${CHILD_ID}.md`] = `---\ntask: ${CHILD_ID}\nagent: codex\nupdated: 2026-10-01\ncommit:\n---\n## Done\n`
    reg = await load(files)
    expect(memoryOf(reg, byId(reg, CHILD_ID))?.path).toBe(`memory/${CHILD_ID}.md`)
  })

  it('loads sprints and the sprints index', async () => {
    const reg = await load(fixtureV3())
    expect(reg.sprints).toHaveLength(1)
    const s = reg.sprints[0]
    expect([s.kind, s.id, s.path, s.title, s.error]).toEqual(['sprint', SPRINT_ID, SPRINT_FILE, 'Board foundations', undefined])
    expect([str(s.data.start), str(s.data.end), str(s.data.status)]).toEqual(['2026-10-06', '2026-10-19', 'active'])
    expect(reg.indexes.sprints).toEqual([
      { id: SPRINT_ID, title: 'Board foundations', status: 'active', updated: '2026-10-06', path: SPRINT_FILE },
    ])
    const bad = (await load({ 'sprints/S-1-x.md': '---\nid: S-1\n---\n' })).sprints[0]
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
  const statuses = async (f: Record<string, string>) => {
    const reg = await loadRegister(makeFx(backend, f).files)
    return reg.tasks.map((t) => [t.id, str(t.data.status), effectiveStatus(reg, t), blockedByParent(reg, t)])
  }

  it('makes every unfinished child of a blocked parent effectively blocked, without changing its own status', async () => {
    expect(await statuses(files('blocked'))).toEqual([
      [TASK_ID, 'blocked', 'blocked', false],
      [CHILD_ID, 'open', 'blocked', true],
      [second, 'in progress', 'blocked', true],
    ])
  })

  it('gives each child its own status back when the parent is unblocked, with no change to the child files', async () => {
    const fx = makeFx(backend, files('blocked'))
    const before = await fx.read(CHILD_FILE)
    await fx.put(TASK_FILE, (await fx.read(TASK_FILE)).replace('status: blocked', 'status: in progress'))
    const reg = await loadRegister(fx.files)
    expect(reg.tasks.map((t) => effectiveStatus(reg, t))).toEqual(['in progress', 'open', 'in progress'])
    expect(await fx.read(CHILD_FILE)).toBe(before)
  })

  it('leaves the siblings and the parent alone when one child is blocked', async () => {
    expect(await statuses(files('in progress', 'blocked'))).toEqual([
      [TASK_ID, 'in progress', 'in progress', false],
      [CHILD_ID, 'blocked', 'blocked', false],
      [second, 'in progress', 'in progress', false],
    ])
  })

  it('leaves a done or dropped child of a blocked parent as it is', async () => {
    expect((await statuses(files('blocked', 'done')))[1]).toEqual([CHILD_ID, 'done', 'done', false])
    expect((await statuses(files('blocked', 'dropped')))[1]).toEqual([CHILD_ID, 'dropped', 'dropped', false])
  })

  it('counts a parent\'s blocked children', async () => {
    const count = async (f: Record<string, string>) => {
      const reg = await loadRegister(makeFx(backend, f).files)
      return blockedChildCount(reg, reg.tasks[0])
    }
    expect(await count(files('in progress'))).toBe(0)
    expect(await count(files('in progress', 'blocked'))).toBe(1)
    expect(await count(files('blocked', 'done'))).toBe(1)
    expect(await count(files('blocked'))).toBe(2)
    expect(await count(fixtureV2())).toBe(0)
  })
})
})

describe.each(BACKENDS)('learnings (%s)', (backend) => {
  const [A, B, C, D, E] = ['L-20261201-sz-1', 'L-20261202-ak-1', 'L-20261203-sz-1', 'L-20261204-zr-1', 'L-20261205-zr-1']
  const files = () => register([{ id: 'T-20261001-sz-1' }], {
    'learnings/index': '# One line per entry\n',
    [`learnings/${A}-tokens.md`]: learningFile(A, 'T-20261001-sz-1', ['auth', 'tokens'], 'Tokens rotate hourly.'),
    [`learnings/${B}-tokens.md`]: learningFile(B, 'T-20261001-sz-1', ['auth'], 'Tokens rotate every 15 minutes.', [A]),
    [`learnings/${C}-untagged.md`]: learningFile(C, 'T-20261001-sz-1', [], 'The build needs Node 20.'),
    // `supersedes` written as one plain value, not a list.
    [`learnings/${D}-deploy.md`]: learningFile(D, 'T-20261001-sz-1', ['deploy'], 'Deploys go out on merge.', C),
    // Does not parse as a learning (no task): it supersedes nothing and adds no topic.
    [`learnings/${E}-broken.md`]: `---\nid: ${E}\ntags: [zzz]\nsupersedes: [${B}]\n---\n## What is true\nBroken.\n`,
    'learnings/.hidden.md': 'ignored',
    'learnings/notes.txt': 'ignored',
  })

  it('loads each learning with its first sentence as its title', async () => {
    const reg = await loadRegister(makeFx(backend, files()).files)
    expect(reg.learnings.map((l) => l.id)).toEqual([A, B, C, D, E])
    expect(reg.learnings[0]).toMatchObject({ kind: 'learning', path: `learnings/${A}-tokens.md`, title: 'Tokens rotate hourly.' })
    expect(reg.learnings[4].error).toBe('missing required field: task')
    expect(reg.indexes.learnings).toEqual([])
  })

  it('works out which are superseded from the others, never from the file itself', async () => {
    const reg = await loadRegister(makeFx(backend, files()).files)
    expect([...supersededIds(reg)].sort()).toEqual([A, C])
    expect(reg.learnings.map((l) => learningStatus(reg, l))).toEqual(['superseded', 'active', 'superseded', 'active', 'active'])
  })

  it('lists the topics: the first tag of each learning that parses, once, sorted', async () => {
    const reg = await loadRegister(makeFx(backend, files()).files)
    expect(topicsOf(reg)).toEqual(['auth', 'deploy'])
  })

  it('gives a topic the same clean form the contents page writes', async () => {
    const reg = await loadRegister(makeFx(backend, register([{ id: 'T-20261001-sz-1' }], {
      'learnings/L-20261206-sz-1-x.md': learningFile('L-20261206-sz-1', 'T-20261001-sz-1', ['"a|b"'], 'Odd tag.'),
      'learnings/L-20261206-sz-2-x.md': '---\nid: L-20261206-sz-2\ntask: T-20261001-sz-1\ntags:\n  a: 1\n---\n## What is true\nTags is a map.\n',
    })).files)
    expect(topicsOf(reg)).toEqual(['a b'])
  })

  it('a register with no learnings folder has none, and is not an error', async () => {
    const reg = await loadRegister(makeFx(backend, register([{ id: 'T-20261001-sz-1' }])).files)
    expect(reg.learnings).toEqual([])
    expect(reg.indexes.learnings).toEqual([])
    expect([...supersededIds(reg)]).toEqual([])
    expect(topicsOf(reg)).toEqual([])
  })

  it('falls back to the slug, then the ID, when nothing is under "What is true"', () => {
    expect(titleOf({ kind: 'learning', id: A, path: `learnings/${A}-tokens-rotate.md`, data: {}, body: '## What is true\n\n## How we know\nx\n' })).toBe('tokens rotate')
    expect(titleOf({ kind: 'learning', id: A, path: `learnings/${A}.md`, data: {}, body: '' })).toBe(A)
  })
})
