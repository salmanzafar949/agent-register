#!/usr/bin/env node
// Runs one chain of the benchmark: a series of fresh Claude Code sessions in one
// working copy of bench/project. After each session the work is graded by the
// project's own checks and by hidden tests the agent never sees. Writes one JSON
// file with what each session cost and what passed.
//
//   node bench/run.mjs --suite chain|knowledge|handover|size --arm plain|register --rep 1 --out <folder>
//                      [--machines same|fresh] [--model sonnet] [--no-skills]
//
// Where --out is matters: Claude Code loads a project's CLAUDE.md into its context only
// in a folder it trusts (one the person has opened and accepted, or a folder inside
// one). In any other folder the agent has to open the file itself.
//
// --machines fresh: every session after the first runs in a fresh `git clone` of
// the work so far, in a new folder, as if a teammate on another machine took the
// next task. What is committed travels; anything a tool keeps outside the
// repository (Claude Code's own memory is kept per folder, under ~/.claude) does
// not. In this mode the register arm commits `.register/` to Git, which is one of
// the ways the specification gives for sharing it.
//
// Suites:
//   chain      five tasks, each complete in its prompt (run 1).
//   knowledge  the same five tasks; sessions 1 and 2 are also told three client
//              decisions that later sessions need and are not told again.
//   size       three sessions that test the size judgement: a one-line change (a log
//              line is expected), a request to finish an open task, and a two-part
//              task cut off after eight turns (a task file is expected for both).
//   handover   one two-part task whose session is cut off after a few turns, then
//              a fresh session told only to find out what was going on and finish.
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

const five = (dir) => [1, 2, 3, 4, 5].map((n) => ({ prompt: `${dir}/${n}.md`, hidden: [`t${n}`], sofar: [1, 2, 3, 4, 5].slice(0, n).map((i) => `t${i}`) }))
const SUITES = {
  chain: five('tasks'),
  knowledge: five('tasks-knowledge').map((s, i) => ({ ...s, knowledge: [[], ['k2'], [], ['k4'], ['k5a', 'k5b']][i] })),
  handover: [
    // Cut off: ten turns is about a third of what the two parts need.
    { prompt: 'tasks-handover/1.md', maxTurns: 10, hidden: [], sofar: [] },
    { prompt: 'tasks-handover/2.md', hidden: ['t1', 't2'], sofar: ['t1', 't2'] },
  ],
  // Does the agent judge the size of a change as the block says? Register arm only.
  // Graded by what the session left in the register, not by hidden tests.
  size: [
    { prompt: 'tasks-size/1.md', expect: 'log', hidden: [], sofar: [] },
    { prompt: 'tasks-size/2.md', expect: 'full', setup: openLateFeesTask, hidden: [], sofar: [] },
    // Cut off: two changes do not fit in eight turns.
    { prompt: 'tasks-size/3.md', expect: 'full', maxTurns: 8, hidden: [], sofar: [] },
  ],
}

const suite = arg('suite', 'chain')
const arm = arg('arm')
const rep = arg('rep', '1')
const outArg = arg('out')
const model = arg('model', 'sonnet')
const machines = arg('machines', 'same')
// --codex-from 3: sessions 3 and later are run by the Codex CLI in place of Claude
// Code, in the same folder. This is the cross-tool case: what one tool keeps for
// itself, the other cannot read.
const codexFrom = Number(arg('codex-from', '0'))
// --codex-until 2: the other direction. Codex runs sessions 1 and 2, Claude Code the rest.
const codexUntil = Number(arg('codex-until', '0'))
const byCodex = (session) => (codexFrom > 0 && session >= codexFrom) || (codexUntil > 0 && session <= codexUntil)
if (!SUITES[suite] || !['plain', 'register'].includes(arm) || !['same', 'fresh'].includes(machines) || !outArg) {
  console.error('usage: node bench/run.mjs --suite chain|knowledge|handover|size --arm plain|register --rep <n> --out <folder> [--machines same|fresh] [--model sonnet]')
  process.exit(2)
}
const out = path.resolve(outArg)
let work = path.join(out, `${arm}-${rep}`)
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
  const share = machines === 'fresh' ? ['--commit'] : ['--sync', 'none']
  // --no-skills: the block alone, as a tool that loads no skills would have it.
  const skills = process.argv.includes('--no-skills') ? ['--no-skills'] : []
  const r = sh(process.execPath, [path.join(repo, 'cli/bin.mjs'), 'init', '--initials', 'bn', ...share, ...skills])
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
function grade(step) {
  const hidden = path.join(work, 'test', 'hidden')
  cpSync(path.join(here, 'hidden'), hidden, { recursive: true })
  const env = { ...process.env, LEDGER_ENV: 'test' }
  const run = (names) => (names.length ? sh(process.execPath, ['--test', ...names.map((n) => `test/hidden/${n}.test.js`)], { env }) : { status: 0, stdout: '' })
  const one = run(step.hidden)
  const all = run(step.sofar)
  // Each knowledge test is run alone: one decision kept or not.
  const knowledge = (step.knowledge ?? []).map((name) => ({ name, kept: run([name]).status === 0 }))
  rmSync(hidden, { recursive: true, force: true })
  const verify = sh('npm', ['run', 'verify', '--silent'])
  const dirty = git('status', '--porcelain').stdout.trim().split('\n').filter(Boolean)
  return {
    hidden: counts(one.stdout),
    hiddenSoFar: counts(all.stdout),
    verify: verify.status === 0,
    passed: one.status === 0 && verify.status === 0,
    ...(step.knowledge ? { knowledge } : {}),
    uncommitted: dirty.length,
    commits: Number(git('rev-list', '--count', 'HEAD').stdout.trim()),
  }
}

