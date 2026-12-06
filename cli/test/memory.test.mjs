import { test } from 'node:test'
import assert from 'node:assert/strict'
import { symlink, mkdir } from 'node:fs/promises'
import { importMemory } from '../lib/memory.mjs'
import { ensureRegister } from '../lib/register.mjs'
import { project } from './helpers.mjs'

const TODAY = '2026-12-06'
async function withRegister(t) {
  const p = await project(t)
  await ensureRegister(p.dir)
  return p
}

test('no .memory folder: nothing happens', async (t) => {
  const p = await withRegister(t)
  assert.deepEqual(await importMemory(p.dir, TODAY), { action: 'none' })
  assert.equal(await p.exists('.register/artifacts/imported-memory'), false)
})

test('files move with their folders, get index lines, and .memory/ is removed', async (t) => {
  const p = await withRegister(t)
  await p.write('.memory/session-1.md', 'one')
  await p.write('.memory/2026/october/notes.md', 'two')
  await p.write('.memory/data.json', '{}')
  const r = await importMemory(p.dir, TODAY)
  assert.deepEqual(r, { action: 'moved', moved: 3, renamed: 0, skipped: [], removed: true })
  assert.equal(await p.read('.register/artifacts/imported-memory/session-1.md'), 'one')
  assert.equal(await p.read('.register/artifacts/imported-memory/2026/october/notes.md'), 'two')
  assert.equal(await p.exists('.memory'), false)
  const index = await p.read('.register/artifacts/index')
  assert.ok(index.includes('- imported-memory | notes.md | md | 2026-12-06 | artifacts/imported-memory/2026/october/notes.md\n'))
  assert.ok(index.includes('- imported-memory | data.json | json | 2026-12-06 | artifacts/imported-memory/data.json\n'))
  assert.ok(index.startsWith('# One line per entry'), 'the header is kept')
})

test('never overwrites: a taken name gets (2)', async (t) => {
  const p = await withRegister(t)
  await p.write('.register/artifacts/imported-memory/notes.md', 'already here')
  await p.write('.memory/notes.md', 'new')
  const r = await importMemory(p.dir, TODAY)
  assert.equal(r.renamed, 1)
  assert.equal(await p.read('.register/artifacts/imported-memory/notes.md'), 'already here')
  assert.equal(await p.read('.register/artifacts/imported-memory/notes (2).md'), 'new')
})

test('running it again after a move does nothing', async (t) => {
  const p = await withRegister(t)
  await p.write('.memory/a.md', 'a')
  await importMemory(p.dir, TODAY)
  const index = await p.read('.register/artifacts/index')
  assert.deepEqual(await importMemory(p.dir, TODAY), { action: 'none' })
  assert.equal(await p.read('.register/artifacts/index'), index)
})

test('a link inside .memory is not followed or moved, and .memory/ stays', async (t) => {
  const p = await withRegister(t)
  const out = await project(t)
  await out.write('secret.md', 'outside')
  await p.write('.memory/a.md', 'a')
  await symlink(out.at('secret.md'), p.at('.memory/link.md'))
  const r = await importMemory(p.dir, TODAY)
  assert.equal(r.moved, 1)
  assert.deepEqual(r.skipped, ['link.md'])
  assert.equal(r.removed, false)
  assert.equal(await p.exists('.memory/link.md'), true)
  assert.equal(await out.read('secret.md'), 'outside')
})

test('.memory that is a link, or a file, is left alone', async (t) => {
  const p = await withRegister(t)
  const out = await project(t)
  await out.write('a.md', 'a')
  await symlink(out.dir, p.at('.memory'))
  assert.deepEqual(await importMemory(p.dir, TODAY), { action: 'not-a-folder' })
  assert.equal(await out.read('a.md'), 'a')
  const q = await withRegister(t)
  await q.write('.memory', 'a file')
  assert.deepEqual(await importMemory(q.dir, TODAY), { action: 'not-a-folder' })
})

test('a destination that links out of the project stops the move before anything moves', async (t) => {
  const p = await withRegister(t)
  const out = await project(t)
  await symlink(out.dir, p.at('.register/artifacts/imported-memory'))
  await p.write('.memory/a.md', 'a')
  assert.deepEqual(await importMemory(p.dir, TODAY), { action: 'destination-outside' })
  assert.equal(await p.read('.memory/a.md'), 'a')
  assert.equal(await out.exists('a.md'), false)
})

test('an empty .memory folder is removed', async (t) => {
  const p = await withRegister(t)
  await mkdir(p.at('.memory/empty'), { recursive: true })
  assert.deepEqual(await importMemory(p.dir, TODAY), { action: 'moved', moved: 0, renamed: 0, skipped: [], removed: true })
  assert.equal(await p.exists('.memory'), false)
})

test('a file whose name starts with a dot moves but gets no index line', async (t) => {
  const p = await withRegister(t)
  await p.write('.memory/.DS_Store', 'x')
  await importMemory(p.dir, TODAY)
  assert.equal(await p.exists('.register/artifacts/imported-memory/.DS_Store'), true)
  assert.doesNotMatch(await p.read('.register/artifacts/index'), /DS_Store/)
})

test('a plain memory/ folder can be moved too, into the same place', async (t) => {
  const p = await withRegister(t)
  await p.write('memory/a.md', 'a')
  const r = await importMemory(p.dir, TODAY, 'memory')
  assert.equal(r.moved, 1)
  assert.equal(await p.read('.register/artifacts/imported-memory/a.md'), 'a')
  assert.equal(await p.exists('memory'), false)
})

test('findMemoryFolders lists real folders with their file counts', async (t) => {
  const { findMemoryFolders } = await import('../lib/memory.mjs')
  const p = await project(t)
  assert.deepEqual(await findMemoryFolders(p.dir), [])
  await p.write('.memory/a.md', 'a'); await p.write('.memory/sub/b.md', 'b')
  await p.write('memory/c.md', 'c')
  assert.deepEqual(await findMemoryFolders(p.dir), [{ name: '.memory', files: 2 }, { name: 'memory', files: 1 }])
  const q = await project(t)
  await symlink(p.at('.memory'), q.at('.memory'))
  await q.write('memory', 'a file, not a folder')
  assert.deepEqual(await findMemoryFolders(q.dir), [])
})
