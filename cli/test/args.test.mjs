import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseArgs, checkInitials, syncLine, UsageError } from '../lib/args.mjs'

test('init with flags', () => {
  assert.deepEqual(parseArgs(['init', '--initials', 'sz', '--sync', 'none']),
    { command: 'init', initials: 'sz', sync: 'none', commit: false, workflow: false, yes: false, keepMemory: false, noSkills: false, docs: false })
  const all = parseArgs(['init', '--tools', 'claude,gemini', '--workflow', '--yes', '--commit'])
  assert.deepEqual(all.tools, ['claude', 'gemini'])
  assert.equal(all.workflow, true); assert.equal(all.yes, true); assert.equal(all.commit, true)
})

test('help and version', () => {
  assert.equal(parseArgs([]).command, 'help')
  assert.equal(parseArgs(['--help']).command, 'help')
  assert.equal(parseArgs(['init', '--help']).command, 'help')
  assert.equal(parseArgs(['--version']).command, 'version')
})

test('unknown input is a usage error', () => {
  assert.throws(() => parseArgs(['init', '--bogus']), UsageError)
  assert.throws(() => parseArgs(['destroy']), UsageError)
  assert.throws(() => parseArgs(['init', '--initials']), /--initials needs a value/)
})

test('--commit with a sync command is refused', () => {
  assert.throws(() => parseArgs(['init', '--commit', '--sync', 'rclone sync a b']), /--commit.*--sync/)
  assert.equal(parseArgs(['init', '--commit', '--sync', 'none']).commit, true)
})

test('sync text is one line and not empty', () => {
  assert.throws(() => parseArgs(['init', '--sync', 'a\nb']), /one line/)
  assert.throws(() => parseArgs(['init', '--sync', '  ']), UsageError)
})

test('initials are trimmed, lowercased and checked', () => {
  assert.equal(checkInitials(' SZ '), 'sz')
  assert.equal(checkInitials('sz2'), 'sz2')
  for (const bad of ['', 's', 'a b', 'sz-1', 'toolonginitials', '1sz']) assert.throws(() => checkInitials(bad), UsageError, bad)
  assert.equal(parseArgs(['init', '--initials', 'AK']).initials, 'ak')
})

test('the Sync line for each choice', () => {
  assert.equal(syncLine({ commit: false }), 'none. The register is local to this machine and git-ignored.')
  assert.equal(syncLine({ sync: 'none', commit: false }), 'none. The register is local to this machine and git-ignored.')
  assert.equal(syncLine({ commit: true }), 'none. The register is committed to Git.')
  assert.equal(syncLine({ sync: 'az storage blob sync -c reg -s .register', commit: false }), 'az storage blob sync -c reg -s .register')
})

test('memory flags', () => {
  assert.deepEqual(parseArgs(['init', '--import-memory', '.memory,memory']).importMemory, ['.memory', 'memory'])
  assert.equal(parseArgs(['init', '--keep-memory']).keepMemory, true)
  assert.throws(() => parseArgs(['init', '--import-memory', 'src']), /--import-memory takes \.memory, memory or both/)
  assert.throws(() => parseArgs(['init', '--import-memory', '.memory', '--keep-memory']), UsageError)
})

test('--no-skills', () => {
  assert.equal(parseArgs(['init', '--no-skills']).noSkills, true)
  assert.equal(parseArgs(['init']).noSkills, false)
})

test('--docs and --board', () => {
  const o = parseArgs(['init', '--docs', '--board', ' Jira, ids like SHOP-123 '])
  assert.equal(o.docs, true)
  assert.equal(o.board, 'Jira, ids like SHOP-123')
  assert.equal(parseArgs(['init']).docs, false)
  assert.equal(parseArgs(['init']).board, undefined)
  assert.throws(() => parseArgs(['init', '--board', 'a\nb']), /one line/)
  assert.throws(() => parseArgs(['init', '--board', '  ']), UsageError)
})

test('--project', () => {
  assert.equal(parseArgs(['init', '--project', ' research notes ']).project, 'research notes')
  assert.equal(parseArgs(['init']).project, undefined)
  assert.throws(() => parseArgs(['init', '--project', 'a\nb']), /one line/)
  assert.throws(() => parseArgs(['init', '--project', ' ']), UsageError)
})