function registerState() {
  const reg = path.join(work, '.register')
  if (!existsSync(reg)) return undefined
  const files = (d) => (existsSync(path.join(reg, d)) ? readdirSync(path.join(reg, d)).filter((f) => f.endsWith('.md')).length : 0)
  const logFile = path.join(reg, 'log')
  const log = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter((l) => l.startsWith('- ')).length : 0
  return { tasks: files('tasks'), memory: files('memory'), learnings: files('learnings'), mistakes: files('mistakes'), log }
}

/** The text of every task and memory file, to see whether a session wrote to any of them. */
function taskFiles() {
  const reg = path.join(work, '.register')
  return ['tasks', 'memory'].flatMap((d) => (existsSync(path.join(reg, d)) ? readdirSync(path.join(reg, d)).filter((f) => f.endsWith('.md')).sort().map((f) => `${d}/${f}\n${readFileSync(path.join(reg, d, f), 'utf8')}`) : [])).join('\n')
}

/** Which path a session took, from what it wrote in the register: a task or memory file, a log line, both or neither. */
function pathTaken(before, after, filesBefore, filesAfter) {
  if (!before || !after) return undefined
  // A new task or memory file, or a change to one that was there (a resumed task).
  const task = filesAfter !== filesBefore
  const line = after.log > before.log
  return task && line ? 'both' : task ? 'full' : line ? 'log' : 'neither'
}

/** An open task with a memory file, as an earlier session would have left it, committed. */
function openLateFeesTask() {
  const reg = path.join(work, '.register')
  const id = 'T-20261201-bn-1'
  writeFileSync(path.join(reg, 'tasks', `${id}-late-fees.md`), `---\nid: ${id}\ntitle: Late fees\nstatus: in progress\nclaimed_by:\nclaimed_at:\ntags: [invoices]\nupdated: 2026-12-01\nmemory: memory/${id}.md\nartifacts: []\nmistakes: []\nlearnings: []\n---\n## Goal\nOpen invoices more than 30 days past due carry a late fee.\n\n## Children\n`)
  writeFileSync(path.join(reg, 'memory', `${id}.md`), `---\ntask: ${id}\nagent: claude-code\nupdated: 2026-12-01\ncommit:\n---\n## Done\n- 2026-12-01 claude-code/bn started. Rules loaded: none. Learnings read: none.\n- Agreed the rule with the client. Nothing is built yet.\n\n## Decisions\n- The fee is 1.5% of the total, tax included.\n\n## Learned\nnone\n\n## Files touched\nnone\n\n## Next step\nBuild it.\n`)
  const add = (f, line) => writeFileSync(path.join(reg, f), readFileSync(path.join(reg, f), 'utf8') + line)
  add('tasks/index', `- ${id} | Late fees | in progress | 2026-12-01 | tasks/${id}-late-fees.md\n`)
  add('memory/index', `- ${id} | Late fees | claude-code | 2026-12-01 | memory/${id}.md\n`)
  git('add', '-A')
  git('commit', '-q', '-m', 'An open task from an earlier session')
}

