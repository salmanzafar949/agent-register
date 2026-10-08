import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, onTestFinished } from 'vitest'
import { DiskFiles } from '../src/core/disk-files'
import type { AppendOptions, Change, DirEntry, FileStat, RegisterFiles, RemoveOptions, WriteOptions, WriteResult } from '../src/core/files'
import type { Db } from '../src/sql/db'
import { openDb } from '../src/sql/open'
import { createProject } from '../src/sql/projects'
import { SqlFiles } from '../src/sql/sql-files'
import { MemoryFiles } from './memory-files'

export const HEADER = '# id | title | status | last updated | path\n'

export function tempDir(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ar-')))
}

export function makeProject(files: Record<string, string> = {}): { project: string; root: string; files: DiskFiles } {
  const project = tempDir()
  const root = path.join(project, '.register')
  for (const d of ['tasks', 'artifacts', 'memory', 'mistakes']) {
    fs.mkdirSync(path.join(root, d), { recursive: true })
    fs.writeFileSync(path.join(root, d, 'index'), HEADER)
  }
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
  return { project, root, files: new DiskFiles(root) }
}

/** Set to a PostgreSQL connection string to run the shared suites on PostgreSQL too. */
export const POSTGRES_URL = process.env.TEST_POSTGRES_URL || undefined

/** The places a register can be kept, for suites that must give the same answers in each. PostgreSQL is added when TEST_POSTGRES_URL is set. */
export const BACKENDS = ['disk', 'memory', 'sqlite', ...(POSTGRES_URL ? (['postgres'] as const) : [])] as ('disk' | 'memory' | 'sqlite' | 'postgres')[]
export type Backend = (typeof BACKENDS)[number]

/** A register in one of the two places, with ways to look at it and change it that do not go through core. */
export interface Fx {
  files: RegisterFiles
  /** The register folder, for the disk only. */
  root?: string
  read(rel: string): Promise<string>
  has(rel: string): Promise<boolean>
  /** Write a file as an agent would, without core. */
  put(rel: string, text: string): Promise<void>
  /** Add text to the end of a file as an agent would. */
  add(rel: string, text: string): Promise<void>
  remove(rel: string): Promise<void>
  /** Set a file's modified time. */
  age(rel: string, mtimeMs: number): Promise<void>
  /** Make the register go missing, as if its folder were deleted. Returns files that say it is not there. */
  vanish(): Promise<RegisterFiles>
}

export function makeFx(backend: Backend, content: Record<string, string> = {}): Fx {
  if (backend === 'disk') {
    const { root, files } = makeProject(content)
    return {
      files, root,
      read: (rel) => files.readText(rel),
      has: (rel) => files.exists(rel),
      put: async (rel, text) => { await files.write(rel, text) },
      add: async (rel, text) => { await files.append(rel, text) },
      remove: async (rel) => { fs.rmSync(path.join(root, rel), { recursive: true, force: true }) },
      age: async (rel, ms) => { fs.utimesSync(path.join(root, rel), new Date(ms), new Date(ms)) },
      vanish: async () => { fs.rmSync(path.dirname(root), { recursive: true }); return files },
    }
  }
  const start = { ...Object.fromEntries(['tasks', 'artifacts', 'memory', 'mistakes'].map((d) => [`${d}/index`, HEADER])), ...content }
  if (backend === 'sqlite' || backend === 'postgres') return sqlFx(backend, start)
  const files = new MemoryFiles(start)
  return {
    files,
    read: (rel) => files.readText(rel),
    has: (rel) => files.exists(rel),
    put: async (rel, text) => { await files.write(rel, text) },
    add: async (rel, text) => { await files.append(rel, text) },
    remove: async (rel) => { await files.remove(rel).catch(() => undefined) },
    age: async (rel, ms) => files.touch(rel, ms),
    vanish: async () => new MemoryFiles({}, { rootExists: false }),
  }
}

/**
 * RegisterFiles whose database is opened in the background. It lets makeFx stay synchronous: every call waits for
 * the database to be ready, and calls made inside a unit of work reach the SqlFiles in the same async flow.
 */
