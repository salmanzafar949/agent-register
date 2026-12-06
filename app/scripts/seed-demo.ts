// Builds a demo register in a folder, for looking at the viewer with a realistic board.
//
//   npm run demo -- <folder>
//
// The folder becomes a project (its register is <folder>/.register). Everything goes
// through the core write functions, so the files are as agents and the app would have
// written them. Then the history times and the files' modified times are moved back, so
// that the timeline spans several days and some claims are live and others have expired.
// It does not add the project to the viewer's list: do that on the Projects page.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { type HistoryEvent, readHistory } from '../src/core/history'
import { list, str } from '../src/core/parse'
import { diskFiles } from '../src/core/disk-files'
import { registerRoot } from '../src/core/paths'
import { loadRegister } from '../src/core/register'
import {
  addChild, claimTask, createMistake, createSprint, createTask, saveMemory, setFrontMatter, updateMistake, updateSprint, updateTask,
  upsertIndexLine,
} from '../src/core/write'
import { hasRegister, initRegister } from '../src/projects'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** The warnings the demo register has on purpose: claims that ran out. Anything else is a bug in the seed. */
export const INTENDED_WARNINGS = ['expired-claim']

type Status = 'open' | 'in progress' | 'in review' | 'blocked' | 'done' | 'dropped'
/** How long ago a claim was last refreshed: under four hours is live, over is expired. */
type Lock = { by: string; minutesAgo: number }

interface Child { title: string; status: Status; lock?: Lock }
interface Memory { agent: string; phase?: string; done: string; decisions?: string; next?: string }
interface Spec {
  title: string
  tags: string[]
  priority?: 'high' | 'low'
  sprint?: 'closed' | 'active'
  /** Initials of whoever made the card, and how many days ago. */
  by: string
  ago: number
  goal: string
  status: Status
  lock?: Lock
  children?: Child[]
  memory?: Memory
  artifact?: { name: string; title: string; text: string }
}

const mins = (m: number) => m
const hours = (h: number) => h * 60

