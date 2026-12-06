import { test } from 'node:test'
import assert from 'node:assert/strict'
import { symlink, mkdir } from 'node:fs/promises'
import { ensurePointers } from '../lib/pointers.mjs'
import { TOOLS } from '../tools.mjs'
import { project } from './helpers.mjs'

const gemini = TOOLS.find((t) => t.id === 'gemini')

test('the tool table is well formed', () => {
  const ids = TOOLS.map((t) => t.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ['claude', 'codex', 'cursor', 'grok', 'copilot', 'windsurf', 'antigravity', 'gemini']) assert.ok(ids.includes(id), id)
  for (const t of TOOLS) {
    assert.ok(t.name && t.reads, t.id)
    assert.match(t.docs, /^https:\/\//, `${t.id} has a documentation link`)
    if (t.pointer) { assert.ok(t.pointer.file && t.pointer.line.includes('AGENTS.md'), t.id); assert.match(t.when, /^(always|detected)$/) }
  }
  assert.deepEqual(TOOLS.filter((t) => t.pointer).map((t) => t.id).sort(), ['claude', 'gemini'])
})

test('empty project: CLAUDE.md only', async (t) => {
  const p = await project(t)
  assert.deepEqual(await ensurePointers(p.dir, {}), { written: ['CLAUDE.md'], kept: [], skipped: [] })
  assert.equal(await p.read('CLAUDE.md'), '@AGENTS.md\n')
  assert.equal(await p.exists('GEMINI.md'), false)
})

test('an existing CLAUDE.md gains the line and keeps its text', async (t) => {
  const p = await project(t)
  await p.write('CLAUDE.md', '# Notes\nUse pnpm.\n')
  assert.deepEqual((await ensurePointers(p.dir, {})).written, ['CLAUDE.md'])
  assert.equal(await p.read('CLAUDE.md'), '# Notes\nUse pnpm.\n\n@AGENTS.md\n')
})

test('a file that already imports AGENTS.md is kept as it is', async (t) => {
  const p = await project(t)
  for (const text of ['@AGENTS.md\n', '@./AGENTS.md\n', '# Notes\nSee @AGENTS.md for the rules.\n', '@AGENTS.md']) {
    await p.write('CLAUDE.md', text)
    assert.deepEqual(await ensurePointers(p.dir, {}), { written: [], kept: ['CLAUDE.md'], skipped: [] }, text)
    assert.equal(await p.read('CLAUDE.md'), text)
  }
})

test('a mention of another file does not count as the import', async (t) => {
  const p = await project(t)
  await p.write('CLAUDE.md', 'See @docs/AGENTS.md.old and MYAGENTS.md\n')
  assert.deepEqual((await ensurePointers(p.dir, {})).written, ['CLAUDE.md'])
})

test('CLAUDE.md is a symlink to AGENTS.md: kept, and AGENTS.md is not written through it', async (t) => {
  const p = await project(t)
  await p.write('AGENTS.md', 'X\n')
  await symlink('AGENTS.md', p.at('CLAUDE.md'))
  assert.deepEqual(await ensurePointers(p.dir, {}), { written: [], kept: ['CLAUDE.md'], skipped: [] })
  assert.equal(await p.read('AGENTS.md'), 'X\n')
})

test('CLAUDE.md is a symlink to a file that does not exist yet: kept', async (t) => {
  const p = await project(t)
  await symlink('AGENTS.md', p.at('CLAUDE.md'))
  assert.deepEqual(await ensurePointers(p.dir, {}), { written: [], kept: ['CLAUDE.md'], skipped: [] })
  assert.equal(await p.exists('AGENTS.md'), false)
})

test('GEMINI.md is written when the project uses Gemini, or when asked for', async (t) => {
  const a = await project(t)
  await mkdir(a.at('.gemini'))
  assert.deepEqual((await ensurePointers(a.dir, {})).written, ['CLAUDE.md', 'GEMINI.md'])
  assert.equal(await a.read('GEMINI.md'), gemini.pointer.line + '\n')

  const b = await project(t)
  await b.write('GEMINI.md', '# Gemini notes\n')
  await ensurePointers(b.dir, {})
  assert.equal(await b.read('GEMINI.md'), `# Gemini notes\n\n${gemini.pointer.line}\n`)

  const c = await project(t)
  assert.ok((await ensurePointers(c.dir, { tools: ['gemini'] })).written.includes('GEMINI.md'))
})

test('an unknown tool is refused before anything is written', async (t) => {
  const p = await project(t)
  await assert.rejects(ensurePointers(p.dir, { tools: ['gemini', 'emacs'] }), /Unknown tool: emacs\. Known: /)
  assert.equal(await p.exists('CLAUDE.md'), false)
  assert.equal(await p.exists('GEMINI.md'), false)
})

test('a tool that reads AGENTS.md itself is accepted and writes nothing extra', async (t) => {
  const p = await project(t)
  assert.deepEqual((await ensurePointers(p.dir, { tools: ['cursor', 'codex'] })).written, ['CLAUDE.md'])
})

test('AGENTS.md is a symlink to CLAUDE.md: CLAUDE.md is not made to import itself', async (t) => {
  const p = await project(t)
  await p.write('CLAUDE.md', '# Rules\n')
  await symlink('CLAUDE.md', p.at('AGENTS.md'))
  assert.deepEqual(await ensurePointers(p.dir, {}), { written: [], kept: ['CLAUDE.md'], skipped: [] })
  assert.equal(await p.read('CLAUDE.md'), '# Rules\n')
})

test('a pointer file that links outside the project is skipped, and the outside file is untouched', async (t) => {
  const p = await project(t)
  const out = await project(t)
  await out.write('shared.md', '# Shared\n')
  await symlink(out.at('shared.md'), p.at('CLAUDE.md'))
  assert.deepEqual(await ensurePointers(p.dir, {}), { written: [], kept: [], skipped: ['CLAUDE.md'] })
  assert.equal(await out.read('shared.md'), '# Shared\n')
})
