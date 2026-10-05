import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { str } from '../src/core/parse'
import { PathEscapeError, registerRoot, resolveInside } from '../src/core/paths'
import { RegisterNotFoundError, loadRegister, ruleOf, titleOf } from '../src/core/register'
import { MISTAKE_FILE, MISTAKE_ID, TASK_FILE, TASK_ID, fixture, fixtureV2, makeProject, tempDir } from './helpers'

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