const SPECS: Spec[] = [
  // The closed sprint.
  {
    title: 'Rotate refresh tokens on every use', tags: ['auth', 'api'], priority: 'high', sprint: 'closed', by: 'sz', ago: 27, status: 'done',
    goal: 'A refresh token works once.\n\n- The old token is refused after rotation\n- A grace window of 30 seconds covers two tabs refreshing together\n- Rotation is logged without the token itself',
    memory: { agent: 'claude-code', phase: 'done', done: 'Rotation in `auth/refresh.ts`, with a 30 second grace window.', decisions: 'Kept the grace window in Redis, not in the token, so it can be changed without a deploy.' },
  },
  {
    title: 'Flaky e2e login test', tags: ['e2e', 'auth'], sprint: 'closed', by: 'ak', ago: 26, status: 'done',
    goal: 'The login test passes 50 runs in a row on CI.',
    memory: { agent: 'codex', phase: 'done', done: 'Replaced three fixed sleeps with waits for the session request. 50 of 50 runs passed.', decisions: 'Did not retry the whole test: a retry hides the race.' },
  },
  {
    title: 'Move sessions from cookies to Redis', tags: ['auth', 'infra'], priority: 'high', sprint: 'closed', by: 'sz', ago: 25, status: 'done',
    goal: 'Sessions live in Redis, and a signed cookie holds only the session ID.',
    children: [
      { title: 'Redis client wrapper with timeouts', status: 'done' },
      { title: 'Session migration script', status: 'done' },
      { title: 'Roll back plan and runbook', status: 'done' },
    ],
    memory: { agent: 'claude-code', phase: 'done', done: 'All sessions migrated over a weekend with the old cookie still accepted for a week.', next: 'Remove the old cookie path in the next sprint.' },
  },
  {
    title: 'Lock out after ten failed logins', tags: ['auth', 'security'], sprint: 'closed', by: 'mr', ago: 24, status: 'dropped',
    goal: 'Lock an account after ten failed logins.\n\nDropped: the rate limit on the login route covers this without locking real users out.',
    memory: { agent: 'codex', done: 'Dropped before work started. Rate limiting covers the same risk.' },
  },
  {
    title: 'Document the token lifetimes', tags: ['docs', 'auth'], priority: 'low', sprint: 'closed', by: 'sz', ago: 20, status: 'done',
    goal: 'One page that says how long each token lives and why.',
    memory: { agent: 'claude-code', phase: 'done', done: 'Wrote `docs/tokens.md` with a table of lifetimes.' },
  },
  // The active sprint.
  {
    title: 'Full-text search over invoices', tags: ['search', 'api'], priority: 'high', sprint: 'active', by: 'sz', ago: 6, status: 'in progress',
    lock: { by: 'claude-code/sz', minutesAgo: mins(12) },
    goal: 'Customers find an invoice by any word in it.\n\n- Results in under 200 ms at the 95th percentile\n- Matches are highlighted\n- A reindex job rebuilds the index without downtime',
    children: [
      { title: 'Index schema and tokenizer', status: 'done' },
      { title: 'Query parser with phrases and negation', status: 'in progress', lock: { by: 'claude-code/sz', minutesAgo: mins(12) } },
      { title: 'Highlight matches in the result list', status: 'open' },
      { title: 'Reindex job that does not lock the table', status: 'open' },
      { title: 'Benchmark against one million invoices', status: 'open' },
    ],
    memory: { agent: 'claude-code', phase: 'build', done: 'Schema and tokenizer are in. The parser handles phrases; negation is next.', decisions: 'Using Postgres full-text search, not a separate service, to keep the deploy as it is.', next: 'Finish negation, then write the benchmark.' },
    artifact: { name: 'query-plan.txt', title: 'Query plan for the invoice search', text: 'Bitmap Heap Scan on invoices  (cost=48.2..1290.4 rows=310)\n  Recheck Cond: (search @@ to_tsquery(\'refund & partial\'))\n  ->  Bitmap Index Scan on invoices_search_gin\nPlanning time: 0.4 ms\nExecution time: 11.8 ms\n' },
  },
  {
    title: 'CSV export of the usage report', tags: ['export', 'web'], sprint: 'active', by: 'ak', ago: 5, status: 'in review',
    lock: { by: 'cursor/ak', minutesAgo: mins(38) },
    goal: 'The usage report downloads as CSV, with the columns the customer picked.',
    children: [
      { title: 'Streaming CSV writer', status: 'done' },
      { title: 'Column picker', status: 'done' },
      { title: 'Large file test with 2 GB of rows', status: 'in progress', lock: { by: 'codex/mr', minutesAgo: mins(95) } },
    ],
    memory: { agent: 'cursor', phase: 'review', done: 'Writer streams rows and memory stays flat. Column picker is wired to the report.', next: 'Wait for the large file test, then merge.' },
    artifact: { name: 'export-sample.csv', title: 'Sample of the export', text: 'day,requests,errors,p95_ms\n2026-10-01,18204,12,141\n2026-10-02,19877,9,138\n2026-10-03,17310,31,187\n' },
  },
  {
    title: 'Rate limit the public search endpoint', tags: ['api', 'security'], priority: 'high', sprint: 'active', by: 'mr', ago: 5, status: 'blocked',
    goal: 'The public search endpoint answers 429 with a Retry-After header past its limit.\n\nBlocked on a decision about per-key quotas from the product owner.',
    children: [
      { title: 'Choose the limiter library', status: 'in progress', lock: { by: 'deepseek/ak', minutesAgo: hours(1.5) } },
      { title: 'Per-key quotas', status: 'open' },
      { title: '429 response format and docs', status: 'open' },
    ],
    memory: { agent: 'deepseek', phase: 'approach', done: 'Compared three limiters. A token bucket in Redis fits best.', next: 'Needs the quota numbers before the quotas subtask can start.' },
  },
  {
    title: 'Export job queue backpressure', tags: ['export', 'infra'], sprint: 'active', by: 'mr', ago: 4, status: 'in progress',
    lock: { by: 'codex/mr', minutesAgo: hours(2.5) },
    goal: 'A burst of exports slows the queue down and does not take the workers down.',
    memory: { agent: 'codex', phase: 'build', done: 'Queue depth now feeds a limit on new jobs.', next: 'Load test with 500 queued exports.' },
  },
  {
    title: 'Pagination cursor skips rows on /v1/invoices', tags: ['api', 'bug'], priority: 'high', sprint: 'active', by: 'ak', ago: 2, status: 'open',
    goal: 'Page two of /v1/invoices repeats or skips rows when two invoices share a timestamp.\n\nSort on (created_at, id) and put both in the cursor.',
  },
  {
    title: 'Dark mode for the usage dashboard', tags: ['web', 'design'], priority: 'low', sprint: 'active', by: 'sz', ago: 3, status: 'open',
    goal: 'The dashboard follows the system colour scheme.',
  },
  {
    title: 'Replace moment.js with date-fns', tags: ['web', 'chore'], priority: 'low', sprint: 'active', by: 'ak', ago: 3, status: 'open',
    goal: 'Drop moment.js and save about 70 kB from the bundle.',
  },
  {
    title: 'Upgrade Postgres to 16 in staging', tags: ['infra'], sprint: 'active', by: 'mr', ago: 5, status: 'blocked',
    lock: { by: 'deepseek/ak', minutesAgo: hours(9) },
    goal: 'Staging runs Postgres 16 for a week before production does.\n\nWaiting on a maintenance window from the platform team.',
    memory: { agent: 'deepseek', phase: 'research', done: 'Read the release notes. Two extensions need new builds.', next: 'Ask the platform team for a window.' },
  },
  {
    title: 'Audit log for admin actions', tags: ['security', 'api'], sprint: 'active', by: 'sz', ago: 4, status: 'in review',
    lock: { by: 'cursor/ak', minutesAgo: hours(26) },
    goal: 'Every admin action writes who, what and when to an append-only table.',
    memory: { agent: 'cursor', phase: 'review', done: 'Table, writer and the first six actions.', next: 'Review the schema with security.' },
  },
  {
    title: 'Empty state for the invoices table', tags: ['web', 'design'], sprint: 'active', by: 'ak', ago: 4, status: 'done',
    goal: 'A new account sees what to do first, not an empty table.',
    memory: { agent: 'cursor', phase: 'done', done: 'Empty state with a link to create the first invoice.' },
  },
  {
    title: 'Fix the timezone of invoice due dates', tags: ['bug', 'api'], priority: 'high', sprint: 'active', by: 'mr', ago: 3, status: 'done',
    goal: 'An invoice due on the 31st is due on the 31st in every timezone.',
    memory: { agent: 'codex', phase: 'done', done: 'Due dates are stored as dates, not instants, and compared in the customer\'s zone.' },
  },
  {
    title: 'Webhook retries with exponential backoff', tags: ['api', 'infra'], sprint: 'active', by: 'sz', ago: 2, status: 'in progress',
    lock: { by: 'claude-code/sz', minutesAgo: mins(25) },
    goal: 'A failed webhook is retried after 1, 5, 25 and 125 minutes, then given up on with an alert.',
    memory: { agent: 'claude-code', phase: 'build', done: 'Backoff schedule and the dead-letter table.', next: 'Alert on the dead-letter count.' },
  },
  {
    title: 'Accessibility pass on the settings forms', tags: ['web', 'a11y'], sprint: 'active', by: 'ak', ago: 2, status: 'in review',
    lock: { by: 'codex/mr', minutesAgo: hours(7) },
    goal: 'Every settings form can be used by keyboard and read by a screen reader.',
    memory: { agent: 'codex', phase: 'review', done: 'Labels, error summaries and focus order fixed on six forms.', next: 'Check the two forms in the billing section.' },
  },
  {
    title: 'Investigate why the nightly reconciliation job sometimes reports a mismatch of exactly one cent between the ledger export and the payment provider statement when an invoice is partly refunded across two billing periods in different time zones',
    tags: ['bug', 'billing', 'investigation'], priority: 'high', sprint: 'active', by: 'sz', ago: 1, status: 'open',
    goal: 'Find out why the nightly reconciliation sometimes disagrees by one cent.\n\nIt only happens for partly refunded invoices that cross a billing period boundary. Start from the 14 mismatches in last week\'s report.',
  },
  // The backlog.
  { title: 'Support SSO with SAML', tags: ['auth', 'enterprise'], priority: 'low', by: 'sz', ago: 20, status: 'open', goal: 'Enterprise customers sign in through their own identity provider.' },
  { title: 'Per-seat pricing experiment', tags: ['billing'], priority: 'low', by: 'mr', ago: 18, status: 'open', goal: 'Try per-seat pricing with ten design partners.' },
  { title: 'Translate the dashboard into German', tags: ['web', 'i18n'], priority: 'low', by: 'ak', ago: 14, status: 'open', goal: 'The dashboard and emails are available in German.' },
  { title: 'Clean up unused feature flags', tags: ['chore'], priority: 'low', by: 'sz', ago: 12, status: 'open', goal: 'Remove the eleven flags that have been on for over a year.' },
  {
    title: 'Load test the websocket gateway', tags: ['infra', 'perf'], by: 'mr', ago: 9, status: 'in review',
    goal: 'The gateway holds 50,000 connections with p99 latency under 300 ms.',
    memory: { agent: 'codex', phase: 'review', done: 'Held 50,000 connections; p99 was 240 ms. Report is attached.', next: 'Share the report with the platform team.' },
    artifact: { name: 'report.md', title: 'Websocket load test report', text: '# Websocket gateway load test\n\n50,000 connections, 10 minutes, 2 messages per second each.\n\n| Percentile | Latency |\n| --- | --- |\n| p50 | 31 ms |\n| p95 | 118 ms |\n| p99 | 240 ms |\n\nCPU stayed under 60 percent on all four nodes.\n' },
  },
  {
    title: 'Spike: replace the PDF renderer', tags: ['billing', 'spike'], by: 'sz', ago: 11, status: 'done',
    goal: 'Find out if a headless browser renders invoices faster than the current library.',
    memory: { agent: 'claude-code', phase: 'done', done: 'It does not. The browser was 4 times slower and used 10 times the memory.', decisions: 'Keep the current library.' },
  },
  { title: 'Remove the deprecated v1 endpoints', tags: ['api', 'chore'], priority: 'low', by: 'ak', ago: 16, status: 'dropped', goal: 'Dropped: two customers still call them.', memory: { agent: 'cursor', done: 'Dropped. Two customers still call v1.' } },
  {
    title: 'Slow query on the audit table', tags: ['infra', 'bug'], priority: 'high', by: 'mr', ago: 7, status: 'blocked',
    goal: 'The audit table query takes 8 seconds past 50 million rows.\n\nBlocked until the audit log work lands, which changes the table.',
    memory: { agent: 'codex', phase: 'research', done: 'A partial index on (actor, at) brings it to 400 ms, but the table is about to change.', next: 'Retry after the audit log merges.' },
  },
]

