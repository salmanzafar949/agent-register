import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fillBlock, findBlock, ensureBlock } from '../lib/block.mjs'
import { readSource } from '../lib/source.mjs'
import { project } from './helpers.mjs'

const o = { initials: 'sz', sync: 'none. The register is local to this machine and git-ignored.', board: 'none', project: 'code, in Git', workflow: false, docs: false }
const older = readFileSync(new URL('./fixtures/block-0.4.md', import.meta.url), 'utf8')

test('fills the last two lines, word for word', async () => {
  const block = await readSource('AGENTS-BLOCK.md')
  const sync = `rclone sync .register "remote:a\\b" --exclude '$RECYCLE' && echo $& $1 $$`
  const board = 'Jira, ids like SHOP-123 ($& kept)'
  const out = fillBlock(block, { initials: 'sz', sync, board, project: 'research notes ($1), not in Git' })
  assert.ok(out.endsWith(`Initials: sz\nSync: ${sync}\nBoard: ${board}\nProject: research notes ($1), not in Git\n`), out.slice(-200))
  assert.equal(out.split('\n').length, block.split('\n').length)
  assert.ok(out.startsWith('## Agent Register (required for every task)\n'))
})

test('no AGENTS.md: creates it with the block', async (t) => {
  const p = await project(t)
  assert.deepEqual(await ensureBlock(p.dir, o), { file: 'AGENTS.md', action: 'created' })
  const text = await p.read('AGENTS.md')
  assert.match(text, /^## Agent Register \(required for every task\)/m)
  assert.ok(text.endsWith(`Initials: sz\nSync: ${o.sync}\nBoard: none\nProject: code, in Git\n`))
})

test('existing AGENTS.md without a final newline: block follows one blank line', async (t) => {
  const p = await project(t)
  await p.write('AGENTS.md', '# Mine\n\nRules.')
  assert.equal((await ensureBlock(p.dir, o)).action, 'appended')
  assert.ok((await p.read('AGENTS.md')).startsWith('# Mine\n\nRules.\n\n## Agent Register'))
})

test('existing AGENTS.md ending in blank lines gets exactly one blank line before the block', async (t) => {
  const p = await project(t)
  await p.write('AGENTS.md', '# Mine\n\n\n')
  await ensureBlock(p.dir, o)
  assert.ok((await p.read('AGENTS.md')).startsWith('# Mine\n\n## Agent Register'))
})

test('a CRLF file keeps its line endings and gains the block', async (t) => {
  const p = await project(t)
  await p.write('AGENTS.md', '# Mine\r\nRules.\r\n')
  await ensureBlock(p.dir, o)
  const text = await p.read('AGENTS.md')
  assert.ok(text.startsWith('# Mine\r\nRules.\r\n\r\n## Agent Register'), JSON.stringify(text.slice(0, 60)))
  assert.equal(/[^\r]\n/.test(text), false, 'every line ends with CRLF')
})

test('current block present: kept, file unchanged', async (t) => {
  const p = await project(t)
  await ensureBlock(p.dir, o)
  const before = await p.read('AGENTS.md')
  assert.equal((await ensureBlock(p.dir, { ...o, initials: 'ak' })).action, 'kept')
  assert.equal(await p.read('AGENTS.md'), before)
})

test('older block present: kept-older, file unchanged', async (t) => {
  const p = await project(t)
  await p.write('AGENTS.md', '# Mine\n\n' + older)
  assert.equal((await ensureBlock(p.dir, o)).action, 'kept-older')
  assert.equal(await p.read('AGENTS.md'), '# Mine\n\n' + older)
})

test('findBlock', async () => {
  assert.equal(findBlock('# Mine\n\nSee the Agent Register docs.\n'), 'none')
  assert.equal(findBlock(older), 'older')
  assert.equal(findBlock(await readSource('AGENTS-BLOCK.md')), 'current')
  // A block that knows learnings but not the templates folder is older too.
  assert.equal(findBlock((await readSource('AGENTS-BLOCK.md')).replaceAll('.register/templates/', 'the templates')), 'older')
})

test('workflow: both blocks, the work loop second', async (t) => {
  const p = await project(t)
  await ensureBlock(p.dir, { ...o, workflow: true })
  const text = await p.read('AGENTS.md')
  assert.ok(text.indexOf('## Work loop') > text.indexOf('Sync: '))
  assert.ok(text.endsWith('\n') && !text.endsWith('\n\n'))
})

test('AGENTS.md that links outside the project is left alone', async (t) => {
  const { symlink } = await import('node:fs/promises')
  const p = await project(t)
  const out = await project(t)
  await out.write('shared-agents.md', '# Shared\n')
  await symlink(out.at('shared-agents.md'), p.at('AGENTS.md'))
  assert.deepEqual(await ensureBlock(p.dir, o), { file: 'AGENTS.md', action: 'outside' })
  assert.equal(await out.read('shared-agents.md'), '# Shared\n')
})

test('AGENTS.md that links to a file inside the project gets the block there', async (t) => {
  const { symlink } = await import('node:fs/promises')
  const p = await project(t)
  await p.write('docs/agents.md', '# Mine\n')
  await symlink('docs/agents.md', p.at('AGENTS.md'))
  assert.equal((await ensureBlock(p.dir, o)).action, 'appended')
  assert.match(await p.read('docs/agents.md'), /^## Agent Register/m)
})

test('docs: the documentation block follows the main block, after the work loop when both are asked for', async (t) => {
  const p = await project(t)
  assert.deepEqual(await ensureBlock(p.dir, { ...o, docs: true, workflow: true }), { file: 'AGENTS.md', action: 'created', docsBlock: 'added' })
  const text = await p.read('AGENTS.md')
  assert.ok(text.indexOf('## Work loop') > text.indexOf('Project: '))
  assert.ok(text.indexOf('## Product documentation') > text.indexOf('## Work loop'))
  assert.ok(text.endsWith('write none.\n'))
})

test('docs asked for on a project that already has the block: only the documentation block is added, once', async (t) => {
  const p = await project(t)
  await ensureBlock(p.dir, o)
  const before = await p.read('AGENTS.md')
  assert.deepEqual(await ensureBlock(p.dir, { ...o, docs: true }), { file: 'AGENTS.md', action: 'kept', docsBlock: 'added' })
  const after = await p.read('AGENTS.md')
  assert.ok(after.startsWith(before.trimEnd() + '\n\n## Product documentation\n'))
  assert.deepEqual(await ensureBlock(p.dir, { ...o, docs: true }), { file: 'AGENTS.md', action: 'kept', docsBlock: 'kept' })
  assert.equal(await p.read('AGENTS.md'), after)
})

test('a block without the Board line is older', async () => {
  const current = await readSource('AGENTS-BLOCK.md')
  assert.equal(findBlock(current.replace(/^Board:.*\n/m, '')), 'older')
})

test('a block without the Project line is older', async () => {
  const current = await readSource('AGENTS-BLOCK.md')
  assert.equal(findBlock(current.replace(/^Project:.*\n/m, '')), 'older')
})

test('a block written before the quick path is older, and is still never touched', async (t) => {
  const before = readFileSync(new URL('./fixtures/block-0.5.md', import.meta.url), 'utf8')
  assert.equal(findBlock(before), 'older')
  assert.equal(findBlock(await readSource('AGENTS-BLOCK.md')), 'current')
  const p = await project(t)
  await p.write('AGENTS.md', '# Mine\n\n' + before)
  const r = await ensureBlock(p.dir, { initials: 'sz', sync: 'none' })
  assert.equal(r.action, 'kept-older')
  assert.equal(await p.read('AGENTS.md'), '# Mine\n\n' + before)
})