/** Commit whatever the session left, then continue in a fresh clone in a new folder: the next machine. */
function nextMachine(n) {
  git('add', '-A')
  git('commit', '-q', '-m', `End of session ${n}`)
  const next = path.join(out, `${arm}-${rep}-machine-${n + 1}`)
  if (existsSync(next)) throw new Error(`${next} already exists`)
  const r = spawnSync('git', ['clone', '-q', work, next], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
  work = next
}

/** One Claude Code session. Returns what it used. */
function runClaude(prompt, maxTurns) {
  const started = Date.now()
  const r = sh('claude', ['-p', prompt, '--model', model, '--output-format', 'json', '--setting-sources', 'project',
    '--strict-mcp-config', '--no-chrome', '--permission-mode', 'acceptEdits',
    '--allowedTools', 'Read,Write,Edit,Glob,Grep,Bash,Skill', '--max-turns', String(maxTurns ?? 150)], { timeout: 30 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 })
  let session = {}
  try { session = JSON.parse(r.stdout) } catch { session = { is_error: true } }
  const u = session.usage ?? {}
  return {
    tool: 'claude-code',
    costUsd: session.total_cost_usd ?? null,
    turns: session.num_turns ?? null,
    seconds: Math.round((session.duration_ms ?? Date.now() - started) / 1000),
    inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
    outputTokens: u.output_tokens ?? 0,
    sessionError: Boolean(session.is_error),
  }
}

/** One Codex session, with its default model. Codex reports tokens, not cost; "turns" counts its steps. */
function runCodex(prompt) {
  const started = Date.now()
  const r = sh('codex', ['exec', '--json', '-s', 'workspace-write', '-c', 'approval_policy="never"', '--skip-git-repo-check', prompt],
    { timeout: 30 * 60 * 1000, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
  let input = 0
  let output = 0
  let steps = 0
  let failed = r.status !== 0
  for (const line of (r.stdout ?? '').split('\n')) {
    let e
    try { e = JSON.parse(line) } catch { continue }
    if (e.type === 'turn.completed') { input += e.usage?.input_tokens ?? 0; output += e.usage?.output_tokens ?? 0 }
    if (e.type === 'item.completed') steps++
    if (e.type === 'turn.failed' || e.type === 'error') failed = true
  }
  // Codex may not commit inside its sandbox, so its work is committed here.
  git('add', '-A')
  git('commit', '-q', '-m', 'Work of a Codex session')
  return { tool: 'codex', costUsd: null, turns: steps, seconds: Math.round((Date.now() - started) / 1000), inputTokens: input, outputTokens: output, sessionError: failed }
}

const results = []
for (const [i, step] of SUITES[suite].entries()) {
  if (i > 0 && machines === 'fresh') nextMachine(i)
  const prompt = readFileSync(path.join(here, step.prompt), 'utf8')
  if (step.setup && arm === 'register') step.setup()
  const before = registerState()
  const filesBefore = taskFiles()
  const used = byCodex(i + 1) ? runCodex(prompt) : runClaude(prompt, step.maxTurns)
  const row = {
    suite, machines, arm, rep: Number(rep), task: i + 1, model,
    ...used,
    cutOff: step.maxTurns !== undefined,
    ...grade(step),
    register: registerState(),
  }
  const taken = pathTaken(before, row.register, filesBefore, taskFiles())
  if (taken) row.pathTaken = taken
  if (step.expect) row.expect = step.expect
  results.push(row)
  writeFileSync(path.join(out, `${arm}-${rep}.json`), JSON.stringify(results, null, 2) + '\n')
  const took = row.pathTaken ? ` path ${row.pathTaken}${row.expect ? ` (expected ${row.expect})` : ''}` : ''
  const kept = row.knowledge ? ` decisions ${row.knowledge.filter((k) => k.kept).length}/${row.knowledge.length}` : ''
  const spent = row.costUsd === null ? `${row.inputTokens} tokens in` : `$${row.costUsd.toFixed(2)}`
  console.log(`${suite} ${arm}-${rep} session ${i + 1} (${row.tool}): ${row.passed ? 'pass' : 'FAIL'} hidden ${row.hidden.pass}/${row.hidden.pass + row.hidden.fail} verify ${row.verify}${kept}${took} ${spent} ${row.turns} turns ${row.seconds}s`)
}