const MISTAKES = [
  {
    task: 'Rotate refresh tokens on every use', summary: 'rotation without a grace window', tags: ['auth'], by: 'sz', ago: 22, status: 'active',
    body: '## What happened\nTwo tabs refreshed at the same moment. The second was refused and the user was logged out.\n\n## How it was caught\nA support ticket from a user with three tabs open.\n\n## Root cause\nThe old token stopped working the instant a new one was issued.\n\n## Fix\nKeep the previous token valid for 30 seconds.\n\n## Rule for next time\nKeep the previous refresh token valid for a short grace window, or two tabs will log each other out.\n',
  },
  {
    task: 'Flaky e2e login test', summary: 'fixed sleeps in e2e tests', tags: ['e2e'], by: 'ak', ago: 25, status: 'active',
    body: '## What happened\nThe login test passed locally and failed on CI one run in six.\n\n## How it was caught\nThe CI failure rate dashboard.\n\n## Root cause\nThree fixed sleeps that were long enough on a laptop and too short on CI.\n\n## Fix\nWait for the session request to finish.\n\n## Rule for next time\nNever sleep in an end-to-end test; wait for the specific request or element.\n',
  },
  {
    task: 'Fix the timezone of invoice due dates', summary: 'due dates stored as instants', tags: ['api', 'bug'], by: 'mr', ago: 2, status: 'active',
    body: '## What happened\nInvoices due on the 31st showed as due on the 30th for customers west of UTC.\n\n## How it was caught\nA customer in Vancouver.\n\n## Root cause\nA date was stored as midnight UTC and converted to local time on display.\n\n## Fix\nStore due dates as plain dates.\n\n## Rule for next time\nStore a calendar date as a date, not as an instant, and convert only when a moment in time is meant.\n',
  },
  {
    task: 'CSV export of the usage report', summary: 'csv built in memory', tags: ['export'], by: 'ak', ago: 4, status: 'promoted', promotedTo: 'AGENTS.md',
    body: '## What happened\nThe first export built the whole file in memory and the worker was killed at 1.5 GB.\n\n## How it was caught\nThe large file test.\n\n## Root cause\nThe writer returned a string.\n\n## Fix\nStream rows to the response.\n\n## Rule for next time\nStream any export that can grow with the customer\'s data; never build it in memory.\n',
  },
  {
    task: 'Move sessions from cookies to Redis', summary: 'migration without a dry run', tags: ['auth', 'infra'], by: 'sz', ago: 24, status: 'superseded',
    body: '## What happened\nThe first migration run skipped 3 percent of sessions with an unusual encoding.\n\n## How it was caught\nThe count check after the run.\n\n## Root cause\nThe script assumed UTF-8.\n\n## Fix\nRun with a dry run first and compare counts.\n\n## Rule for next time\nRun every data migration as a dry run first and compare counts before the real run.\n',
  },
] as const

