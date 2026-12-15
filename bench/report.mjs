#!/usr/bin/env node
// Turns the JSON files a set of runs wrote into one markdown report.
//   node bench/report.mjs <folder>
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const dir = path.resolve(process.argv[2] ?? '.')
const rows = readdirSync(dir)
  .filter((f) => /^(plain|register)-\d+\.json$/.test(f))
  .flatMap((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')))
const arms = ['plain', 'register']
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const of = (arm, task) => rows.filter((r) => r.arm === arm && (task === undefined || r.task === task))
const money = (x) => `$${x.toFixed(2)}`
const repsOf = (arm) => [...new Set(of(arm).map((r) => r.rep))].sort((a, b) => a - b)

/** For one arm and task: how many passed, then the mean cost, turns and time. */
function cell(arm, task) {
  const rs = of(arm, task)
  if (!rs.length) return ['-', '-', '-', '-']
  return [
    `${rs.filter((r) => r.passed).length}/${rs.length}`,
    money(mean(rs.map((r) => r.costUsd ?? 0))),
    mean(rs.map((r) => r.turns ?? 0)).toFixed(0),
    `${mean(rs.map((r) => r.seconds)).toFixed(0)}s`,
  ]
}

/** For one arm: tasks passed over all chains, then the mean of each chain's totals. */
function whole(arm) {
  const chains = repsOf(arm).map((rep) => of(arm).filter((r) => r.rep === rep))
  if (!chains.length) return ['-', '-', '-', '-']
  const sum = (f) => mean(chains.map((c) => c.reduce((a, r) => a + f(r), 0)))
  return [
    `${of(arm).filter((r) => r.passed).length}/${of(arm).length}`,
    money(sum((r) => r.costUsd ?? 0)),
    sum((r) => r.turns ?? 0).toFixed(0),
    `${sum((r) => r.seconds).toFixed(0)}s`,
  ]
}

const lines = []
lines.push(`Chains: ${arms.map((a) => `${a} ${repsOf(a).length}`).join(', ')}. Model: ${[...new Set(rows.map((r) => r.model))].join(', ')}.`, '')
lines.push('| Task | Passed (plain) | Cost | Turns | Time | Passed (register) | Cost | Turns | Time |')
lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
for (let t = 1; t <= 5; t++) lines.push(`| ${t} | ${cell('plain', t).join(' | ')} | ${cell('register', t).join(' | ')} |`)
lines.push(`| **Whole chain** | ${whole('plain').join(' | ')} | ${whole('register').join(' | ')} |`, '')
lines.push('Per chain:', '')
lines.push('| Chain | Tasks passed | Cost | Turns | Time | Tokens in | Tokens out | Learnings written |')
lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |')
for (const arm of arms) {
  for (const rep of repsOf(arm)) {
    const c = of(arm).filter((r) => r.rep === rep)
    const s = (f) => c.reduce((a, r) => a + f(r), 0)
    lines.push(`| ${arm}-${rep} | ${c.filter((r) => r.passed).length}/${c.length} | ${money(s((r) => r.costUsd ?? 0))} | ${s((r) => r.turns ?? 0)} | ${s((r) => r.seconds)}s | ${s((r) => r.inputTokens).toLocaleString('en')} | ${s((r) => r.outputTokens).toLocaleString('en')} | ${c.at(-1).register?.learnings ?? '-'} |`)
  }
}
// Which path the register arm's sessions took: a task file (full), a line in the log, both or neither.
const withPath = of('register').filter((r) => r.pathTaken)
if (withPath.length) {
  const n = (p) => withPath.filter((r) => r.pathTaken === p).length
  lines.push('', `Register arm, path taken: log ${n('log')}, full ${n('full')}, both ${n('both')}, neither ${n('neither')} of ${withPath.length} sessions.`)
  const judged = withPath.filter((r) => r.expect)
  if (judged.length) {
    lines.push('', '| Session | Expected | Taken (one per chain) |', '| --- | --- | --- |')
    for (const t of [...new Set(judged.map((r) => r.task))]) {
      const rs = judged.filter((r) => r.task === t)
      lines.push(`| ${t} | ${rs[0].expect} | ${rs.map((r) => r.pathTaken).join(', ')} |`)
    }
  }
}
console.log(lines.join('\n'))