class DeferredFiles implements RegisterFiles {
  readonly label = 'database'
  readonly revisions = true
  constructor(private readonly ready: Promise<SqlFiles>) {}
  private on<T>(f: (files: SqlFiles) => Promise<T>): Promise<T> { return this.ready.then(f) }
  list(dir: string): Promise<DirEntry[]> { return this.on((f) => f.list(dir)) }
  readText(p: string): Promise<string> { return this.on((f) => f.readText(p)) }
  readBytes(p: string): Promise<Uint8Array> { return this.on((f) => f.readBytes(p)) }
  stat(p: string): Promise<FileStat | undefined> { return this.on((f) => f.stat(p)) }
  exists(p: string): Promise<boolean> { return this.on((f) => f.exists(p)) }
  write(p: string, c: string | Uint8Array, o?: WriteOptions): Promise<WriteResult> { return this.on((f) => f.write(p, c, o)) }
  append(p: string, t: string, o?: AppendOptions): Promise<WriteResult> { return this.on((f) => f.append(p, t, o)) }
  remove(p: string, o?: RemoveOptions): Promise<WriteResult> { return this.on((f) => f.remove(p, o)) }
  currentRev(): Promise<number> { return this.on((f) => f.currentRev()) }
  changedSince(rev: number): Promise<Change[]> { return this.on((f) => f.changedSince(rev)) }
  exclusive<T>(fn: () => Promise<T>): Promise<T> { return this.on((f) => f.exclusive(fn)) }
}

const toClose: (() => Promise<void>)[] = []
afterAll(async () => {
  for (const close of toClose.splice(0).reverse()) await close().catch(() => undefined)
})

