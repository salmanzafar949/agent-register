import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureRegister, FOLDERS, TEMPLATES } from '../lib/register.mjs'
import { readSource } from '../lib/source.mjs'
import { project } from './helpers.mjs'

test('creates everything in an empty folder', async (t) => {
  const p = await project(t)
  const r = await ensureRegister(p.dir)
  for (const f of FOLDERS) assert.equal(await p.read(`.register/${f}/index`), await readSource('templates/index'))
  assert.equal(await p.read('.register/index'), await readSource('templates/contents.md'))
  assert.equal(r.created.length, 12)
  assert.deepEqual(r.kept, [])
  assert.equal(await p.exists('.register/history'), false)
  // The file formats, for an agent to copy: a new register has no file to learn the shape from.
  for (const t of TEMPLATES) assert.equal(await p.read(`.register/templates/${t}`), await readSource(`templates/${t}`))
  assert.deepEqual([...TEMPLATES].sort(), ['learning.md', 'memory.md', 'mistake.md', 'sprint.md', 'task.md'])
  assert.match(await p.read('.register/tasks/index'), /^# - id \| title \| status \| last updated \| path$/m)
})

test('adds only what a 0.4 register lacks', async (t) => {
  const p = await project(t)
  const header = await readSource('templates/index')
  const line = '- T-20261001-sz-1 | Flaky login | open | 2026-10-01 | tasks/T-20261001-sz-1-flaky-login.md\n'
  for (const f of ['artifacts', 'memory', 'mistakes', 'sprints']) await p.write(`.register/${f}/index`, header)
  await p.write('.register/tasks/index', header + line)
  const r = await ensureRegister(p.dir)
  assert.deepEqual(r.created.filter((f) => !f.startsWith('.register/templates/')).sort(), ['.register/index', '.register/learnings/index'])
  assert.equal(r.created.filter((f) => f.startsWith('.register/templates/')).length, 5)
  assert.equal(r.kept.length, 5)
  assert.equal(await p.read('.register/tasks/index'), header + line)
})

test('a second run changes nothing', async (t) => {
  const p = await project(t)
  await ensureRegister(p.dir)
  await p.write('.register/index', 'edited by hand\n')
  const r = await ensureRegister(p.dir)
  assert.deepEqual(r.created, [])
  assert.equal(r.kept.length, 12)
  assert.equal(await p.read('.register/index'), 'edited by hand\n')
})

test('.register that is a file is refused', async (t) => {
  const p = await project(t)
  await p.write('.register', 'not a folder')
  await assert.rejects(ensureRegister(p.dir), /\.register exists and is not a folder/)
})

test('.register that links to a folder elsewhere is used, and the result says where', async (t) => {
  const { symlink } = await import('node:fs/promises')
  const p = await project(t)
  const out = await project(t)
  await symlink(out.dir, p.at('.register'))
  const r = await ensureRegister(p.dir)
  assert.equal(r.created.length, 12)
  assert.equal(r.linkedTo, out.dir)
  assert.equal(await out.exists('learnings/index'), true)
  assert.equal((await ensureRegister((await project(t)).dir)).linkedTo, undefined)
})

test('a template a person changed is left as it is', async (t) => {
  const p = await project(t)
  await p.write('.register/templates/task.md', 'ours\n')
  const r = await ensureRegister(p.dir)
  assert.equal(await p.read('.register/templates/task.md'), 'ours\n')
  assert.ok(r.kept.includes('.register/templates/task.md'))
})

test('.register/templates that links out of the project is not written through', async (t) => {
  const { symlink } = await import('node:fs/promises')
  const p = await project(t)
  const out = await project(t)
  await p.write('.register/tasks/index', 'x\n')
  await symlink(out.dir, p.at('.register/templates'))
  const r = await ensureRegister(p.dir)
  assert.equal(await out.exists('task.md'), false)
  assert.deepEqual(r.skipped, ['.register/templates'])
})
