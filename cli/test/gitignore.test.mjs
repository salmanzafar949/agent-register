import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { ensureIgnored } from '../lib/gitignore.mjs'
import { project } from './helpers.mjs'

test('no .gitignore, not a git repository: created', async (t) => {
  const p = await project(t)
  assert.deepEqual(await ensureIgnored(p.dir, { commit: false }), { action: 'added' })
  assert.equal(await p.read('.gitignore'), '.register/\n')
})

test('appended to a file with no final newline', async (t) => {
  const p = await project(t)
  await p.write('.gitignore', 'node_modules')
  await ensureIgnored(p.dir, { commit: false })
  assert.equal(await p.read('.gitignore'), 'node_modules\n.register/\n')
})

test('a CRLF .gitignore keeps its line endings', async (t) => {
  const p = await project(t)
  await p.write('.gitignore', 'node_modules\r\n')
  await ensureIgnored(p.dir, { commit: false })
  assert.equal(await p.read('.gitignore'), 'node_modules\r\n.register/\r\n')
})

test('already ignored, under any spelling: kept', async (t) => {
  const p = await project(t)
  for (const line of ['.register/', '.register', '/.register/', '/.register', '.register/*', '  .register/  ', '.register/\r']) {
    await p.write('.gitignore', `node_modules\n${line}\n`)
    assert.equal((await ensureIgnored(p.dir, { commit: false })).action, 'kept', line)
    assert.equal(await p.read('.gitignore'), `node_modules\n${line}\n`)
  }
})

test('a line that only looks similar does not count', async (t) => {
  const p = await project(t)
  for (const line of ['# .register/', '.register-old/', '!.register/', 'docs/.registerx']) {
    await p.write('.gitignore', line + '\n')
    assert.equal((await ensureIgnored(p.dir, { commit: false })).action, 'added', line)
  }
})

test('--commit: nothing is written', async (t) => {
  const p = await project(t)
  assert.equal((await ensureIgnored(p.dir, { commit: true })).action, 'committed')
  assert.equal(await p.exists('.gitignore'), false)
})

test('git already tracks .register/: tracked, nothing written', async (t) => {
  const p = await project(t)
  await p.write('.register/tasks/index', '# header\n')
  const git = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...a], { cwd: p.dir, stdio: 'ignore' })
  git('init', '-q'); git('add', '.register'); git('commit', '-q', '-m', 'register')
  assert.equal((await ensureIgnored(p.dir, { commit: false })).action, 'tracked')
  assert.equal(await p.exists('.gitignore'), false)
})

test('a git repository that does not track .register/: added', async (t) => {
  const p = await project(t)
  execFileSync('git', ['init', '-q'], { cwd: p.dir, stdio: 'ignore' })
  assert.equal((await ensureIgnored(p.dir, { commit: false })).action, 'added')
})

test('git is not installed: behaves as outside a repository', async (t) => {
  const p = await project(t)
  await mkdir(p.at('emptybin'))
  assert.equal((await ensureIgnored(p.dir, { commit: false, env: { PATH: p.at('emptybin') } })).action, 'added')
  assert.equal(await p.read('.gitignore'), '.register/\n')
})

test('.gitignore that links outside the project is left alone', async (t) => {
  const { symlink } = await import('node:fs/promises')
  const p = await project(t)
  const out = await project(t)
  await out.write('gi', 'node_modules\n')
  await symlink(out.at('gi'), p.at('.gitignore'))
  assert.deepEqual(await ensureIgnored(p.dir, { commit: false }), { action: 'outside' })
  assert.equal(await out.read('gi'), 'node_modules\n')
})
