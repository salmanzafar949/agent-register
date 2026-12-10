// Runs the real command, with no terminal attached, in a fresh folder.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync, lstatSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { project } from './helpers.mjs'

const bin = fileURLToPath(new URL('../bin.mjs', import.meta.url))
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
const older = readFileSync(new URL('./fixtures/block-0.4.md', import.meta.url), 'utf8')
const run = (dir, args, input) => spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: 'utf8', input: input ?? '' })

/** Every file under `dir` with its content, to prove a run changed nothing. */
function snapshot(dir, rel = '') {
  const out = {}
  for (const name of readdirSync(path.join(dir, rel)).sort()) {
    const p = path.join(rel, name)
    if (lstatSync(path.join(dir, p)).isDirectory()) Object.assign(out, snapshot(dir, p))
    else out[p] = readFileSync(path.join(dir, p), 'utf8')
  }
  return out
}

test('a full run with flags', async (t) => {
  const p = await project(t)
  const r = run(p.dir, ['init', '--initials', 'sz', '--sync', 'none'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  const agents = await p.read('AGENTS.md')
  assert.match(agents, /^Initials: sz$/m)
  assert.match(agents, /^Sync: none\. The register is local to this machine and git-ignored\.$/m)
  for (const f of ['.register/index', '.register/learnings/index', '.register/tasks/index', 'CLAUDE.md', '.gitignore']) assert.ok(await p.exists(f), f)
  assert.match(r.stdout, /Created/)
  assert.match(r.stdout, /\.register\/learnings\/index/)
  assert.match(r.stdout, /ask any agent to do something/)
})

test('a second run changes nothing and says so', async (t) => {
  const p = await project(t)
  run(p.dir, ['init', '--initials', 'sz', '--sync', 'none'])
  const before = snapshot(p.dir)
  const r = run(p.dir, ['init', '--initials', 'ak', '--sync', 'rclone sync a b'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(snapshot(p.dir), before)
  assert.match(r.stdout, /Nothing to create/)
  assert.doesNotMatch(r.stdout, /older/)
})

test('no terminal and no initials: exit 2, names the flag, writes nothing', async (t) => {
  const p = await project(t)
  const r = run(p.dir, ['init'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /--initials/)
  assert.deepEqual(readdirSync(p.dir), [])
})

test('no terminal, initials given, no sync: the register is local', async (t) => {
  const p = await project(t)
  assert.equal(run(p.dir, ['init', '--initials', 'ak']).status, 0)
  assert.match(await p.read('AGENTS.md'), /^Sync: none\. The register is local to this machine and git-ignored\.$/m)
  assert.match(await p.read('AGENTS.md'), /^Initials: ak$/m)
})

test('a sync command reaches AGENTS.md character for character', async (t) => {
  const p = await project(t)
  const sync = `rclone sync .register "remote:a\\b" --exclude '$RECYCLE' && echo $&`
  assert.equal(run(p.dir, ['init', '--initials', 'sz', '--sync', sync]).status, 0)
  assert.ok((await p.read('AGENTS.md')).endsWith(`Sync: ${sync}\nBoard: none\nProject: not code (documents and other files), not in Git\n`))
})

test('an older block: warns, exit 0, AGENTS.md unchanged, learnings added', async (t) => {
  const p = await project(t)
  await p.write('AGENTS.md', '# Mine\n\n' + older)
  const r = run(p.dir, ['init', '--initials', 'sz'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /older Agent Register block/)
  assert.match(r.stdout, /AGENTS-BLOCK\.md/)
  assert.equal(await p.read('AGENTS.md'), '# Mine\n\n' + older)
  assert.ok(await p.exists('.register/learnings/index'))
})

test('--commit: the register is committed and .gitignore is not written', async (t) => {
  const p = await project(t)
  assert.equal(run(p.dir, ['init', '--initials', 'sz', '--commit']).status, 0)
  assert.match(await p.read('AGENTS.md'), /^Sync: none\. The register is committed to Git\.$/m)
  assert.equal(await p.exists('.gitignore'), false)
})

test('--workflow adds the work loop; --tools gemini adds GEMINI.md', async (t) => {
  const p = await project(t)
  const r = run(p.dir, ['init', '--initials', 'sz', '--workflow', '--tools', 'gemini'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(await p.read('AGENTS.md'), /^## Work loop$/m)
  assert.equal(await p.read('GEMINI.md'), '@./AGENTS.md\n')
})

test('bad input: exit 2, the help text, and nothing written', async (t) => {
  for (const args of [['init', '--bogus'], ['init', '--initials', 'S Z'], ['init', '--initials', 'sz', '--tools', 'emacs'], ['destroy']]) {
    const p = await project(t)
    const r = run(p.dir, args)
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, /Usage: agent-register init/)
    assert.deepEqual(readdirSync(p.dir), [], args.join(' '))
  }
})

test('.register is a file: exit 1 with the reason, and nothing else written', async (t) => {
  const p = await project(t)
  await p.write('.register', 'x')
  const r = run(p.dir, ['init', '--initials', 'sz'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /\.register exists and is not a folder/)
  assert.deepEqual(readdirSync(p.dir), ['.register'])
})

test('--help and --version', async (t) => {
  const p = await project(t)
  assert.equal(run(p.dir, ['--version']).stdout, pkg.version + '\n')
  const h = run(p.dir, ['--help'])
  assert.equal(h.status, 0)
  for (const flag of ['--initials', '--sync', '--commit', '--tools', '--workflow', '--yes']) assert.ok(h.stdout.includes(flag), flag)
  assert.equal(run(p.dir, []).status, 0)
})

test('the command file can be run directly', () => {
  assert.ok(readFileSync(bin, 'utf8').startsWith('#!/usr/bin/env node\n'))
  assert.ok(statSync(bin).mode & 0o100, 'bin.mjs is executable')
})

test('links that lead outside the project are reported, not written through', async (t) => {
  const { symlink } = await import('node:fs/promises')
  const p = await project(t)
  const out = await project(t)
  await out.write('c.md', '# Shared\n'); await out.write('gi', 'x\n'); await out.write('reg/keep', '')
  await symlink(out.at('c.md'), p.at('CLAUDE.md'))
  await symlink(out.at('gi'), p.at('.gitignore'))
  await symlink(out.at('reg'), p.at('.register'))
  const r = run(p.dir, ['init', '--initials', 'sz'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(await out.read('c.md'), '# Shared\n')
  assert.equal(await out.read('gi'), 'x\n')
  assert.match(r.stdout, /Skipped.*CLAUDE\.md/s)
  assert.match(r.stdout, /\.gitignore is a link to a file outside this folder/)
  assert.match(r.stdout, /\.register is a link to .*reg/)
})

test('no terminal: a .memory/ folder is left alone and the output says how to move it', async (t) => {
  const p = await project(t)
  await p.write('.memory/session.md', 'notes')
  const r = run(p.dir, ['init', '--initials', 'sz'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(await p.read('.memory/session.md'), 'notes')
  assert.match(r.stdout, /Found \.memory\/ \(1 file\)/)
  assert.match(r.stdout, /--import-memory \.memory/)
})

test('--import-memory moves the named folders and the output says so', async (t) => {
  const p = await project(t)
  await p.write('.memory/session.md', 'notes')
  await p.write('memory/old.md', 'old')
  const r = run(p.dir, ['init', '--initials', 'sz', '--import-memory', '.memory,memory'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(await p.read('.register/artifacts/imported-memory/session.md'), 'notes')
  assert.equal(await p.read('.register/artifacts/imported-memory/old.md'), 'old')
  assert.equal(await p.exists('.memory'), false)
  assert.equal(await p.exists('memory'), false)
  assert.match(r.stdout, /Moved 1 file from \.memory\/ into \.register\/artifacts\/imported-memory\//)
  assert.match(r.stdout, /Moved 1 file from memory\/ into/)
})

test('--import-memory with a folder that is not there, or another name, is refused before anything is written', async (t) => {
  for (const names of ['src', '.memory,../x']) {
    const p = await project(t)
    const r = run(p.dir, ['init', '--initials', 'sz', '--import-memory', names])
    assert.equal(r.status, 2, names)
    assert.deepEqual(readdirSync(p.dir), [], names)
  }
})

test('--keep-memory says nothing about .memory/ and leaves it', async (t) => {
  const p = await project(t)
  await p.write('.memory/session.md', 'notes')
  const r = run(p.dir, ['init', '--initials', 'sz', '--keep-memory'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(await p.read('.memory/session.md'), 'notes')
  assert.doesNotMatch(r.stdout, /\.memory/)
})

test('moving a folder Git tracks: the output warns that Git now shows those files as deleted', async (t) => {
  const { execFileSync } = await import('node:child_process')
  const p = await project(t)
  await p.write('.memory/session.md', 'notes')
  const git = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...a], { cwd: p.dir, stdio: 'ignore' })
  git('init', '-q'); git('add', '.memory'); git('commit', '-q', '-m', 'notes')
  const r = run(p.dir, ['init', '--initials', 'sz', '--import-memory', '.memory'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /Git tracks \.memory\/, so it now shows those files as deleted/)
  const q = await project(t)
  await q.write('.memory/session.md', 'notes')
  assert.doesNotMatch(run(q.dir, ['init', '--initials', 'sz', '--import-memory', '.memory']).stdout, /Git tracks/)
})

test('a full run installs the skills and the templates and says so; --no-skills leaves the skills out', async (t) => {
  const p = await project(t)
  const r = run(p.dir, ['init', '--initials', 'sz'])
  assert.equal(r.status, 0, r.stderr)
  for (const f of ['.claude/skills/agent-register/SKILL.md', '.agents/skills/register-init/block.md', '.register/templates/learning.md']) assert.ok(await p.exists(f), f)
  assert.match(r.stdout, /Skills installed in \.claude\/skills\/ and \.agents\/skills\/: agent-register, register-check, register-docs, register-init\./)
  assert.match(r.stdout, /\.register\/templates\//)
  assert.match(await p.read('AGENTS.md'), /\.register\/templates\//)
  const q = await project(t)
  const n = run(q.dir, ['init', '--initials', 'sz', '--no-skills'])
  assert.equal(n.status, 0, n.stderr)
  assert.equal(await q.exists('.claude'), false)
  assert.equal(await q.exists('.agents'), false)
  assert.doesNotMatch(n.stdout, /Skills installed/)
  assert.ok(await q.exists('.register/templates/task.md'))
})

test('the packed package holds the skills the installer copies', () => {
  assert.ok(pkg.files.includes('skills/'), 'package.json files lists skills/')
})

test('--docs and --board: the pages, both blocks and the board line', async (t) => {
  const p = await project(t)
  const r = run(p.dir, ['init', '--initials', 'sz', '--docs', '--board', 'Jira, ids like SHOP-123'])
  assert.equal(r.status, 0, r.stderr)
  const agents = await p.read('AGENTS.md')
  assert.match(agents, /^Board: Jira, ids like SHOP-123$/m)
  assert.match(agents, /^## Product documentation$/m)
  for (const f of ['docs/product/index.md', 'docs/product/glossary.md', '.register/templates/feature.md', '.claude/skills/register-docs/SKILL.md']) assert.ok(await p.exists(f), f)
  assert.match(await p.read('.register/templates/memory.md'), /^## Docs$/m)
  assert.match(r.stdout, /docs\/product\//)
  const again = run(p.dir, ['init', '--initials', 'sz', '--docs'])
  assert.equal(again.status, 0)
  assert.equal(await p.read('AGENTS.md'), agents)
})

test('without --docs or --board: no docs folder, board is none, and the memory template has no Docs section', async (t) => {
  const p = await project(t)
  assert.equal(run(p.dir, ['init', '--initials', 'sz']).status, 0)
  assert.equal(await p.exists('docs'), false)
  assert.match(await p.read('AGENTS.md'), /^Board: none$/m)
  assert.doesNotMatch(await p.read('AGENTS.md'), /Product documentation/)
  assert.doesNotMatch(await p.read('.register/templates/memory.md'), /^## Docs$/m)
})

test('the installer says what kind of project it found and writes it in the block', async (t) => {
  const { execFileSync } = await import('node:child_process')
  const code = await project(t)
  await code.write('package.json', '{}')
  execFileSync('git', ['init', '-q'], { cwd: code.dir, stdio: 'ignore' })
  const a = run(code.dir, ['init', '--initials', 'sz'])
  assert.equal(a.status, 0, a.stderr)
  assert.match(await code.read('AGENTS.md'), /^Project: code, in Git$/m)
  assert.match(a.stdout, /a code project \(package\.json\), in Git/)

  const notes = await project(t)
  await notes.write('quotes/vendor-a.md', '# Vendor A')
  const b = run(notes.dir, ['init', '--initials', 'sz'])
  assert.equal(b.status, 0, b.stderr)
  assert.match(await notes.read('AGENTS.md'), /^Project: not code \(documents and other files\), not in Git$/m)
  assert.match(b.stdout, /not a code project, and not in Git/)
  assert.match(b.stdout, /--project/)

  const said = await project(t)
  const c = run(said.dir, ['init', '--initials', 'sz', '--project', 'market research for the 2027 plan'])
  assert.equal(c.status, 0, c.stderr)
  assert.match(await said.read('AGENTS.md'), /^Project: market research for the 2027 plan, not in Git$/m)
})
