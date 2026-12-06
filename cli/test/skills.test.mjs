import { test } from 'node:test'
import assert from 'node:assert/strict'
import { symlink, mkdir } from 'node:fs/promises'
import { ensureSkills, SKILL_FOLDERS } from '../lib/skills.mjs'
import { readSource } from '../lib/source.mjs'
import { project } from './helpers.mjs'

const NAMES = ['agent-register', 'register-check', 'register-init']

test('installs the three skills where each tool looks for them, byte for byte', async (t) => {
  const p = await project(t)
  const r = await ensureSkills(p.dir)
  assert.deepEqual(SKILL_FOLDERS, ['.claude/skills', '.agents/skills'])
  for (const folder of SKILL_FOLDERS) {
    for (const name of NAMES) assert.equal(await p.read(`${folder}/${name}/SKILL.md`), await readSource(`skills/${name}/SKILL.md`))
    for (const f of ['formats.md', 'handoff.md', 'learnings.md', 'mistakes.md', 'team.md']) assert.equal(await p.read(`${folder}/agent-register/${f}`), await readSource(`skills/agent-register/${f}`))
    for (const f of ['block.md', 'workflow.md']) assert.equal(await p.read(`${folder}/register-init/${f}`), await readSource(`skills/register-init/${f}`))
  }
  assert.deepEqual(r.installed, ['.claude/skills', '.agents/skills'])
  assert.deepEqual(r.skipped, [])
  assert.ok(r.written > 0 && r.kept === 0)
})

test('a second run writes nothing, and a skill file a person changed is kept', async (t) => {
  const p = await project(t)
  await ensureSkills(p.dir)
  await p.write('.claude/skills/agent-register/SKILL.md', 'ours\n')
  const r = await ensureSkills(p.dir)
  assert.equal(r.written, 0)
  assert.ok(r.kept > 0)
  assert.deepEqual(r.installed, [])
  assert.equal(await p.read('.claude/skills/agent-register/SKILL.md'), 'ours\n')
})

test('other skills already in the folder are left alone', async (t) => {
  const p = await project(t)
  await p.write('.claude/skills/mine/SKILL.md', 'mine\n')
  await ensureSkills(p.dir)
  assert.equal(await p.read('.claude/skills/mine/SKILL.md'), 'mine\n')
  assert.equal(await p.exists('.claude/skills/agent-register/SKILL.md'), true)
})

test('a skills folder, or any folder above it, that links out of the project is skipped and nothing is written there', async (t) => {
  for (const link of ['.claude', '.claude/skills', '.claude/skills/agent-register']) {
    const p = await project(t)
    const out = await project(t)
    await mkdir(p.at(link.split('/').slice(0, -1).join('/') || '.'), { recursive: true })
    await symlink(out.dir, p.at(link))
    const r = await ensureSkills(p.dir)
    assert.deepEqual(r.skipped, ['.claude/skills'], link)
    assert.deepEqual(r.installed, ['.agents/skills'], link)
    const { readdir } = await import('node:fs/promises')
    assert.deepEqual(await readdir(out.dir), [], link)
  }
})

test('a skills folder that links to a folder inside the project is used', async (t) => {
  const p = await project(t)
  await mkdir(p.at('tools/skills'), { recursive: true })
  await mkdir(p.at('.claude'))
  await symlink('../tools/skills', p.at('.claude/skills'))
  const r = await ensureSkills(p.dir)
  assert.ok(r.installed.includes('.claude/skills'))
  assert.equal(await p.exists('tools/skills/agent-register/SKILL.md'), true)
})

test('a path that is a file where a folder is needed is skipped, not an error', async (t) => {
  const p = await project(t)
  await p.write('.agents', 'a file')
  const r = await ensureSkills(p.dir)
  assert.deepEqual(r.skipped, ['.agents/skills'])
  assert.deepEqual(r.installed, ['.claude/skills'])
})