const pad = (n: number) => String(n).padStart(2, '0')
const dateOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function memoryBody(m: Memory): string {
  return `## Done\n${m.done}\n\n## Decisions\n${m.decisions ?? ''}\n\n## Files touched\n\n## Next step\n${m.next ?? ''}\n`
}

/** Writes the demo register into `<folder>/.register`. Returns the register's path. Refuses a folder that already has tasks. */
export async function seedDemo(folder: string, at: Date = new Date()): Promise<string> {
  fs.mkdirSync(folder, { recursive: true })
  if (hasRegister(folder) && (await loadRegister(diskFiles(registerRoot(folder)))).tasks.length > 0) {
    throw new Error(`${folder} already has a register with tasks. Give the demo an empty folder.`)
  }
  initRegister(folder)
  const root = registerRoot(folder)
  const files = diskFiles(root)
  const dayOf = (ago: number) => dateOf(new Date(at.getTime() - ago * DAY))

  // Two sprints: the old one closed, the current one active.
  const closed = await createSprint(files, {
    name: 'Auth hardening', start: dayOf(27), end: dayOf(14), today: dayOf(27),
    goal: 'Sessions, tokens and logins survive real traffic.\n\n- No user is logged out by a refresh\n- Sessions live in Redis',
  })
  const active = await createSprint(files, {
    name: 'Search and exports', start: dayOf(6), end: dayOf(-8), today: dayOf(6),
    goal: 'Search answers in under 200 ms and customers can take their data out as CSV.\n\n- Invoice search\n- Usage export\n- Public search is rate limited',
  })
  const sprintBody = async (id: string) => (await loadRegister(files)).sprints.find((s) => s.id === id)!
  for (const [id, status, ago] of [[closed, 'closed', 14], [active, 'active', 6]] as const) {
    const s = await sprintBody(id)
    await updateSprint(files, id, {
      name: str(s.data.name), start: str(s.data.start), end: str(s.data.end), status, body: s.body, today: dayOf(ago),
    })
  }
  const sprintId = { closed, active }

  const lockTimes = new Map<string, number>() // task ID -> when its claim was last refreshed
  const created = new Map<string, number>() // task ID -> when it was made
  const ids = new Map<string, string>() // title -> ID

  const setStatus = async (id: string, status: Status, today: string, actor: string) => {
    const e = (await loadRegister(files)).tasks.find((t) => t.id === id)!
    await updateTask(files, id, { title: str(e.data.title), status, tags: list(e.data.tags), body: e.body, today, actor })
  }
  const claim = async (id: string, lock: Lock, today: string) => {
    const when = new Date(at.getTime() - lock.minutesAgo * 60_000)
    await claimTask(files, id, lock.by, when, today)
    lockTimes.set(id, when.getTime())
  }

  // Oldest first, so that numbers within a day come out in the order the cards were made.
  const ordered = [...SPECS].sort((a, b) => b.ago - a.ago)
  for (const s of ordered) {
    const today = dayOf(s.ago)
    const actor = `viewer/${s.by}`
    const id = await createTask(files, {
      title: s.title, tags: s.tags, goal: s.goal, initials: s.by, today, priority: s.priority, sprint: s.sprint ? sprintId[s.sprint] : '', actor,
    })
    ids.set(s.title, id)
    created.set(id, at.getTime() - s.ago * DAY + (9 + (id.length % 6)) * HOUR - (at.getHours() * HOUR + at.getMinutes() * 60_000))
    if (s.memory) {
      await saveMemory(files, id, { agent: s.memory.agent, commit: '', phase: s.memory.phase, body: memoryBody(s.memory), today, actor: `${s.memory.agent}/${s.by}` })
    }
    const kids: { c: Child; id: string }[] = []
    for (const c of s.children ?? []) kids.push({ c, id: await addChild(files, id, c.title, today, actor) })
    for (const { c, id: childId } of kids) {
      if (c.lock) await claim(childId, c.lock, today)
      if (c.status !== 'open' && c.status !== 'in progress') await setStatus(childId, c.status, today, actor)
      else if (c.status === 'in progress' && !c.lock) await setStatus(childId, 'in progress', today, actor)
    }
    if (s.lock) await claim(id, s.lock, today)
    if (s.status !== 'open' && !(s.status === 'in progress' && s.lock)) await setStatus(id, s.status, today, s.lock?.by ?? actor)
  }

  // Mistakes, each linked to its task, and one superseded by another.
  const mistakeIds: string[] = []
  for (const m of MISTAKES) {
    const today = dayOf(m.ago)
    const id = await createMistake(files, {
      taskId: ids.get(m.task)!, summary: m.summary, tags: [...m.tags], body: m.body, initials: m.by, today, actor: `viewer/${m.by}`,
    })
    mistakeIds.push(id)
  }
  for (const [i, m] of MISTAKES.entries()) {
    if (m.status === 'active') continue
    const e = (await loadRegister(files)).mistakes.find((x) => x.id === mistakeIds[i])!
    await updateMistake(files, e.id, {
      status: m.status, tags: [...m.tags], supersededBy: m.status === 'superseded' ? mistakeIds[0] : '',
      promotedTo: 'promotedTo' in m ? m.promotedTo : '', body: e.body, today: dayOf(Math.max(0, m.ago - 1)),
    })
  }

  // Artifacts: a file under artifacts/<task id>/, a line in artifacts/index, and the task's own list.
  for (const s of SPECS) {
    if (!s.artifact) continue
    const id = ids.get(s.title)!
    const rel = `artifacts/${id}/${s.artifact.name}`
    await files.write(rel, s.artifact.text)
    await upsertIndexLine(files, 'artifacts', { id, title: s.artifact.title, status: 'report', updated: dayOf(Math.max(0, s.ago - 1)), path: rel })
    const e = (await loadRegister(files)).tasks.find((t) => t.id === id)!
    await files.write(e.path, setFrontMatter(e.raw, { artifacts: [rel] }))
  }

  // Spread each card's history over the days since it was made, ending when its claim was last
  // refreshed, or some hours ago when it has no claim.
  const fresh = (await loadRegister(files))
  for (const [i, t] of fresh.tasks.entries()) {
    const events = await readHistory(files, t.id)
    if (events.length === 0) continue
    const parent = created.get(str(t.data.parent)) ?? created.get(t.id) ?? at.getTime() - DAY
    const start = created.get(t.id) ?? parent + HOUR
    const end = Math.max(lockTimes.get(t.id) ?? at.getTime() - (2 + ((i * 7) % 30)) * HOUR, start + HOUR)
    // The last claim, and what followed it, happened when the claim was last refreshed.
    const lock = lockTimes.get(t.id)
    const claimAt = lock === undefined ? -1 : events.map((e) => e.type).lastIndexOf('claimed')
    const before = claimAt > 0 ? claimAt : events.length
    const finish = claimAt > 0 && lock !== undefined ? Math.max(lock - HOUR, start + HOUR) : end
    const step = before > 1 ? (finish - start) / (before - 1) : 0
    const moved: HistoryEvent[] = events.map((e, n) => ({
      ...e,
      at: new Date(claimAt > 0 && n >= claimAt && lock !== undefined ? lock + (n - claimAt) * 2000 : start + n * step)
        .toISOString().replace(/\.\d{3}Z$/, 'Z'),
    }))
    await files.write(`history/${t.id}.ndjson`, `${moved.map((e) => JSON.stringify(e)).join('\n')}\n`)
  }

  // A claim is live for four hours after the latest of claimed_at and the file's own change.
  for (const [id, when] of lockTimes) {
    const t = fresh.tasks.find((x) => x.id === id)!
    const files = [path.join(root, t.path), path.join(root, `memory/${id}.md`), path.join(root, `memory/${str(t.data.parent)}.md`)]
    for (const f of files) if (fs.existsSync(f)) fs.utimesSync(f, new Date(when), new Date(when))
  }
  return root
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const folder = process.argv[2]
  if (!folder) {
    console.error('Usage: npm run demo -- <folder>')
    process.exit(1)
  }
  try {
    const root = await seedDemo(path.resolve(folder))
    console.log(`Demo register written to ${root}`)
    console.log('Add the folder as a project on the Projects page to look at it.')
  } catch (e) {
    console.error((e as Error).message)
    process.exit(1)
  }
}
