// The questions asked at a terminal, driven by scripted answers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { init } from '../lib/init.mjs'
import { project } from './helpers.mjs'

const base = { command: 'init', commit: false, workflow: false, yes: false }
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
  const io = terminal(['sz', '', ''])
  await init(p.dir, base, io)
  assert.equal(io.asked.length, 3)
  const agents = await p.read('AGENTS.md')
  assert.match(agents, /^Initials: sz$/m)
  assert.match(agents, /^Sync: none\. The register is local/m)
  assert.doesNotMatch(agents, /## Work loop/)
  assert.equal(await p.read('.gitignore'), '.register/\n')
})

test('bad initials are asked for again, with the reason', async (t) => {
  const p = await project(t)
  const io = terminal(['S Z', '', ' AK ', '1', 'n'])
  await init(p.dir, base, io)
  assert.match(await p.read('AGENTS.md'), /^Initials: ak$/m)
  assert.equal(io.said.length, 2)
  assert.match(io.said[0], /2 to 8 lowercase/)
})

test('choice 2 asks for the sync text and writes it word for word', async (t) => {
  const p = await project(t)
  const io = terminal(['sz', '2', '', 'use the Drive MCP tool to copy .register/ to the team folder', 'y'])
  await init(p.dir, base, io)
  const agents = await p.read('AGENTS.md')
  assert.match(agents, /^Sync: use the Drive MCP tool to copy \.register\/ to the team folder$/m)
  assert.match(agents, /^## Work loop$/m)
})

test('choice 3 means committed: .gitignore is not written', async (t) => {
  const p = await project(t)
  await init(p.dir, base, terminal(['sz', '3', 'n']))
  assert.match(await p.read('AGENTS.md'), /^Sync: none\. The register is committed to Git\.$/m)
  assert.equal(await p.exists('.gitignore'), false)
})

test('an answer that is not 1, 2 or 3 is asked again', async (t) => {
  const p = await project(t)
  const io = terminal(['sz', 'git', '1', ''])
  await init(p.dir, base, io)
  assert.deepEqual(io.said, ['Type 1, 2 or 3.'])
})

test('flags are not asked about again', async (t) => {
  const p = await project(t)
  const io = terminal([])
  await init(p.dir, { ...base, initials: 'sz', sync: 'none', workflow: true }, io)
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
