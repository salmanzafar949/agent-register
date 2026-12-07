#!/usr/bin/env node
// Runs one chain of the benchmark: the five tasks, in order, each in a fresh
// Claude Code session, in one working copy of bench/project. After each task the
// work is graded by the project's own checks and by hidden tests the agent never
// sees. Writes one JSON file with what each session cost and whether it passed.
//
//   node bench/run.mjs --arm plain|register --rep 1 --out <folder> [--model sonnet]
//
// The working copy is <folder>/<arm>-<rep>. It must not exist yet: this script
// never deletes anything outside the copy it made.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.dirname(here)
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const arm = arg('arm')
const rep = arg('rep', '1')
const outArg = arg('out')
const model = arg('model', 'sonnet')
if (!['plain', 'register'].includes(arm) || !outArg) {
  console.error('usage: node bench/run.mjs --arm plain|register --rep <n> --out <folder> [--model sonnet]')
  process.exit(2)
}
const out = path.resolve(outArg)
const work = path.join(out, `${arm}-${rep}`)
if (existsSync(work)) {
  console.error(`${work} already exists. Use another --out or --rep.`)
  process.exit(2)
}

const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: work, encoding: 'utf8', ...opts })
const git = (...args) => sh('git', ['-c', 'user.name=Bench', '-c', 'user.email=bench@example.com', ...args])

mkdirSync(out, { recursive: true })
cpSync(path.join(here, 'project'), work, { recursive: true })
git('init', '-q')
git('add', '-A')
git('commit', '-q', '-m', 'Start')
if (arm === 'register') {
  const r = sh(process.execPath, [path.join(repo, 'cli/bin.mjs'), 'init', '--initials', 'bn', '--sync', 'none'])
  if (r.status !== 0) { console.error(r.stderr); process.exit(1) }
  git('add', '-A')
  git('commit', '-q', '-m', 'Set up Agent Register')
}

/** Pass and fail counts from a node:test run. */
function counts(text) {
  const n = (label) => Number((text.match(new RegExp(`^# ${label} (\\d+)`, 'm')) ?? [])[1] ?? 0)
  return { pass: n('pass'), fail: n('fail') }
}

/** The hidden tests are copied in to grade, then taken out again, so no session ever sees them. */
function grade(task) {
  const hidden = path.join(work, 'test', 'hidden')
  cpSync(path.join(here, 'hidden'), hidden, { recursive: true })
  const env = { ...process.env, LEDGER_ENV: 'test' }
  const one = sh(process.execPath, ['--test', `test/hidden/t${task}.test.js`], { env })
  const upTo = Array.from({ length: task }, (_, i) => `test/hidden/t${i + 1}.test.js`)
  const all = sh(process.execPath, ['--test', ...upTo], { env })
  rmSync(hidden, { recursive: true, force: true })
  const verify = sh('npm', ['run', 'verify', '--silent'])
  const dirty = git('status', '--porcelain').stdout.trim().split('\n').filter(Boolean)
  return {
    hidden: counts(one.stdout),
    hiddenSoFar: counts(all.stdout),
    verify: verify.status === 0,
    passed: one.status === 0 && verify.status === 0,
    uncommitted: dirty.length,
    commits: Number(git('rev-list', '--count', 'HEAD').stdout.trim()),
  }
}

function registerState() {
  const reg = path.join(work, '.register')
  if (!existsSync(reg)) return undefined
  const files = (d) => (existsSync(path.join(reg, d)) ? readdirSync(path.join(reg, d)).filter((f) => f.endsWith('.md')).length : 0)
  return { tasks: files('tasks'), memory: files('memory'), learnings: files('learnings'), mistakes: files('mistakes') }
}

const results = []
for (let task = 1; task <= 5; task++) {
  const prompt = readFileSync(path.join(here, 'tasks', `${task}.md`), 'utf8')
  const started = Date.now()
  const r = sh('claude', ['-p', prompt, '--model', model, '--output-format', 'json', '--setting-sources', 'project',
    '--strict-mcp-config', '--no-chrome', '--permission-mode', 'acceptEdits',
    '--allowedTools', 'Read,Write,Edit,Glob,Grep,Bash,Skill', '--max-turns', '150'], { timeout: 30 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 })
  let session = {}
  try { session = JSON.parse(r.stdout) } catch { session = { is_error: true, result: (r.stderr || r.stdout || '').slice(0, 500) } }
  const u = session.usage ?? {}
  const row = {
    arm, rep: Number(rep), task, model,
    costUsd: session.total_cost_usd ?? null,
    turns: session.num_turns ?? null,
    seconds: Math.round((session.duration_ms ?? Date.now() - started) / 1000),
    inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
    outputTokens: u.output_tokens ?? 0,
    sessionError: Boolean(session.is_error),
    ...grade(task),
    register: registerState(),
  }
  results.push(row)
  writeFileSync(path.join(out, `${arm}-${rep}.json`), JSON.stringify(results, null, 2) + '\n')
  console.log(`${arm}-${rep} task ${task}: ${row.passed ? 'pass' : 'FAIL'} hidden ${row.hidden.pass}/${row.hidden.pass + row.hidden.fail} verify ${row.verify} $${row.costUsd?.toFixed(2)} ${row.turns} turns ${row.seconds}s`)
}
