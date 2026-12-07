// The questions asked at a terminal, driven by scripted answers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { init } from '../lib/init.mjs'
import { project } from './helpers.mjs'

const base = { command: 'init', commit: false, workflow: false, yes: false, keepMemory: false, noSkills: true, docs: false }
function terminal(replies) {
  const asked = []
  const said = []
  return {
    asked, said, isTTY: true,
    ask: async (q) => { asked.push(q); if (!replies.length) throw new Error(`no answer left for: ${q}`); return replies.shift() },
    log: (line) => said.push(line),
  }
}

test('asks initials, sharing and the work loop; defaults give a local register', async (t) => {
  const p = await project(t)
  const io = terminal(['sz', '', '', '', ''])
  await init(p.dir, base, io)
  assert.equal(io.asked.length, 5)
  const agents = await p.read('AGENTS.md')
  assert.match(agents, /^Initials: sz$/m)
  assert.match(agents, /^Sync: none\. The register is local/m)
  assert.doesNotMatch(agents, /## Work loop/)
  assert.equal(await p.read('.gitignore'), '.register/\n')
})

test('bad initials are asked for again, with the reason', async (t) => {
  const p = await project(t)
  const io = terminal(['S Z', '', ' AK ', '1', '', 'n', 'n'])
  await init(p.dir, base, io)
  assert.match(await p.read('AGENTS.md'), /^Initials: ak$/m)
  assert.equal(io.said.length, 2)
  assert.match(io.said[0], /2 to 8 lowercase/)
})

test('choice 2 asks for the sync text and writes it word for word', async (t) => {
  const p = await project(t)
  const io = terminal(['sz', '2', '', 'use the Drive MCP tool to copy .register/ to the team folder', '', 'y', 'n'])
  await init(p.dir, base, io)
  const agents = await p.read('AGENTS.md')
  assert.match(agents, /^Sync: use the Drive MCP tool to copy \.register\/ to the team folder$/m)
  assert.match(agents, /^## Work loop$/m)
})

test('choice 3 means committed: .gitignore is not written', async (t) => {
  const p = await project(t)
  await init(p.dir, base, terminal(['sz', '3', '', 'n', 'n']))
  assert.match(await p.read('AGENTS.md'), /^Sync: none\. The register is committed to Git\.$/m)
  assert.equal(await p.exists('.gitignore'), false)
})

test('an answer that is not 1, 2 or 3 is asked again', async (t) => {
  const p = await project(t)
  const io = terminal(['sz', 'git', '1', '', '', ''])
  await init(p.dir, base, io)
  assert.deepEqual(io.said, ['Type 1, 2 or 3.'])
})

test('flags are not asked about again', async (t) => {
  const p = await project(t)
  const io = terminal([])
  await init(p.dir, { ...base, initials: 'sz', sync: 'none', workflow: true, board: 'none', docs: true }, io)
  assert.deepEqual(io.asked, [])
})

test('--yes asks only for initials', async (t) => {
  const p = await project(t)
  const io = terminal(['sz'])
  await init(p.dir, { ...base, yes: true }, io)
  assert.equal(io.asked.length, 1)
})

test('an unknown tool is refused before any question', async (t) => {
  const p = await project(t)
  const io = terminal([])
  await assert.rejects(init(p.dir, { ...base, tools: ['emacs'] }, io), /Unknown tool: emacs/)
  assert.deepEqual(io.asked, [])
})

test('a .memory/ folder is asked about and moved on yes; memory/ defaults to no', async (t) => {
  const p = await project(t)
  await p.write('.memory/a.md', 'a')
  await p.write('memory/b.md', 'b')
  const io = terminal(['sz', '', '', '', '', '', ''])
  const r = await init(p.dir, base, io)
  assert.equal(io.asked.length, 7)
  assert.match(io.asked[5], /Found \.memory\/ \(1 file\).*\[Y\/n\]/s)
  assert.match(io.asked[6], /Found memory\/ \(1 file\).*\[y\/N\]/s)
  assert.equal(await p.read('.register/artifacts/imported-memory/a.md'), 'a')
  assert.equal(await p.read('memory/b.md'), 'b')
  assert.deepEqual(r.memory.map((m) => [m.name, m.action]), [['.memory', 'moved'], ['memory', 'left']])
})

test('answering no leaves .memory/; --yes does not move anything unasked', async (t) => {
  const p = await project(t)
  await p.write('.memory/a.md', 'a')
  await init(p.dir, base, terminal(['sz', '', '', '', '', 'n']))
  assert.equal(await p.read('.memory/a.md'), 'a')
  const q = await project(t)
  await q.write('.memory/a.md', 'a')
  const io = terminal(['sz'])
  const r = await init(q.dir, { ...base, yes: true }, io)
  assert.equal(io.asked.length, 1)
  assert.equal(await q.read('.memory/a.md'), 'a')
  assert.deepEqual(r.memory.map((m) => m.action), ['left'])
})

test('the board and the documentation are asked about at a terminal', async (t) => {
  const p = await project(t)
  const io = terminal(['sz', '', 'Linear, ids like ENG-42', 'n', 'y'])
  await init(p.dir, base, io)
  assert.equal(io.asked.length, 5)
  assert.match(io.asked[2], /board/i)
  assert.match(io.asked[4], /documentation/i)
  assert.match(await p.read('AGENTS.md'), /^Board: Linear, ids like ENG-42$/m)
  assert.ok(await p.exists('docs/product/index.md'))
})