// One schema for the file on PostgreSQL; each register in it is a project of its own, removed when its test is done.
let sharedPg: Promise<Db> | undefined
function postgresDb(): Promise<Db> {
  sharedPg ??= (async () => {
    const schema = `t_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
    const admin = await openDb(POSTGRES_URL!, { migrate: false })
    await admin.run(`CREATE SCHEMA ${schema}`)
    const db = await openDb(POSTGRES_URL!, { schema })
    toClose.push(async () => {
      await db.close()
      await admin.run(`DROP SCHEMA ${schema} CASCADE`)
      await admin.close()
    })
    return db
  })()
  return sharedPg
}

let counter = 0

/** A register in SQLite (memory or a temp file) or in PostgreSQL, seeded with `content`. */
export function sqlFx(backend: 'sqlite' | 'sqlite-file' | 'postgres', content: Record<string, string>): Fx {
  const project = `p${process.pid}x${++counter}`
  const ready = (async () => {
    let db: Db
    if (backend === 'postgres') {
      db = await postgresDb()
      toClose.push(async () => { await db.run('DELETE FROM projects WHERE id = ?', [project]) })
    } else {
      db = await openDb(backend === 'sqlite-file' ? path.join(tempDir(), 'register.db') : ':memory:')
      toClose.push(() => db.close())
    }
    await createProject(db, project)
    const files = new SqlFiles(db, project)
    for (const [rel, text] of Object.entries(content)) await files.write(rel, text)
    return { db, files }
  })()
  const files = new DeferredFiles(ready.then((r) => r.files))
  return {
    files,
    read: (rel) => files.readText(rel),
    has: (rel) => files.exists(rel),
    put: async (rel, text) => { await files.write(rel, text) },
    add: async (rel, text) => { await files.append(rel, text) },
    remove: async (rel) => { await files.remove(rel).catch(() => undefined) },
    age: async (rel, ms) => {
      const { db } = await ready
      await db.run('UPDATE files SET changed_at = ? WHERE project = ? AND path = ?', [ms, project, rel])
    },
    vanish: async () => {
      const { db } = await ready
      await db.run('DELETE FROM projects WHERE id = ?', [project])
      return files
    },
  }
}

export const TASK_ID = 'T-20261001-sz-1'
export const MISTAKE_ID = 'M-20260928-ak-1'
export const TASK_FILE = `tasks/${TASK_ID}-e2e-flaky-login.md`
export const MISTAKE_FILE = `mistakes/${MISTAKE_ID}-token-expiry.md`

// A healthy register in the older (spec v0.1) shape: a bare claimed_by, a mistake ID
// in the task's mistakes list, and a mistakes index line with a title and no tags.
// It must stay free of warnings. fixtureV2() is the same register in the v0.2 shape.
export function fixture(): Record<string, string> {
  return {
    [TASK_FILE]: `---
id: ${TASK_ID}
title: Flaky e2e login test
status: in progress
claimed_by: codex
claimed_at: 2026-10-01T09:12:00Z
tags: [e2e, auth]
updated: 2026-10-01
memory: memory/${TASK_ID}.md
artifacts: [artifacts/${TASK_ID}/retry-report.md]
mistakes: [${MISTAKE_ID}]
---
## Goal
The login test passes 50 runs in a row.

## Children
### ${TASK_ID}.1 — retry wrapper
`,
    'tasks/index': `${HEADER}- ${TASK_ID} | Flaky e2e login test | in progress (codex) | 2026-10-01 | ${TASK_FILE}\n`,
    [`memory/${TASK_ID}.md`]: `---
task: ${TASK_ID}
agent: claude-code
updated: 2026-10-01
commit:
---
## Done
Added a retry wrapper.

## Decisions
## Files touched
## Next step
Run it 50 times on CI.
`,
    'memory/index': `${HEADER}- ${TASK_ID} | Flaky e2e login test | claude-code | 2026-10-01 | memory/${TASK_ID}.md\n`,
    [MISTAKE_FILE]: `---
id: ${MISTAKE_ID}
task: ${TASK_ID}
tags: [auth]
date: 2026-09-28
status: active
superseded_by:
promoted_to:
---
## What happened
The token expired mid-test.

## Rule for next time
Refresh the token before each login step.
`,
    'mistakes/index': `${HEADER}- ${MISTAKE_ID} | token expiry | active | 2026-09-28 | ${MISTAKE_FILE}\n`,
    [`artifacts/${TASK_ID}/retry-report.md`]: '# Retry report\n\n48 of 50 runs passed.\n',
    'artifacts/index': `${HEADER}- ${TASK_ID} | Retry report | report | 2026-10-01 | artifacts/${TASK_ID}/retry-report.md\n`,
  }
}

export function fixtureV2(): Record<string, string> {
  const f = fixture()
  f[TASK_FILE] = f[TASK_FILE]
    .replace('claimed_by: codex', 'claimed_by: codex/sz')
    .replace(`mistakes: [${MISTAKE_ID}]`, `mistakes: [${MISTAKE_FILE}]`)
  f['tasks/index'] = f['tasks/index'].replace('(codex)', '(codex/sz)')
  f[`memory/${TASK_ID}.md`] = f[`memory/${TASK_ID}.md`].replace('commit:\n', 'commit:\nphase: build\n')
  f['mistakes/index'] =
    `${HEADER}- ${MISTAKE_ID} | Refresh the token before each login step. | active [auth] | 2026-09-28 | ${MISTAKE_FILE}\n`
  return f
}

export const CHILD_ID = `${TASK_ID}.1`
export const CHILD_FILE = `tasks/${CHILD_ID}-retry-wrapper.md`
export const SPRINT_ID = 'S-20261006-1'
export const SPRINT_FILE = `sprints/${SPRINT_ID}-board-foundations.md`

// fixtureV2() with what spec v0.3 adds: the first child has its own file, a second
// child is inline, and the task has a priority and is in a sprint.
export function fixtureV3(): Record<string, string> {
  const f = fixtureV2()
  f[TASK_FILE] = f[TASK_FILE]
    .replace('updated: 2026-10-01\n', `updated: 2026-10-01\npriority: high\nsprint: ${SPRINT_ID}\n`)
    .replace(/$/, `### ${TASK_ID}.2 — tune timeouts\n`)
  f[CHILD_FILE] = `---
id: ${CHILD_ID}
title: retry wrapper
parent: ${TASK_ID}
status: open
claimed_by:
claimed_at:
tags: [e2e, auth]
updated: 2026-10-01
memory: memory/${TASK_ID}.md
artifacts: []
mistakes: []
---
## Goal
Retries are wrapped.
`
  f['tasks/index'] += `- ${CHILD_ID} | retry wrapper | open | 2026-10-01 | ${CHILD_FILE}\n`
  f[SPRINT_FILE] = `---
id: ${SPRINT_ID}
name: Board foundations
start: 2026-10-06
end: 2026-10-19
status: active              # planned | active | closed
---
## Goal
A board on files.
`
  f['sprints/index'] = `${HEADER}- ${SPRINT_ID} | Board foundations | active | 2026-10-06 | ${SPRINT_FILE}\n`
  return f
}

/** The one script the pages may load: the app's own, from its own origin. */
export const SCRIPT_TAG = '<script src="/static/board.js" defer="">'

/** What is wrong with a page's scripts, as a list of findings; empty when the page keeps the script rule. */
export function scriptProblems(html: string): string[] {
  const problems: string[] = []
  const tags = html.match(/<script\b[^>]*>/gi) ?? []
  if (tags.length !== 1 || tags[0] !== SCRIPT_TAG) problems.push(`script tags: ${JSON.stringify(tags)}`)
  if (!html.includes(`${SCRIPT_TAG}</script>`)) problems.push('the script tag has content')
  // Attribute values are emptied first, so that escaped text inside one is not taken for an attribute.
  const handler = /<[^>]*\son[a-z]+\s*=/i.exec(html.replace(/"[^"]*"/g, '""'))
  if (handler) problems.push(`inline event handler: ${handler[0]}`)
  if (/\s(href|src|action|formaction)\s*=\s*"?\s*javascript:/i.test(html)) problems.push('a javascript: address')
  return problems
}

/** The disk implementation over a register folder, for tests that check what a server or script left on disk. */
export const disk = (root: string): DiskFiles => new DiskFiles(root)

/** A new, migrated database that nothing else uses: an in-memory SQLite one, or a schema of its own on PostgreSQL. Closed after the file's tests. */
export async function freshDb(backend: 'sqlite' | 'postgres'): Promise<Db> {
  // Closed when the test that asked for it is over, or after the file's tests when it was asked for outside one:
  // a PostgreSQL server only has so many connections, and every test file runs at once.
  const later = (close: () => Promise<void>) => {
    try {
      onTestFinished(close)
    } catch {
      toClose.push(close)
    }
  }
  if (backend === 'sqlite') {
    const db = await openDb(':memory:')
    later(() => db.close())
    return db
  }
  const schema = `t_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  const admin = await openDb(POSTGRES_URL!, { migrate: false, pool: 1 })
  await admin.run(`CREATE SCHEMA ${schema}`)
  await admin.close()
  const db = await openDb(POSTGRES_URL!, { schema, pool: 3 })
  later(async () => {
    await db.close()
    const drop = await openDb(POSTGRES_URL!, { migrate: false, pool: 1 })
    await drop.run(`DROP SCHEMA ${schema} CASCADE`)
    await drop.close()
  })
  return db
}

/** The databases the SQL suites run on: SQLite always, PostgreSQL when TEST_POSTGRES_URL is set. */
export const SQL_BACKENDS = BACKENDS.filter((b): b is 'sqlite' | 'postgres' => b === 'sqlite' || b === 'postgres')

/**
 * Two connections to one database, as two server processes would have: a SQLite file opened twice, or a PostgreSQL
 * schema with two pools. Migrated once. Closed (and the schema dropped) when the test is over.
 */
export async function twoConnections(backend: 'sqlite' | 'postgres'): Promise<{ a: Db; b: Db; file?: string }> {
  const later = (close: () => Promise<void>) => {
    try {
      onTestFinished(close)
    } catch {
      toClose.push(close)
    }
  }
  if (backend === 'sqlite') {
    const file = path.join(tempDir(), 'shared.db')
    const a = await openDb(file)
    const b = await openDb(file)
    later(async () => { await a.close(); await b.close() })
    return { a, b, file }
  }
  const schema = `t_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  const admin = await openDb(POSTGRES_URL!, { migrate: false, pool: 1 })
  await admin.run(`CREATE SCHEMA ${schema}`)
  await admin.close()
  const a = await openDb(POSTGRES_URL!, { schema, pool: 3 })
  const b = await openDb(POSTGRES_URL!, { schema, pool: 3, migrate: false })
  later(async () => {
    await a.close()
    await b.close()
    const drop = await openDb(POSTGRES_URL!, { migrate: false, pool: 1 })
    await drop.run(`DROP SCHEMA ${schema} CASCADE`)
    await drop.close()
  })
  return { a, b }
}
