import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { detectProject, projectLine } from '../lib/detect.mjs'
import { project } from './helpers.mjs'

test('an empty folder is neither code nor in Git', async (t) => {
  const p = await project(t)
  assert.deepEqual(await detectProject(p.dir), { git: false, code: false, signs: [] })
})

test('a build file, or source files, make it a code project', async (t) => {
  for (const file of ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'Gemfile', 'app.csproj', 'Makefile', 'requirements.txt']) {
    const p = await project(t)
    await p.write(file, 'x')
    const d = await detectProject(p.dir)
    assert.equal(d.code, true, file)
    assert.deepEqual(d.signs, [file])
  }
  const s = await project(t)
  await s.write('src/main.py', 'print(1)')
  assert.deepEqual((await detectProject(s.dir)).signs, ['src/main.py'])
  const top = await project(t)
  await top.write('script.ts', 'x')
  assert.equal((await detectProject(top.dir)).code, true)
})

test('documents, data and pictures are not code', async (t) => {
  const p = await project(t)
  for (const f of ['notes.md', 'quotes/vendor-a.md', 'data/sales.csv', 'report.docx', 'README.md', 'plan.txt', 'img/logo.png', 'docs/guide.md']) await p.write(f, 'x')
  assert.deepEqual(await detectProject(p.dir), { git: false, code: false, signs: [] })
})

test('code inside node_modules, a hidden folder or .register does not count', async (t) => {
  const p = await project(t)
  await p.write('node_modules/x/index.js', 'x')
  await p.write('.venv/lib/a.py', 'x')
  await p.write('.register/artifacts/T-1/tool.py', 'x')
  assert.equal((await detectProject(p.dir)).code, false)
})

test('in Git when the folder, or a folder above it, has .git', async (t) => {
  const p = await project(t)
  await mkdir(p.at('.git'))
  assert.equal((await detectProject(p.dir)).git, true)
  await mkdir(p.at('deep/er'), { recursive: true })
  assert.equal((await detectProject(p.at('deep/er'))).git, true)
  const w = await project(t)
  await w.write('.git', 'gitdir: ../elsewhere')   // a worktree or a submodule
  assert.equal((await detectProject(w.dir)).git, true)
})

test('the Project line says what was found, or what the person said', () => {
  assert.equal(projectLine({ code: true, git: true }), 'code, in Git')
  assert.equal(projectLine({ code: true, git: false }), 'code, not in Git')
  assert.equal(projectLine({ code: false, git: true }), 'not code (documents and other files), in Git')
  assert.equal(projectLine({ code: false, git: false }), 'not code (documents and other files), not in Git')
  assert.equal(projectLine({ code: false, git: false }, 'market research for the 2027 plan'), 'market research for the 2027 plan, not in Git')
})
