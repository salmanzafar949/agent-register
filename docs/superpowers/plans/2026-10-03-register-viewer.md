# Register Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local web app in `app/` where a developer adds a project by folder path and can list, open, search and edit everything in its `.register/`.

**Architecture:** `app/src/core/` is a web-free library that parses, loads, checks, searches and writes a `.register/` folder. `app/src/projects.ts` keeps the project list in a JSON file. `app/src/server/` is a Hono app that renders pages on the server with Hono JSX and calls core. Nothing is copied or cached: every request reads from disk.

**Tech Stack:** Node 20+, TypeScript (ESM, run with `tsx`), Hono, `@hono/node-server`, `yaml`, `marked`, `sanitize-html`, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-03-register-viewer-design.md`. Register formats come from `SPEC.md` at the repo root.

## Global Constraints

- The server binds to `127.0.0.1` only; default port 4747 (`PORT` overrides).
- No client-side JavaScript. Filters and search are GET forms; edits are POST forms.
- `app/src/core/` must not import from `hono`, `app/src/server/` or `app/src/projects.ts`.
- Every file path that comes from a request or from register content goes through `resolveInside` and must stay inside the project's `.register/`.
- Files are the source of truth. `index` files are read only for health checks and written only to keep one entry's own line current; other lines and their order are never changed.
- No delete anywhere. Artifacts are read-only.
- A claim is live for 4 hours after the latest of `claimed_at`, the task file's modification time and its memory file's modification time.
- Stale memory threshold: more than 20 commits behind HEAD.
- Project list file: `~/.agent-register/projects.json`, overridden by `AGENT_REGISTER_HOME`.
- Commits: plain messages, authored by the repo owner, with no co-author, session or "generated with" lines (see `AGENTS.md`).
- Register task for this work: `T-20261003-sz-1`. After each plan task, update `.register/memory/T-20261003-sz-1.md` (Done, Files touched, Next step, `commit`) and the task's `updated` date.
- All commands below run from `app/` unless a path says otherwise.

## Review Focus

1. **A title containing `|` or a line break.** It would split or corrupt the entry's index line. Expected: the title is flattened to one line with no `|` before it is written. Pinned in Task 4.
2. **A symlink inside `.register/` that points outside it.** Expected: it is refused like any other path escape, never read. Pinned in Task 2.
3. **A memory `commit` value that is not a commit hash** (for example `--output=/tmp/x`). Expected: it never reaches `git`; the memory is reported as unknown to the repository. Pinned in Task 5.
4. **Front-matter values YAML reads as non-strings** (`commit: 1234567`, `tags: auth`, `id: 42`) and files saved with CRLF line endings. Expected: loaded as strings and lists with no crash, and a form-submitted body is stored with `\n` line endings. Pinned in Tasks 1 and 4.
5. **A project whose folder was deleted or renamed after it was added, or a corrupted `projects.json`.** Expected: the project list still renders, shows the project in an error state and lets you remove it; a corrupted file gives a clear error naming the file. Pinned in Tasks 7 and 8.

## File Structure

```
app/
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── README.md
├── src/
│   ├── core/
│   │   ├── parse.ts      # front matter and index-line parsing
│   │   ├── paths.ts      # confinement to .register/
│   │   ├── register.ts   # load a register into entries
│   │   ├── ids.ts        # slugs, next task/mistake/child ID
│   │   ├── write.ts      # atomic writes, front-matter edits, index lines, task/mistake/memory operations
│   │   ├── health.ts     # claim state and warnings
│   │   ├── git.ts        # commits-behind lookup
│   │   └── search.ts     # plain-text search
│   ├── projects.ts       # project list and identity
│   ├── server/
│   │   ├── app.tsx       # createApp: middleware, error pages, route registration
│   │   ├── context.tsx   # Deps, page(), open(), form helpers
│   │   ├── layout.tsx    # Layout, Chip, CSS
│   │   ├── markdown.ts   # sanitised markdown rendering
│   │   ├── project-routes.tsx
│   │   ├── read-routes.tsx
│   │   └── edit-routes.tsx
│   └── main.ts
└── test/
    ├── helpers.ts
    ├── parse.test.ts  register.test.ts  ids.test.ts  write.test.ts
    ├── health.test.ts search.test.ts    projects.test.ts
    └── server-projects.test.ts  server-read.test.ts  server-edit.test.ts
```

---

### Task 1: Scaffold and parsing

**Files:**
- Create: `app/package.json`, `app/tsconfig.json`, `app/vitest.config.ts`, `app/src/core/parse.ts`, `app/test/parse.test.ts`

**Interfaces:**
- Produces: `FRONT_MATTER: RegExp`; `parseDoc(raw: string): { data: Record<string, unknown>; body: string; error?: string }`; `str(v: unknown): string`; `list(v: unknown): string[]`; `interface IndexLine { id: string; title: string; status: string; updated: string; path: string }`; `parseIndex(raw: string): IndexLine[]`; `formatIndexLine(l: IndexLine): string`

- [ ] **Step 1: Create the package**

`app/package.json`:

```json
{
  "name": "agent-register-app",
  "private": true,
  "type": "module",
  "engines": { "node": ">=20" },
  "scripts": {
    "start": "tsx src/main.ts",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  }
}
```

`app/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "jsx": "react-jsx",
    "jsxImportSource": "hono/jsx",
    "types": ["node"]
  },
  "include": ["src", "test"]
}
```

`app/vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
  esbuild: { jsx: 'automatic', jsxImportSource: 'hono/jsx' },
  test: { include: ['test/**/*.test.ts'] },
})
```

Run:

```bash
npm install hono @hono/node-server yaml marked sanitize-html
npm install -D typescript tsx vitest @types/node @types/sanitize-html
```

- [ ] **Step 2: Write the failing test**

`app/test/parse.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { formatIndexLine, list, parseDoc, parseIndex, str } from '../src/core/parse'

describe('parseDoc', () => {
  it('splits front matter from body', () => {
    const d = parseDoc('---\nid: T-1\ntags: [e2e, auth]\nupdated: 2026-10-01\n---\n## Goal\nDone.\n')
    expect(d.error).toBeUndefined()
    expect(d.data.id).toBe('T-1')
    expect(d.data.tags).toEqual(['e2e', 'auth'])
    expect(d.data.updated).toBe('2026-10-01')
    expect(d.body).toBe('## Goal\nDone.\n')
  })

  it('reports a file with no front matter', () => {
    const d = parseDoc('just text')
    expect(d.error).toBe('no front matter')
    expect(d.body).toBe('just text')
  })

  it('reports unparseable front matter without throwing', () => {
    const d = parseDoc('---\ntags: [a, b\n---\nbody')
    expect(d.error).toMatch(/cannot be parsed/)
    expect(d.body).toBe('body')
  })

  it('reads CRLF files', () => {
    const d = parseDoc('---\r\nid: T-1\r\n---\r\nbody\r\n')
    expect(d.data.id).toBe('T-1')
  })
})

describe('str and list', () => {
  it('turns non-string YAML values into strings', () => {
    const d = parseDoc('---\ncommit: 1234567\nid: 42\ntags: auth\nclaimed_by:\n---\n')
    expect(str(d.data.commit)).toBe('1234567')
    expect(str(d.data.id)).toBe('42')
    expect(str(d.data.claimed_by)).toBe('')
    expect(list(d.data.tags)).toEqual(['auth'])
    expect(list(undefined)).toEqual([])
  })
})

describe('index lines', () => {
  const raw = '# id | title | status | last updated | path\n- T-1 | Fix login | in progress (codex) | 2026-10-01 | tasks/T-1-fix-login.md\nnot a line\n'

  it('parses entry lines and skips the rest', () => {
    expect(parseIndex(raw)).toEqual([
      { id: 'T-1', title: 'Fix login', status: 'in progress (codex)', updated: '2026-10-01', path: 'tasks/T-1-fix-login.md' },
    ])
  })

  it('formats a line the way it parses', () => {
    const [line] = parseIndex(raw)
    expect(formatIndexLine(line)).toBe('- T-1 | Fix login | in progress (codex) | 2026-10-01 | tasks/T-1-fix-login.md')
  })
})
```

- [ ] **Step 3: Run it and confirm it fails**

Run: `npx vitest run test/parse.test.ts`
Expected: FAIL, cannot resolve `../src/core/parse`.

- [ ] **Step 4: Implement**

`app/src/core/parse.ts`:

```ts
import { parse as parseYaml } from 'yaml'

export const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/

export interface Parsed {
  data: Record<string, unknown>
  body: string
  error?: string
}

export function parseDoc(raw: string): Parsed {
  const m = FRONT_MATTER.exec(raw)
  if (!m) return { data: {}, body: raw, error: 'no front matter' }
  try {
    const data = parseYaml(m[1])
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      return { data: {}, body: m[2], error: 'front matter is not a list of fields' }
    }
    return { data: data as Record<string, unknown>, body: m[2] }
  } catch (e) {
    const reason = (e as Error).message.split('\n')[0]
    return { data: {}, body: m[2], error: `front matter cannot be parsed: ${reason}` }
  }
}

export const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim())

export const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : []

export interface IndexLine {
  id: string
  title: string
  status: string
  updated: string
  path: string
}

export function parseIndex(raw: string): IndexLine[] {
  const out: IndexLine[] = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('- ')) continue
    const p = line.slice(2).split('|').map((s) => s.trim())
    if (p.length < 5) continue
    out.push({ id: p[0], title: p[1], status: p[2], updated: p[3], path: p.slice(4).join('|') })
  }
  return out
}

export const formatIndexLine = (l: IndexLine): string =>
  `- ${l.id} | ${l.title} | ${l.status} | ${l.updated} | ${l.path}`
```

- [ ] **Step 5: Run the tests and the type check**

Run: `npx vitest run test/parse.test.ts && npm run typecheck`
Expected: all tests PASS, no type errors.

- [ ] **Step 6: Commit**

```bash
git add app/package.json app/package-lock.json app/tsconfig.json app/vitest.config.ts app/src/core/parse.ts app/test/parse.test.ts
git commit -m "Add app scaffold and register file parsing"
```

---

### Task 2: Path confinement and loading a register

**Files:**
- Create: `app/src/core/paths.ts`, `app/src/core/register.ts`, `app/test/helpers.ts`, `app/test/register.test.ts`

**Interfaces:**
- Consumes: `parseDoc`, `parseIndex`, `str`, `IndexLine` from Task 1.
- Produces:
  - `class PathEscapeError extends Error`; `registerRoot(projectPath: string): string`; `resolveInside(root: string, rel: string): string` (absolute path, throws `PathEscapeError`)
  - `type Folder = 'tasks' | 'memory' | 'mistakes' | 'artifacts'`; `FOLDERS: Folder[]`; `type Kind = 'task' | 'memory' | 'mistake'`
  - `interface Entry { kind: Kind; id: string; path: string; raw: string; data: Record<string, unknown>; body: string; mtimeMs: number; error?: string }` where `path` is relative to the register root with `/` separators
  - `interface ArtifactFile { taskId: string; path: string; size: number }`
  - `interface Register { root: string; tasks: Entry[]; memory: Entry[]; mistakes: Entry[]; artifacts: ArtifactFile[]; indexes: Record<Folder, IndexLine[]> }`
  - `class RegisterNotFoundError extends Error`; `loadRegister(root: string): Register`; `titleOf(e: Entry): string`
  - Test helpers: `tempDir(): string`; `makeProject(files?: Record<string, string>): { project: string; root: string }`; `fixture(): Record<string, string>` (a healthy register with one task, memory, mistake and artifact)

- [ ] **Step 1: Write the test helpers**

`app/test/helpers.ts`:

```ts
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const HEADER = '# id | title | status | last updated | path\n'

export function tempDir(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ar-')))
}

export function makeProject(files: Record<string, string> = {}): { project: string; root: string } {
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
  return { project, root }
}

export const TASK_ID = 'T-20261001-sz-1'
export const MISTAKE_ID = 'M-20260928-ak-1'

export function fixture(): Record<string, string> {
  return {
    [`tasks/${TASK_ID}-e2e-flaky-login.md`]: `---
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
    'tasks/index': `${HEADER}- ${TASK_ID} | Flaky e2e login test | in progress (codex) | 2026-10-01 | tasks/${TASK_ID}-e2e-flaky-login.md\n`,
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
    [`mistakes/${MISTAKE_ID}-token-expiry.md`]: `---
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
    'mistakes/index': `${HEADER}- ${MISTAKE_ID} | token expiry | active | 2026-09-28 | mistakes/${MISTAKE_ID}-token-expiry.md\n`,
    [`artifacts/${TASK_ID}/retry-report.md`]: '# Retry report\n\n48 of 50 runs passed.\n',
    'artifacts/index': `${HEADER}- ${TASK_ID} | Retry report | report | 2026-10-01 | artifacts/${TASK_ID}/retry-report.md\n`,
  }
}
```

- [ ] **Step 2: Write the failing test**

`app/test/register.test.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PathEscapeError, resolveInside } from '../src/core/paths'
import { RegisterNotFoundError, loadRegister, titleOf } from '../src/core/register'
import { MISTAKE_ID, TASK_ID, fixture, makeProject, tempDir } from './helpers'

describe('resolveInside', () => {
  it('returns an absolute path inside the root', () => {
    const { root } = makeProject()
    expect(resolveInside(root, 'tasks/index')).toBe(path.join(root, 'tasks', 'index'))
  })

  it('rejects paths that leave the root', () => {
    const { root } = makeProject()
    expect(() => resolveInside(root, '../secret')).toThrow(PathEscapeError)
    expect(() => resolveInside(root, '/etc/passwd')).toThrow(PathEscapeError)
    expect(() => resolveInside(root, 'tasks/\0x')).toThrow(PathEscapeError)
  })

  it('rejects a symlink that points outside the root', () => {
    const { root } = makeProject()
    const outside = path.join(tempDir(), 'secret.md')
    fs.writeFileSync(outside, 'secret')
    fs.symlinkSync(outside, path.join(root, 'artifacts', 'link.md'))
    expect(() => resolveInside(root, 'artifacts/link.md')).toThrow(PathEscapeError)
  })
})

describe('loadRegister', () => {
  it('loads tasks, memory, mistakes, artifacts and indexes', () => {
    const { root } = makeProject(fixture())
    const reg = loadRegister(root)
    expect(reg.tasks.map((t) => t.id)).toEqual([TASK_ID])
    expect(reg.tasks[0].path).toBe(`tasks/${TASK_ID}-e2e-flaky-login.md`)
    expect(reg.tasks[0].error).toBeUndefined()
    expect(reg.memory[0].id).toBe(TASK_ID)
    expect(reg.mistakes[0].id).toBe(MISTAKE_ID)
    expect(reg.artifacts).toEqual([
      { taskId: TASK_ID, path: `artifacts/${TASK_ID}/retry-report.md`, size: expect.any(Number) },
    ])
    expect(reg.indexes.tasks).toHaveLength(1)
    expect(reg.indexes.artifacts[0].path).toBe(`artifacts/${TASK_ID}/retry-report.md`)
  })

  it('keeps malformed files as entries with an error', () => {
    const { root } = makeProject({
      'tasks/T-broken.md': 'no front matter here',
      'tasks/T-partial.md': '---\nid: T-partial\n---\nbody',
    })
    const reg = loadRegister(root)
    const broken = reg.tasks.find((t) => t.path === 'tasks/T-broken.md')!
    expect(broken.id).toBe('T-broken')
    expect(broken.error).toBe('no front matter')
    const partial = reg.tasks.find((t) => t.id === 'T-partial')!
    expect(partial.error).toBe('missing required field: title, status')
  })

  it('treats a missing folder as empty and a missing register as an error', () => {
    const { root } = makeProject()
    fs.rmSync(path.join(root, 'mistakes'), { recursive: true })
    expect(loadRegister(root).mistakes).toEqual([])
    expect(() => loadRegister(path.join(tempDir(), '.register'))).toThrow(RegisterNotFoundError)
  })

  it('does not follow a symlinked artifact that leaves the register', () => {
    const { root } = makeProject()
    const outside = path.join(tempDir(), 'secret.md')
    fs.writeFileSync(outside, 'secret')
    fs.mkdirSync(path.join(root, 'artifacts', 'T-1'))
    fs.symlinkSync(outside, path.join(root, 'artifacts', 'T-1', 'link.md'))
    expect(loadRegister(root).artifacts).toEqual([])
  })
})

describe('titleOf', () => {
  it('uses the title field, then the file slug, then the id', () => {
    const { root } = makeProject(fixture())
    const reg = loadRegister(root)
    expect(titleOf(reg.tasks[0])).toBe('Flaky e2e login test')
    expect(titleOf(reg.mistakes[0])).toBe('token expiry')
    expect(titleOf(reg.memory[0])).toBe(TASK_ID)
  })
})
```

- [ ] **Step 3: Run it and confirm it fails**

Run: `npx vitest run test/register.test.ts`
Expected: FAIL, cannot resolve `../src/core/paths`.

- [ ] **Step 4: Implement**

`app/src/core/paths.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'

export class PathEscapeError extends Error {}

export function registerRoot(projectPath: string): string {
  return path.join(path.resolve(projectPath), '.register')
}

const inside = (root: string, abs: string): boolean => abs === root || abs.startsWith(root + path.sep)

export function resolveInside(root: string, rel: string): string {
  if (rel.includes('\0')) throw new PathEscapeError('path contains a null byte')
  const base = path.resolve(root)
  const abs = path.resolve(base, rel)
  if (!inside(base, abs)) throw new PathEscapeError(`${rel} is outside the register`)
  if (fs.existsSync(abs) && !inside(fs.realpathSync(base), fs.realpathSync(abs))) {
    throw new PathEscapeError(`${rel} links outside the register`)
  }
  return abs
}
```

`app/src/core/register.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'
import { type IndexLine, parseDoc, parseIndex, str } from './parse'
import { PathEscapeError, resolveInside } from './paths'

export type Folder = 'tasks' | 'memory' | 'mistakes' | 'artifacts'
export const FOLDERS: Folder[] = ['tasks', 'memory', 'mistakes', 'artifacts']
export type Kind = 'task' | 'memory' | 'mistake'

export interface Entry {
  kind: Kind
  id: string
  path: string
  raw: string
  data: Record<string, unknown>
  body: string
  mtimeMs: number
  error?: string
}

export interface ArtifactFile {
  taskId: string
  path: string
  size: number
}

export interface Register {
  root: string
  tasks: Entry[]
  memory: Entry[]
  mistakes: Entry[]
  artifacts: ArtifactFile[]
  indexes: Record<Folder, IndexLine[]>
}

export class RegisterNotFoundError extends Error {}

const REQUIRED: Record<Kind, string[]> = {
  task: ['id', 'title', 'status'],
  memory: ['task'],
  mistake: ['id', 'task'],
}
const ID_FIELD: Record<Kind, string> = { task: 'id', memory: 'task', mistake: 'id' }

function safe(root: string, rel: string): string | undefined {
  try {
    return resolveInside(root, rel)
  } catch (e) {
    if (e instanceof PathEscapeError) return undefined
    throw e
  }
}

function loadEntries(root: string, folder: Folder, kind: Kind): Entry[] {
  const dir = path.join(root, folder)
  if (!fs.existsSync(dir)) return []
  const out: Entry[] = []
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.md')) continue
    const rel = `${folder}/${name}`
    const abs = safe(root, rel)
    if (!abs || !fs.statSync(abs).isFile()) continue
    const raw = fs.readFileSync(abs, 'utf8')
    const parsed = parseDoc(raw)
    let error = parsed.error
    if (!error) {
      const missing = REQUIRED[kind].filter((k) => !str(parsed.data[k]))
      if (missing.length) error = `missing required field: ${missing.join(', ')}`
    }
    out.push({
      kind,
      id: str(parsed.data[ID_FIELD[kind]]) || name.replace(/\.md$/, ''),
      path: rel,
      raw,
      data: parsed.data,
      body: parsed.body,
      mtimeMs: fs.statSync(abs).mtimeMs,
      error,
    })
  }
  return out
}

function loadArtifacts(root: string): ArtifactFile[] {
  const out: ArtifactFile[] = []
  const walk = (rel: string) => {
    const dir = path.join(root, rel)
    if (!fs.existsSync(dir)) return
    for (const name of fs.readdirSync(dir).sort()) {
      const childRel = `${rel}/${name}`
      if (childRel === 'artifacts/index') continue
      const abs = safe(root, childRel)
      if (!abs) continue
      const stat = fs.statSync(abs)
      if (stat.isDirectory()) walk(childRel)
      else if (stat.isFile()) out.push({ taskId: childRel.split('/')[1], path: childRel, size: stat.size })
    }
  }
  walk('artifacts')
  return out
}

function loadIndex(root: string, folder: Folder): IndexLine[] {
  const abs = path.join(root, folder, 'index')
  return fs.existsSync(abs) ? parseIndex(fs.readFileSync(abs, 'utf8')) : []
}

export function loadRegister(root: string): Register {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new RegisterNotFoundError(`No .register/ folder at ${root}`)
  }
  return {
    root,
    tasks: loadEntries(root, 'tasks', 'task'),
    memory: loadEntries(root, 'memory', 'memory'),
    mistakes: loadEntries(root, 'mistakes', 'mistake'),
    artifacts: loadArtifacts(root),
    indexes: {
      tasks: loadIndex(root, 'tasks'),
      memory: loadIndex(root, 'memory'),
      mistakes: loadIndex(root, 'mistakes'),
      artifacts: loadIndex(root, 'artifacts'),
    },
  }
}

export function titleOf(e: Entry): string {
  const title = str(e.data.title)
  if (title) return title
  const stem = path.basename(e.path, '.md')
  const slug = stem.startsWith(`${e.id}-`) ? stem.slice(e.id.length + 1) : ''
  return slug ? slug.replaceAll('-', ' ') : e.id
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run test/register.test.ts && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 6: Commit**

```bash
git add app/src/core/paths.ts app/src/core/register.ts app/test/helpers.ts app/test/register.test.ts
git commit -m "Load a register from disk with path confinement"
```

---

### Task 3: IDs and slugs

**Files:**
- Create: `app/src/core/ids.ts`, `app/test/ids.test.ts`

**Interfaces:**
- Produces: `slugify(title: string): string`; `INITIALS: RegExp` (`/^[a-z0-9]{1,8}$/`); `nextId(prefix: 'T' | 'M', date: string, initials: string, existing: string[]): string` where `date` is `YYYY-MM-DD`; `nextChildId(parentId: string, body: string): string`

- [ ] **Step 1: Write the failing test**

`app/test/ids.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { INITIALS, nextChildId, nextId, slugify } from '../src/core/ids'

describe('slugify', () => {
  it('makes a short kebab-case slug', () => {
    expect(slugify('Flaky e2e Login Test!')).toBe('flaky-e2e-login-test')
    expect(slugify('  ---  ')).toBe('untitled')
    expect(slugify('a'.repeat(80)).length).toBeLessThanOrEqual(40)
    expect(slugify('../../etc/passwd')).toBe('etc-passwd')
  })
})

describe('nextId', () => {
  it('starts at 1 for a new date and initials', () => {
    expect(nextId('T', '2026-10-03', 'sz', [])).toBe('T-20261003-sz-1')
  })

  it('counts past the highest existing number with the same prefix', () => {
    const existing = ['T-20261003-sz-1', 'T-20261003-sz-4', 'T-20261003-ak-9', 'T-20261002-sz-7', 'M-20261003-sz-8']
    expect(nextId('T', '2026-10-03', 'sz', existing)).toBe('T-20261003-sz-5')
    expect(nextId('M', '2026-10-03', 'SZ', existing)).toBe('M-20261003-sz-9')
  })
})

describe('nextChildId', () => {
  it('numbers children from the headings in the body', () => {
    expect(nextChildId('T-1', '## Children\n')).toBe('T-1.1')
    expect(nextChildId('T-1', '## Children\n### T-1.1 — a\n### T-1.3 — b\n')).toBe('T-1.4')
  })
})

describe('INITIALS', () => {
  it('accepts short lowercase initials only', () => {
    expect(INITIALS.test('sz1')).toBe(true)
    expect(INITIALS.test('S Z')).toBe(false)
    expect(INITIALS.test('')).toBe(false)
  })
})
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run test/ids.test.ts`
Expected: FAIL, cannot resolve `../src/core/ids`.

- [ ] **Step 3: Implement**

`app/src/core/ids.ts`:

```ts
export const INITIALS = /^[a-z0-9]{1,8}$/

export function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  return slug || 'untitled'
}

export function nextId(prefix: 'T' | 'M', date: string, initials: string, existing: string[]): string {
  const stem = `${prefix}-${date.replaceAll('-', '')}-${initials.toLowerCase()}-`
  let max = 0
  for (const id of existing) {
    if (!id.startsWith(stem)) continue
    const n = Number.parseInt(id.slice(stem.length), 10)
    if (n > max) max = n
  }
  return `${stem}${max + 1}`
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function nextChildId(parentId: string, body: string): string {
  const re = new RegExp(`^###\\s+${escapeRe(parentId)}\\.(\\d+)\\b`, 'gm')
  let max = 0
  for (const m of body.matchAll(re)) max = Math.max(max, Number(m[1]))
  return `${parentId}.${max + 1}`
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/ids.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/src/core/ids.ts app/test/ids.test.ts
git commit -m "Generate task, mistake and child IDs"
```

---

### Task 4: Writing tasks, mistakes and memory

**Files:**
- Create: `app/src/core/write.ts`, `app/test/write.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `class StaleError extends Error`; `class NotFoundError extends Error`
  - `INDEX_HEADER: string`; `TASK_STATUSES: string[]`; `MISTAKE_STATUSES: string[]`
  - `hashOf(raw: string): string`; `oneLine(s: string): string`; `writeAtomic(abs: string, content: string): void`
  - `renderDoc(data: Record<string, unknown>, body: string): string`; `setFrontMatter(raw: string, changes: Record<string, unknown>): string`; `setBody(raw: string, body: string): string`
  - `upsertIndexLine(root: string, folder: Folder, line: IndexLine): void`
  - `createTask(root: string, t: { title: string; tags: string[]; goal: string; initials: string; today: string }): string` (returns the new ID)
  - `updateTask(root: string, id: string, e: { title: string; status: string; tags: string[]; body: string; expectedHash?: string; today: string }): void`
  - `addChild(root: string, id: string, title: string, today: string): string` (returns the child ID)
  - `claimTask(root: string, id: string, who: string, now: Date, today: string): void`; `releaseTask(root: string, id: string, today: string): void`
  - `createMistake(root: string, m: { taskId: string; summary: string; tags: string[]; body: string; initials: string; today: string }): string`
  - `updateMistake(root: string, id: string, e: { status: string; tags: string[]; supersededBy: string; promotedTo: string; body: string; expectedHash?: string; today: string }): void`
  - `saveMemory(root: string, taskId: string, m: { agent: string; commit: string; body: string; expectedHash?: string; today: string }): void`
  - `MISTAKE_BODY: string`, `MEMORY_BODY: string` (section templates for new files)

- [ ] **Step 1: Write the failing test**

`app/test/write.test.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDoc, str, list } from '../src/core/parse'
import { loadRegister } from '../src/core/register'
import {
  NotFoundError, StaleError, addChild, claimTask, createMistake, createTask, hashOf, releaseTask,
  saveMemory, setFrontMatter, updateMistake, updateTask, upsertIndexLine,
} from '../src/core/write'
import { HEADER, MISTAKE_ID, TASK_ID, fixture, makeProject } from './helpers'

const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const TASK_FILE = `tasks/${TASK_ID}-e2e-flaky-login.md`

describe('setFrontMatter', () => {
  it('changes only the named fields and keeps lists inline', () => {
    const out = setFrontMatter('---\nid: T-1\nstatus: open\ntags: [a]\nclaimed_by: x\n---\nbody\n', {
      status: 'done', tags: ['a', 'b'], claimed_by: null,
    })
    expect(out).toBe('---\nid: T-1\nstatus: done\ntags: [a, b]\nclaimed_by:\n---\nbody\n')
  })
})

describe('upsertIndexLine', () => {
  it('replaces only the matching line and appends new ones', () => {
    const { root } = makeProject({ 'tasks/index': `${HEADER}- T-1 | one | open | 2026-10-01 | tasks/T-1-one.md\n- T-2 | two | open | 2026-10-01 | tasks/T-2-two.md\n` })
    upsertIndexLine(root, 'tasks', { id: 'T-1', title: 'one', status: 'done', updated: '2026-10-03', path: 'tasks/T-1-one.md' })
    upsertIndexLine(root, 'tasks', { id: 'T-3', title: 'three', status: 'open', updated: '2026-10-03', path: 'tasks/T-3-three.md' })
    expect(read(root, 'tasks/index')).toBe(
      `${HEADER}- T-1 | one | done | 2026-10-03 | tasks/T-1-one.md\n- T-2 | two | open | 2026-10-01 | tasks/T-2-two.md\n- T-3 | three | open | 2026-10-03 | tasks/T-3-three.md\n`,
    )
  })

  it('creates a missing index with the header', () => {
    const { root } = makeProject()
    fs.rmSync(path.join(root, 'tasks', 'index'))
    upsertIndexLine(root, 'tasks', { id: 'T-1', title: 'one', status: 'open', updated: '2026-10-03', path: 'tasks/T-1-one.md' })
    expect(read(root, 'tasks/index')).toMatch(/^# One line per entry[\s\S]*\n- T-1 \| one \| open/)
  })
})

describe('tasks', () => {
  it('creates a task file and its index line', () => {
    const { root } = makeProject(fixture())
    const id = createTask(root, { title: 'Rate-limit refunds', tags: ['api'], goal: 'Refunds are limited.', initials: 'sz', today: '2026-10-03' })
    expect(id).toBe('T-20261003-sz-1')
    const task = loadRegister(root).tasks.find((t) => t.id === id)!
    expect(task.path).toBe('tasks/T-20261003-sz-1-rate-limit-refunds.md')
    expect(task.error).toBeUndefined()
    expect(str(task.data.status)).toBe('open')
    expect(str(task.data.memory)).toBe('memory/T-20261003-sz-1.md')
    expect(task.body).toBe('## Goal\nRefunds are limited.\n\n## Children\n')
    expect(read(root, 'tasks/index')).toContain('- T-20261003-sz-1 | Rate-limit refunds | open | 2026-10-03 | tasks/T-20261003-sz-1-rate-limit-refunds.md')
  })

  it('numbers past IDs that exist only in the index', () => {
    const { root } = makeProject({ 'tasks/index': `${HEADER}- T-20261003-sz-3 | gone | done | 2026-10-03 | tasks/gone.md\n` })
    expect(createTask(root, { title: 'x', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })).toBe('T-20261003-sz-4')
  })

  it('flattens a title with a pipe or line break', () => {
    const { root } = makeProject()
    const id = createTask(root, { title: 'a | b\nc', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })
    const reg = loadRegister(root)
    expect(str(reg.tasks[0].data.title)).toBe('a b c')
    expect(reg.indexes.tasks).toEqual([{ id, title: 'a b c', status: 'open', updated: '2026-10-03', path: reg.tasks[0].path }])
  })

  it('updates fields, body and the index line', () => {
    const { root } = makeProject(fixture())
    updateTask(root, TASK_ID, { title: 'Flaky login', status: 'blocked', tags: ['e2e'], body: '## Goal\r\nNew goal.\r\n', today: '2026-10-03' })
    const task = loadRegister(root).tasks[0]
    expect(str(task.data.title)).toBe('Flaky login')
    expect(str(task.data.updated)).toBe('2026-10-03')
    expect(list(task.data.tags)).toEqual(['e2e'])
    expect(task.body).toBe('## Goal\nNew goal.\n')
    expect(str(task.data.claimed_by)).toBe('codex')
    expect(read(root, 'tasks/index')).toBe(`${HEADER}- ${TASK_ID} | Flaky login | blocked (codex) | 2026-10-03 | ${TASK_FILE}\n`)
  })

  it('rejects a save when the file changed after it was read', () => {
    const { root } = makeProject(fixture())
    const hash = hashOf(read(root, TASK_FILE))
    fs.appendFileSync(path.join(root, TASK_FILE), '\nAn agent wrote this.\n')
    const edit = { title: 't', status: 'open', tags: [], body: 'mine', expectedHash: hash, today: '2026-10-03' }
    expect(() => updateTask(root, TASK_ID, edit)).toThrow(StaleError)
    expect(read(root, TASK_FILE)).toContain('An agent wrote this.')
  })

  it('rejects unknown statuses and unknown tasks', () => {
    const { root } = makeProject(fixture())
    const edit = { title: 't', status: 'nope', tags: [], body: '', today: '2026-10-03' }
    expect(() => updateTask(root, TASK_ID, edit)).toThrow(/unknown status/)
    expect(() => updateTask(root, 'T-missing', { ...edit, status: 'open' })).toThrow(NotFoundError)
  })

  it('adds a child under Children', () => {
    const { root } = makeProject(fixture())
    expect(addChild(root, TASK_ID, 'tune timeouts', '2026-10-03')).toBe(`${TASK_ID}.2`)
    expect(loadRegister(root).tasks[0].body).toMatch(new RegExp(`### ${TASK_ID}\\.1 — retry wrapper\\n### ${TASK_ID}\\.2 — tune timeouts\\n$`))
  })

  it('claims and releases', () => {
    const { root } = makeProject(fixture())
    releaseTask(root, TASK_ID, '2026-10-03')
    let task = loadRegister(root).tasks[0]
    expect(str(task.data.claimed_by)).toBe('')
    expect(str(task.data.claimed_at)).toBe('')
    expect(read(root, 'tasks/index')).toContain('| in progress | 2026-10-03 |')
    claimTask(root, TASK_ID, 'salman', new Date('2026-10-03T10:00:00Z'), '2026-10-03')
    task = loadRegister(root).tasks[0]
    expect(str(task.data.claimed_by)).toBe('salman')
    expect(str(task.data.claimed_at)).toBe('2026-10-03T10:00:00Z')
    expect(read(root, 'tasks/index')).toContain('| in progress (salman) |')
  })
})

describe('mistakes', () => {
  it('creates a mistake, indexes it and links it from its task', () => {
    const { root } = makeProject(fixture())
    const id = createMistake(root, { taskId: TASK_ID, summary: 'Stale cache', tags: ['e2e'], body: '## What happened\nCache.\n', initials: 'sz', today: '2026-10-03' })
    expect(id).toBe('M-20261003-sz-1')
    const reg = loadRegister(root)
    const m = reg.mistakes.find((x) => x.id === id)!
    expect(m.path).toBe('mistakes/M-20261003-sz-1-stale-cache.md')
    expect(str(m.data.status)).toBe('active')
    expect(str(m.data.task)).toBe(TASK_ID)
    expect(list(reg.tasks[0].data.mistakes)).toEqual([MISTAKE_ID, id])
    expect(read(root, 'mistakes/index')).toContain(`- ${id} | Stale cache | active | 2026-10-03 | mistakes/M-20261003-sz-1-stale-cache.md`)
  })

  it('refuses a mistake for a task that does not exist', () => {
    const { root } = makeProject(fixture())
    const m = { taskId: 'T-missing', summary: 's', tags: [], body: '', initials: 'sz', today: '2026-10-03' }
    expect(() => createMistake(root, m)).toThrow(NotFoundError)
  })

  it('updates status and keeps the index title', () => {
    const { root } = makeProject(fixture())
    updateMistake(root, MISTAKE_ID, { status: 'promoted', tags: ['auth'], supersededBy: '', promotedTo: 'AGENTS.md', body: 'b\n', today: '2026-10-03' })
    const m = loadRegister(root).mistakes[0]
    expect(str(m.data.status)).toBe('promoted')
    expect(str(m.data.promoted_to)).toBe('AGENTS.md')
    expect(read(root, 'mistakes/index')).toContain(`- ${MISTAKE_ID} | token expiry | promoted | 2026-10-03 |`)
  })
})

describe('memory', () => {
  it('creates a memory file for a task that has none', () => {
    const { root } = makeProject(fixture())
    const id = createTask(root, { title: 'New', tags: [], goal: '', initials: 'sz', today: '2026-10-03' })
    saveMemory(root, id, { agent: 'salman', commit: 'abc1234', body: '## Done\nStarted.\n', today: '2026-10-03' })
    const mem = loadRegister(root).memory.find((m) => m.id === id)!
    expect(mem.path).toBe(`memory/${id}.md`)
    expect(parseDoc(mem.raw).data).toEqual({ task: id, agent: 'salman', updated: '2026-10-03', commit: 'abc1234' })
    expect(read(root, 'memory/index')).toContain(`- ${id} | New | salman | 2026-10-03 | memory/${id}.md`)
  })

  it('updates an existing memory file and checks for stale edits', () => {
    const { root } = makeProject(fixture())
    const rel = `memory/${TASK_ID}.md`
    const hash = hashOf(read(root, rel))
    saveMemory(root, TASK_ID, { agent: 'salman', commit: '', body: '## Done\nMore.\n', expectedHash: hash, today: '2026-10-03' })
    expect(loadRegister(root).memory[0].body).toBe('## Done\nMore.\n')
    expect(() => saveMemory(root, TASK_ID, { agent: 'x', commit: '', body: 'y', expectedHash: hash, today: '2026-10-03' })).toThrow(StaleError)
  })

  it('refuses memory for a task that does not exist', () => {
    const { root } = makeProject(fixture())
    expect(() => saveMemory(root, '../tasks/x', { agent: 'a', commit: '', body: '', today: '2026-10-03' })).toThrow(NotFoundError)
  })
})
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run test/write.test.ts`
Expected: FAIL, cannot resolve `../src/core/write`.

- [ ] **Step 3: Implement**

`app/src/core/write.ts`:

```ts
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Document, isSeq, parseDocument, visit } from 'yaml'
import { nextChildId, nextId, slugify } from './ids'
import { FRONT_MATTER, type IndexLine, formatIndexLine, list, parseDoc, str } from './parse'
import { resolveInside } from './paths'
import { type Entry, type Folder, loadRegister, titleOf } from './register'

export class StaleError extends Error {}
export class NotFoundError extends Error {}

export const INDEX_HEADER =
  "# One line per entry, never details. Edit only your own task's lines.\n# id | title | status | last updated | path\n"
export const TASK_STATUSES = ['open', 'in progress', 'blocked', 'done', 'dropped']
export const MISTAKE_STATUSES = ['active', 'superseded', 'promoted']
export const MISTAKE_BODY =
  '## What happened\n\n## How it was caught\n\n## Root cause\n\n## Fix\n\n## Rule for next time\n'
export const MEMORY_BODY = '## Done\n\n## Decisions\n\n## Files touched\n\n## Next step\n'

const YAML_OUT = { nullStr: '', lineWidth: 0, flowCollectionPadding: false }

export const hashOf = (raw: string): string => crypto.createHash('sha256').update(raw).digest('hex')

// Titles land in a one-line, pipe-separated index entry, so they cannot contain either.
export const oneLine = (s: string): string => s.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim()

const unix = (s: string): string => s.replace(/\r\n/g, '\n')

export function writeAtomic(abs: string, content: string): void {
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const tmp = `${abs}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, content)
  fs.renameSync(tmp, abs)
}

export function renderDoc(data: Record<string, unknown>, body: string): string {
  const doc = new Document(data)
  visit(doc, {
    Seq(_key, node) {
      node.flow = true
    },
  })
  return `---\n${doc.toString(YAML_OUT)}---\n${body}`
}

export function setFrontMatter(raw: string, changes: Record<string, unknown>): string {
  const m = FRONT_MATTER.exec(raw)
  if (!m) throw new Error('file has no front matter')
  const doc = parseDocument(m[1])
  if (doc.errors.length) throw new Error('front matter cannot be parsed')
  for (const [key, value] of Object.entries(changes)) {
    const node = doc.createNode(value ?? null)
    if (isSeq(node)) node.flow = true
    doc.set(key, node)
  }
  return `---\n${doc.toString(YAML_OUT)}---\n${m[2]}`
}

export function setBody(raw: string, body: string): string {
  const m = FRONT_MATTER.exec(raw)
  if (!m) throw new Error('file has no front matter')
  return `---\n${m[1]}\n---\n${unix(body)}`
}

export function upsertIndexLine(root: string, folder: Folder, line: IndexLine): void {
  const abs = resolveInside(root, `${folder}/index`)
  const raw = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : INDEX_HEADER
  const lines = raw.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  const text = formatIndexLine(line)
  const at = lines.findIndex((l) => l.startsWith(`- ${line.id} |`))
  if (at >= 0) lines[at] = text
  else lines.push(text)
  writeAtomic(abs, `${lines.join('\n')}\n`)
}

function mustFind(entries: Entry[], id: string, what: string): Entry {
  const e = entries.find((x) => x.id === id)
  if (!e) throw new NotFoundError(`${what} ${id} not found`)
  return e
}

function checkFresh(e: Entry, expectedHash?: string): void {
  if (expectedHash && hashOf(e.raw) !== expectedHash) {
    throw new StaleError(`${e.path} changed on disk after you opened it`)
  }
}

function writeTask(root: string, e: Entry, raw: string): void {
  writeAtomic(resolveInside(root, e.path), raw)
  const d = parseDoc(raw).data
  const claimedBy = str(d.claimed_by)
  upsertIndexLine(root, 'tasks', {
    id: e.id,
    title: str(d.title),
    status: claimedBy ? `${str(d.status)} (${claimedBy})` : str(d.status),
    updated: str(d.updated),
    path: e.path,
  })
}

export interface NewTask { title: string; tags: string[]; goal: string; initials: string; today: string }

export function createTask(root: string, t: NewTask): string {
  const reg = loadRegister(root)
  const existing = [...reg.tasks.map((e) => e.id), ...reg.indexes.tasks.map((l) => l.id)]
  const id = nextId('T', t.today, t.initials, existing)
  const title = oneLine(t.title) || 'Untitled'
  const rel = `tasks/${id}-${slugify(title)}.md`
  const data = {
    id, title, status: 'open', claimed_by: null, claimed_at: null, tags: t.tags, updated: t.today,
    memory: `memory/${id}.md`, artifacts: [], mistakes: [],
  }
  writeAtomic(resolveInside(root, rel), renderDoc(data, `## Goal\n${unix(t.goal).trim()}\n\n## Children\n`))
  upsertIndexLine(root, 'tasks', { id, title, status: 'open', updated: t.today, path: rel })
  return id
}

export interface TaskEdit { title: string; status: string; tags: string[]; body: string; expectedHash?: string; today: string }

export function updateTask(root: string, id: string, edit: TaskEdit): void {
  const e = mustFind(loadRegister(root).tasks, id, 'Task')
  checkFresh(e, edit.expectedHash)
  if (!TASK_STATUSES.includes(edit.status)) throw new Error(`unknown status: ${edit.status}`)
  const raw = setFrontMatter(e.raw, {
    title: oneLine(edit.title) || 'Untitled', status: edit.status, tags: edit.tags, updated: edit.today,
  })
  writeTask(root, e, setBody(raw, edit.body))
}

export function addChild(root: string, id: string, title: string, today: string): string {
  const e = mustFind(loadRegister(root).tasks, id, 'Task')
  const childId = nextChildId(id, e.body)
  const base = /^## Children\s*$/m.test(e.body) ? e.body.trimEnd() : `${e.body.trimEnd()}\n\n## Children`
  const body = `${base}\n### ${childId} — ${oneLine(title) || 'Untitled'}\n`
  writeTask(root, e, setBody(setFrontMatter(e.raw, { updated: today }), body))
  return childId
}

export function claimTask(root: string, id: string, who: string, now: Date, today: string): void {
  const e = mustFind(loadRegister(root).tasks, id, 'Task')
  const status = str(e.data.status) === 'open' ? 'in progress' : str(e.data.status)
  const claimedAt = now.toISOString().replace(/\.\d{3}Z$/, 'Z')
  writeTask(root, e, setFrontMatter(e.raw, { status, claimed_by: oneLine(who), claimed_at: claimedAt, updated: today }))
}

export function releaseTask(root: string, id: string, today: string): void {
  const e = mustFind(loadRegister(root).tasks, id, 'Task')
  writeTask(root, e, setFrontMatter(e.raw, { claimed_by: null, claimed_at: null, updated: today }))
}

export interface NewMistake { taskId: string; summary: string; tags: string[]; body: string; initials: string; today: string }

export function createMistake(root: string, m: NewMistake): string {
  const reg = loadRegister(root)
  const task = mustFind(reg.tasks, m.taskId, 'Task')
  const existing = [...reg.mistakes.map((e) => e.id), ...reg.indexes.mistakes.map((l) => l.id)]
  const id = nextId('M', m.today, m.initials, existing)
  const summary = oneLine(m.summary) || 'Untitled'
  const rel = `mistakes/${id}-${slugify(summary)}.md`
  const data = { id, task: m.taskId, tags: m.tags, date: m.today, status: 'active', superseded_by: null, promoted_to: null }
  writeAtomic(resolveInside(root, rel), renderDoc(data, unix(m.body).trim() ? unix(m.body) : MISTAKE_BODY))
  upsertIndexLine(root, 'mistakes', { id, title: summary, status: 'active', updated: m.today, path: rel })
  if (!task.error) {
    writeTask(root, task, setFrontMatter(task.raw, { mistakes: [...list(task.data.mistakes), id], updated: m.today }))
  }
  return id
}

export interface MistakeEdit {
  status: string; tags: string[]; supersededBy: string; promotedTo: string; body: string; expectedHash?: string; today: string
}

export function updateMistake(root: string, id: string, edit: MistakeEdit): void {
  const e = mustFind(loadRegister(root).mistakes, id, 'Mistake')
  checkFresh(e, edit.expectedHash)
  if (!MISTAKE_STATUSES.includes(edit.status)) throw new Error(`unknown status: ${edit.status}`)
  const raw = setFrontMatter(e.raw, {
    status: edit.status, tags: edit.tags,
    superseded_by: oneLine(edit.supersededBy) || null, promoted_to: oneLine(edit.promotedTo) || null,
  })
  writeAtomic(resolveInside(root, e.path), setBody(raw, edit.body))
  upsertIndexLine(root, 'mistakes', { id, title: titleOf(e), status: edit.status, updated: edit.today, path: e.path })
}

export interface MemoryEdit { agent: string; commit: string; body: string; expectedHash?: string; today: string }

export function saveMemory(root: string, taskId: string, edit: MemoryEdit): void {
  const reg = loadRegister(root)
  const task = mustFind(reg.tasks, taskId, 'Task')
  const existing = reg.memory.find((m) => m.id === taskId)
  const rel = existing?.path ?? `memory/${taskId}.md`
  const fields = { agent: oneLine(edit.agent) || null, updated: edit.today, commit: oneLine(edit.commit) || null }
  let raw: string
  if (existing) {
    checkFresh(existing, edit.expectedHash)
    raw = setBody(setFrontMatter(existing.raw, fields), edit.body)
  } else {
    raw = renderDoc({ task: taskId, ...fields }, unix(edit.body).trim() ? unix(edit.body) : MEMORY_BODY)
  }
  writeAtomic(resolveInside(root, rel), raw)
  upsertIndexLine(root, 'memory', {
    id: taskId, title: titleOf(task), status: fields.agent ?? '', updated: edit.today, path: rel,
  })
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/write.test.ts && npm run typecheck`
Expected: PASS, no type errors. If the `setFrontMatter` exact-string test fails on spacing, adjust `YAML_OUT` only; do not loosen the test.

- [ ] **Step 5: Commit**

```bash
git add app/src/core/write.ts app/test/write.test.ts
git commit -m "Write tasks, mistakes and memory with index updates and stale-edit checks"
```

---

### Task 5: Health warnings

**Files:**
- Create: `app/src/core/health.ts`, `app/src/core/git.ts`, `app/test/health.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces:
  - `CLAIM_TTL_MS: number` (4 hours); `STALE_COMMITS: number` (20)
  - `type ClaimState = 'none' | 'live' | 'expired'`; `claimState(task: Entry, memory: Entry | undefined, now: Date): ClaimState`
  - `type WarningKind = 'expired-claim' | 'missing-file' | 'not-indexed' | 'index-out-of-date' | 'broken-link' | 'stale-memory' | 'malformed'`
  - `interface Warning { kind: WarningKind; where: string; detail: string }`
  - `checkHealth(reg: Register, opts: { now: Date; commitsBehind?: (commit: string) => number | null }): Warning[]`
  - `makeCommitsBehind(projectPath: string): ((commit: string) => number | null) | undefined` (undefined when the folder is not a Git repository; the function returns `null` for an unknown or invalid commit)

- [ ] **Step 1: Write the failing test**

`app/test/health.test.ts`:

```ts
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeCommitsBehind } from '../src/core/git'
import { checkHealth, claimState } from '../src/core/health'
import { loadRegister } from '../src/core/register'
import { HEADER, MISTAKE_ID, TASK_ID, fixture, makeProject, tempDir } from './helpers'

const TASK_FILE = `tasks/${TASK_ID}-e2e-flaky-login.md`
const kinds = (root: string, opts: Partial<Parameters<typeof checkHealth>[1]> = {}) =>
  checkHealth(loadRegister(root), { now: new Date(), ...opts }).map((w) => `${w.kind}:${w.where}`)

function age(root: string, rel: string, hours: number): void {
  const t = new Date(Date.now() - hours * 3600_000)
  fs.utimesSync(path.join(root, rel), t, t)
}

describe('checkHealth', () => {
  it('reports nothing for a healthy register', () => {
    const { root } = makeProject(fixture())
    expect(kinds(root)).toEqual([])
  })

  it('flags a claim with no activity for over 4 hours', () => {
    const { root } = makeProject(fixture())
    age(root, TASK_FILE, 6)
    expect(kinds(root)).toEqual([])
    age(root, `memory/${TASK_ID}.md`, 5)
    const reg = loadRegister(root)
    expect(claimState(reg.tasks[0], reg.memory[0], new Date())).toBe('expired')
    const [w] = checkHealth(reg, { now: new Date() })
    expect(w.kind).toBe('expired-claim')
    expect(w.detail).toBe('Claimed by codex, no update for 5 hours')
  })

  it('flags index problems', () => {
    const files = fixture()
    files['tasks/index'] = `${HEADER}- ${TASK_ID} | Old title | done | 2026-10-01 | ${TASK_FILE}\n- T-gone | gone | done | 2026-09-01 | tasks/T-gone.md\n`
    files['memory/index'] = HEADER
    const { root } = makeProject(files)
    expect(kinds(root).sort()).toEqual([
      `index-out-of-date:${TASK_ID}`,
      'missing-file:tasks/index',
      `not-indexed:memory/${TASK_ID}.md`,
    ])
  })

  it('flags broken links', () => {
    const files = fixture()
    delete files[`artifacts/${TASK_ID}/retry-report.md`]
    files['artifacts/index'] = HEADER
    files[`mistakes/${MISTAKE_ID}-token-expiry.md`] = files[`mistakes/${MISTAKE_ID}-token-expiry.md`]
      .replace(`task: ${TASK_ID}`, 'task: T-nope')
      .replace('superseded_by:', 'superseded_by: M-nope')
    const { root } = makeProject(files)
    const w = checkHealth(loadRegister(root), { now: new Date() })
    expect(w.map((x) => `${x.kind}:${x.where}:${x.detail}`).sort()).toEqual([
      `broken-link:${MISTAKE_ID}:superseded_by M-nope does not exist`,
      `broken-link:${MISTAKE_ID}:task T-nope does not exist`,
      `broken-link:${TASK_ID}:artifact artifacts/${TASK_ID}/retry-report.md does not exist`,
    ])
  })

  it('does not ask an open task for its memory file, but asks once it has started', () => {
    const open = `---\nid: T-1\ntitle: one\nstatus: open\nmemory: memory/T-1.md\n---\n`
    const { root } = makeProject({ 'tasks/T-1-one.md': open, 'tasks/index': `${HEADER}- T-1 | one | open | 2026-10-01 | tasks/T-1-one.md\n` })
    expect(kinds(root)).toEqual([])
    fs.writeFileSync(path.join(root, 'tasks/T-1-one.md'), open.replace('status: open', 'status: done'))
    fs.writeFileSync(path.join(root, 'tasks/index'), `${HEADER}- T-1 | one | done | 2026-10-01 | tasks/T-1-one.md\n`)
    expect(kinds(root)).toEqual(['broken-link:T-1'])
  })

  it('flags malformed files', () => {
    const { root } = makeProject({ 'tasks/T-bad.md': 'nothing', 'tasks/index': `${HEADER}- T-bad | bad | open | 2026-10-01 | tasks/T-bad.md\n` })
    expect(kinds(root)).toEqual(['malformed:tasks/T-bad.md'])
  })

  it('flags stale and unknown memory commits', () => {
    const files = fixture()
    const mem = `memory/${TASK_ID}.md`
    files[mem] = files[mem].replace('commit:', 'commit: abc1234')
    const { root } = makeProject(files)
    expect(kinds(root, { commitsBehind: () => 20 })).toEqual([])
    expect(kinds(root, { commitsBehind: () => 21 })).toEqual([`stale-memory:${TASK_ID}`])
    expect(kinds(root, { commitsBehind: () => null })).toEqual([`stale-memory:${TASK_ID}`])
    expect(kinds(root)).toEqual([])
  })
})

describe('makeCommitsBehind', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim()

  it('is undefined outside a Git repository', () => {
    expect(makeCommitsBehind(tempDir())).toBeUndefined()
  })

  it('counts commits and never passes a non-hash to git', () => {
    const dir = tempDir()
    git(dir, 'init', '-q')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'one')
    const first = git(dir, 'rev-parse', '--short', 'HEAD')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'two')
    const behind = makeCommitsBehind(dir)!
    expect(behind(first)).toBe(1)
    expect(behind('deadbeef')).toBeNull()
    expect(behind(`--output=${path.join(dir, 'pwned')}`)).toBeNull()
    expect(fs.existsSync(path.join(dir, 'pwned'))).toBe(false)
  })
})
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run test/health.test.ts`
Expected: FAIL, cannot resolve `../src/core/git`.

- [ ] **Step 3: Implement**

`app/src/core/git.ts`:

```ts
import { execFileSync } from 'node:child_process'

const HASH = /^[0-9a-f]{4,40}$/i

export function makeCommitsBehind(projectPath: string): ((commit: string) => number | null) | undefined {
  try {
    execFileSync('git', ['-C', projectPath, 'rev-parse', '--git-dir'], { stdio: 'ignore' })
  } catch {
    return undefined
  }
  return (commit) => {
    if (!HASH.test(commit)) return null
    try {
      const out = execFileSync('git', ['-C', projectPath, 'rev-list', '--count', `${commit}..HEAD`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      return Number(out.trim())
    } catch {
      return null
    }
  }
}
```

`app/src/core/health.ts`:

```ts
import fs from 'node:fs'
import { list, str } from './parse'
import { resolveInside } from './paths'
import { type Entry, FOLDERS, type Register, titleOf } from './register'

export const CLAIM_TTL_MS = 4 * 60 * 60 * 1000
export const STALE_COMMITS = 20

export type ClaimState = 'none' | 'live' | 'expired'

export function lastActivity(task: Entry, memory: Entry | undefined): number {
  const claimedAt = Date.parse(str(task.data.claimed_at))
  return Math.max(Number.isNaN(claimedAt) ? 0 : claimedAt, task.mtimeMs, memory?.mtimeMs ?? 0)
}

export function claimState(task: Entry, memory: Entry | undefined, now: Date): ClaimState {
  if (!str(task.data.claimed_by)) return 'none'
  return now.getTime() - lastActivity(task, memory) > CLAIM_TTL_MS ? 'expired' : 'live'
}

export type WarningKind =
  | 'expired-claim' | 'missing-file' | 'not-indexed' | 'index-out-of-date' | 'broken-link' | 'stale-memory' | 'malformed'

export interface Warning { kind: WarningKind; where: string; detail: string }

export interface HealthOpts { now: Date; commitsBehind?: (commit: string) => number | null }

function exists(root: string, rel: string): boolean {
  try {
    return fs.existsSync(resolveInside(root, rel))
  } catch {
    return false
  }
}

export function checkHealth(reg: Register, opts: HealthOpts): Warning[] {
  const out: Warning[] = []
  const add = (kind: WarningKind, where: string, detail: string) => out.push({ kind, where, detail })
  const memoryOf = new Map(reg.memory.map((m) => [m.id, m]))
  const taskIds = new Set(reg.tasks.map((t) => t.id))
  const mistakeIds = new Set(reg.mistakes.map((m) => m.id))

  for (const e of [...reg.tasks, ...reg.memory, ...reg.mistakes]) {
    if (e.error) add('malformed', e.path, e.error)
  }

  for (const t of reg.tasks) {
    if (t.error) continue
    const memory = memoryOf.get(t.id)
    if (claimState(t, memory, opts.now) === 'expired') {
      const hours = Math.floor((opts.now.getTime() - lastActivity(t, memory)) / 3_600_000)
      add('expired-claim', t.id, `Claimed by ${str(t.data.claimed_by)}, no update for ${hours} hours`)
    }
    const mem = str(t.data.memory)
    // A new task names its memory file before any agent has written it.
    if (mem && str(t.data.status) !== 'open' && !exists(reg.root, mem)) {
      add('broken-link', t.id, `memory ${mem} does not exist`)
    }
    for (const a of list(t.data.artifacts)) {
      if (!exists(reg.root, a)) add('broken-link', t.id, `artifact ${a} does not exist`)
    }
    for (const m of list(t.data.mistakes)) {
      if (!mistakeIds.has(m)) add('broken-link', t.id, `mistake ${m} does not exist`)
    }
  }

  for (const m of reg.mistakes) {
    if (m.error) continue
    if (!taskIds.has(str(m.data.task))) add('broken-link', m.id, `task ${str(m.data.task)} does not exist`)
    const sup = str(m.data.superseded_by)
    if (sup && !mistakeIds.has(sup)) add('broken-link', m.id, `superseded_by ${sup} does not exist`)
  }

  for (const m of reg.memory) {
    if (m.error) continue
    if (!taskIds.has(m.id)) add('broken-link', m.id, `task ${m.id} does not exist`)
    const commit = str(m.data.commit)
    if (commit && opts.commitsBehind) {
      const behind = opts.commitsBehind(commit)
      if (behind === null) add('stale-memory', m.id, `Written at commit ${commit}, which is not in the repository`)
      else if (behind > STALE_COMMITS) add('stale-memory', m.id, `Written at commit ${commit}, now ${behind} commits behind HEAD`)
    }
  }

  const filesIn = { tasks: reg.tasks, memory: reg.memory, mistakes: reg.mistakes, artifacts: reg.artifacts }
  for (const folder of FOLDERS) {
    const lines = reg.indexes[folder]
    for (const l of lines) {
      if (!exists(reg.root, l.path)) add('missing-file', `${folder}/index`, `Line for ${l.id} points at ${l.path}, which does not exist`)
    }
    for (const f of filesIn[folder]) {
      const indexed = lines.some((l) => l.path === f.path || f.path.startsWith(`${l.path.replace(/\/$/, '')}/`))
      if (!indexed) add('not-indexed', f.path, `No line in ${folder}/index`)
    }
  }

  for (const t of reg.tasks) {
    const line = reg.indexes.tasks.find((l) => l.path === t.path)
    if (!line || t.error) continue
    if (line.title !== titleOf(t) || !line.status.startsWith(str(t.data.status))) {
      add('index-out-of-date', t.id, `Index says "${line.title}" / ${line.status}; the file says "${titleOf(t)}" / ${str(t.data.status)}`)
    }
  }
  for (const m of reg.mistakes) {
    const line = reg.indexes.mistakes.find((l) => l.path === m.path)
    if (!line || m.error) continue
    const status = str(m.data.status)
    if (status && line.status !== status) add('index-out-of-date', m.id, `Index says ${line.status}; the file says ${status}`)
  }

  return out
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/health.test.ts && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add app/src/core/health.ts app/src/core/git.ts app/test/health.test.ts
git commit -m "Add register health warnings"
```

---

### Task 6: Search

**Files:**
- Create: `app/src/core/search.ts`, `app/test/search.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces: `interface Hit { path: string; line: number; snippet: string }`; `search(reg: Register, query: string, limit?: number): Hit[]` (case-insensitive, default limit 200, empty query returns `[]`)

- [ ] **Step 1: Write the failing test**

`app/test/search.test.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadRegister } from '../src/core/register'
import { search } from '../src/core/search'
import { MISTAKE_ID, TASK_ID, fixture, makeProject } from './helpers'

describe('search', () => {
  it('finds text across tasks, memory, mistakes and text artifacts', () => {
    const { root } = makeProject(fixture())
    const hits = search(loadRegister(root), 'TOKEN')
    expect(hits.map((h) => h.path)).toEqual([
      `mistakes/${MISTAKE_ID}-token-expiry.md`,
      `mistakes/${MISTAKE_ID}-token-expiry.md`,
    ])
    expect(hits[0]).toEqual({ path: `mistakes/${MISTAKE_ID}-token-expiry.md`, line: 11, snippet: 'The token expired mid-test.' })
    expect(search(loadRegister(root), '48 of 50')[0].path).toBe(`artifacts/${TASK_ID}/retry-report.md`)
  })

  it('returns nothing for an empty query and respects the limit', () => {
    const { root } = makeProject(fixture())
    expect(search(loadRegister(root), '  ')).toEqual([])
    expect(search(loadRegister(root), 'e', 3)).toHaveLength(3)
  })

  it('skips binary and oversized artifacts', () => {
    const { root } = makeProject(fixture())
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'shot.png'), 'needle')
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'big.log'), 'needle\n'.padEnd(1_100_000, 'x'))
    expect(search(loadRegister(root), 'needle')).toEqual([])
  })
})
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run test/search.test.ts`
Expected: FAIL, cannot resolve `../src/core/search`.

- [ ] **Step 3: Implement**

`app/src/core/search.ts`:

```ts
import fs from 'node:fs'
import { resolveInside } from './paths'
import type { Register } from './register'

export interface Hit { path: string; line: number; snippet: string }

export const TEXT_FILE = /\.(md|txt|json|ya?ml|csv|log|html?|xml|js|ts|py|sh)$/i
const MAX_BYTES = 1_000_000

export function search(reg: Register, query: string, limit = 200): Hit[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const hits: Hit[] = []
  const scan = (path: string, text: string): boolean => {
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].toLowerCase().includes(q)) continue
      hits.push({ path, line: i + 1, snippet: lines[i].trim().slice(0, 200) })
      if (hits.length >= limit) return true
    }
    return false
  }
  for (const e of [...reg.tasks, ...reg.memory, ...reg.mistakes]) {
    if (scan(e.path, e.raw)) return hits
  }
  for (const a of reg.artifacts) {
    if (!TEXT_FILE.test(a.path) || a.size > MAX_BYTES) continue
    if (scan(a.path, fs.readFileSync(resolveInside(reg.root, a.path), 'utf8'))) return hits
  }
  return hits
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/search.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/src/core/search.ts app/test/search.test.ts
git commit -m "Add plain-text search over a register"
```

---

### Task 7: Project list

**Files:**
- Create: `app/src/projects.ts`, `app/test/projects.test.ts`

**Interfaces:**
- Consumes: `slugify`, `INITIALS` (Task 3); `INDEX_HEADER`, `writeAtomic` (Task 4); `registerRoot` (Task 2).
- Produces:
  - `interface Project { id: string; name: string; path: string }`; `interface Config { initials: string; name: string; projects: Project[] }`
  - `configFile(): string`; `loadConfig(): Config` (throws an `Error` naming the file when it is not valid JSON); `saveConfig(c: Config): void`
  - `expandPath(p: string): string` (expands a leading `~`, returns an absolute path)
  - `hasRegister(projectPath: string): boolean`; `initRegister(projectPath: string): void`
  - `addProject(name: string, projectPath: string): Project` (throws `Error` with a user-facing message)
  - `removeProject(id: string): void`; `setIdentity(initials: string, name: string): void` (throws on invalid initials)

- [ ] **Step 1: Write the failing test**

`app/test/projects.test.ts`:

```ts
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  addProject, configFile, expandPath, hasRegister, initRegister, loadConfig, removeProject, setIdentity,
} from '../src/projects'
import { makeProject, tempDir } from './helpers'

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
})

describe('config', () => {
  it('starts empty and lives under AGENT_REGISTER_HOME', () => {
    expect(loadConfig()).toEqual({ initials: '', name: '', projects: [] })
    expect(configFile()).toBe(path.join(process.env.AGENT_REGISTER_HOME!, 'projects.json'))
  })

  it('names the file when it is corrupted', () => {
    fs.writeFileSync(configFile(), '{ not json')
    expect(() => loadConfig()).toThrow(configFile())
  })

  it('stores identity and rejects bad initials', () => {
    setIdentity('SZ', ' Salman ')
    expect(loadConfig()).toMatchObject({ initials: 'sz', name: 'Salman' })
    expect(() => setIdentity('s z', 'x')).toThrow(/Initials/)
  })
})

describe('projects', () => {
  it('adds, lists and removes a project without touching its files', () => {
    const { project, root } = makeProject()
    const added = addProject('Checkout API', project)
    expect(added).toEqual({ id: 'checkout-api', name: 'Checkout API', path: project })
    expect(loadConfig().projects).toEqual([added])
    removeProject('checkout-api')
    expect(loadConfig().projects).toEqual([])
    expect(fs.existsSync(root)).toBe(true)
  })

  it('rejects a missing name, a missing folder and a duplicate', () => {
    const { project } = makeProject()
    expect(() => addProject('  ', project)).toThrow('Name is required')
    expect(() => addProject('x', path.join(project, 'nope'))).toThrow('is not a folder')
    addProject('x', project)
    expect(() => addProject('X', project)).toThrow('already exists')
  })

  it('creates a register with four indexed folders', () => {
    const dir = tempDir()
    expect(hasRegister(dir)).toBe(false)
    initRegister(dir)
    expect(hasRegister(dir)).toBe(true)
    for (const f of ['tasks', 'artifacts', 'memory', 'mistakes']) {
      expect(fs.readFileSync(path.join(dir, '.register', f, 'index'), 'utf8')).toContain('# id | title | status | last updated | path')
    }
  })

  it('does not overwrite an existing index', () => {
    const { project, root } = makeProject({ 'tasks/index': 'keep me\n' })
    initRegister(project)
    expect(fs.readFileSync(path.join(root, 'tasks', 'index'), 'utf8')).toBe('keep me\n')
  })

  it('expands a leading tilde', () => {
    expect(expandPath('~/work')).toBe(path.join(os.homedir(), 'work'))
    expect(path.isAbsolute(expandPath('relative'))).toBe(true)
  })
})
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run test/projects.test.ts`
Expected: FAIL, cannot resolve `../src/projects`.

- [ ] **Step 3: Implement**

`app/src/projects.ts`:

```ts
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { INITIALS, slugify } from './core/ids'
import { registerRoot } from './core/paths'
import { FOLDERS } from './core/register'
import { INDEX_HEADER, writeAtomic } from './core/write'

export interface Project { id: string; name: string; path: string }
export interface Config { initials: string; name: string; projects: Project[] }

export function configFile(): string {
  const home = process.env.AGENT_REGISTER_HOME ?? path.join(os.homedir(), '.agent-register')
  return path.join(home, 'projects.json')
}

export function loadConfig(): Config {
  const file = configFile()
  if (!fs.existsSync(file)) return { initials: '', name: '', projects: [] }
  let data: Partial<Config>
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    throw new Error(`${file} is not valid JSON. Fix or delete it, then reload.`)
  }
  return {
    initials: typeof data.initials === 'string' ? data.initials : '',
    name: typeof data.name === 'string' ? data.name : '',
    projects: Array.isArray(data.projects) ? data.projects.filter((p) => p && p.id && p.name && p.path) : [],
  }
}

export function saveConfig(c: Config): void {
  writeAtomic(configFile(), `${JSON.stringify(c, null, 2)}\n`)
}

export function expandPath(p: string): string {
  const t = p.trim()
  return path.resolve(t === '~' || t.startsWith('~/') ? path.join(os.homedir(), t.slice(1)) : t)
}

export function hasRegister(projectPath: string): boolean {
  const root = registerRoot(projectPath)
  return fs.existsSync(root) && fs.statSync(root).isDirectory()
}

export function initRegister(projectPath: string): void {
  const root = registerRoot(projectPath)
  for (const folder of FOLDERS) {
    fs.mkdirSync(path.join(root, folder), { recursive: true })
    const index = path.join(root, folder, 'index')
    if (!fs.existsSync(index)) fs.writeFileSync(index, INDEX_HEADER)
  }
}

export function addProject(name: string, projectPath: string): Project {
  const clean = name.trim()
  if (!clean) throw new Error('Name is required')
  const abs = expandPath(projectPath)
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`${abs} is not a folder`)
  const config = loadConfig()
  const id = slugify(clean)
  if (config.projects.some((p) => p.id === id)) throw new Error(`A project named ${clean} already exists`)
  const project = { id, name: clean, path: abs }
  saveConfig({ ...config, projects: [...config.projects, project] })
  return project
}

export function removeProject(id: string): void {
  const config = loadConfig()
  saveConfig({ ...config, projects: config.projects.filter((p) => p.id !== id) })
}

export function setIdentity(initials: string, name: string): void {
  const clean = initials.trim().toLowerCase()
  if (!INITIALS.test(clean)) throw new Error('Initials must be 1 to 8 letters or digits')
  saveConfig({ ...loadConfig(), initials: clean, name: name.trim() })
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/projects.test.ts && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add app/src/projects.ts app/test/projects.test.ts
git commit -m "Add the project list and register initialisation"
```

---

### Task 8: Server shell and project pages

**Files:**
- Create: `app/src/server/app.tsx`, `app/src/server/context.tsx`, `app/src/server/layout.tsx`, `app/src/server/markdown.ts`, `app/src/server/project-routes.tsx`, `app/src/main.ts`, `app/test/server-projects.test.ts`

**Interfaces:**
- Consumes: Tasks 1–7.
- Produces:
  - `createApp(deps?: Deps): Hono`
  - `interface Deps { now: () => Date }`; `localDate(d: Date): string` (`YYYY-MM-DD` in local time)
  - `page(c: Context, node: Child, status?: number): Response` (prepends the doctype)
  - `interface Opened { project: Project; root: string; reg: Register; now: Date; warnings: Warning[]; config: Config }`; `open(c: Context, deps: Deps): Opened` (throws `HTTPException(404)`)
  - `formOf(c: Context): Promise<(key: string) => string>`; `tagList(s: string): string[]`; `me(config: Config): string`
  - `Layout` (props `title: string`, `project?: Project`), `Chip` (props `tone?: 'ok' | 'warn' | 'bad' | 'live'`), `statusTone(status: string): 'ok' | 'warn' | 'bad' | 'live' | undefined`
  - `renderMarkdown(md: string): string` (sanitised HTML)
  - `projectRoutes(app: Hono, deps: Deps): void`
  - Tasks 9 and 10 add `readRoutes` and `editRoutes` and register them in `createApp`; `editRoutes` must be registered before `readRoutes` so `/tasks/new` is not captured by `/tasks/:id`.

- [ ] **Step 1: Write the failing test**

`app/test/server-projects.test.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { configFile, loadConfig, saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { renderMarkdown } from '../src/server/markdown'
import { fixture, makeProject, tempDir } from './helpers'

const post = (url: string, fields: Record<string, string>, origin = 'http://localhost') =>
  createApp().request(url, { method: 'POST', body: new URLSearchParams(fields), headers: { origin } })

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
})

describe('project pages', () => {
  it('lists projects with task and warning counts', async () => {
    const { project } = makeProject(fixture())
    saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
    const res = await createApp().request('/')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toMatch(/^<!doctype html>/)
    expect(html).toContain('href="/p/demo"')
    expect(html).toContain('1 task')
    expect(html).toContain('no warnings')
  })

  it('shows a project whose folder is gone, and can remove it', async () => {
    saveConfig({ initials: '', name: '', projects: [{ id: 'gone', name: 'Gone', path: path.join(tempDir(), 'nope') }] })
    const html = await (await createApp().request('/')).text()
    expect(html).toContain('.register/ not found')
    const res = await post('/projects/gone/remove', {})
    expect(res.status).toBe(302)
    expect(loadConfig().projects).toEqual([])
  })

  it('adds a project that already has a register', async () => {
    const { project } = makeProject()
    const res = await post('/projects', { name: 'Demo', path: project })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/p/demo')
  })

  it('asks before creating a register, then creates it', async () => {
    const dir = tempDir()
    const ask = await post('/projects', { name: 'Fresh', path: dir })
    expect(ask.status).toBe(200)
    expect(await ask.text()).toContain('Create .register/')
    expect(loadConfig().projects).toEqual([])
    const res = await post('/projects', { name: 'Fresh', path: dir, init: '1' })
    expect(res.status).toBe(302)
    expect(fs.existsSync(path.join(dir, '.register', 'tasks', 'index'))).toBe(true)
  })

  it('shows the error for a bad path', async () => {
    const res = await post('/projects', { name: 'X', path: '/definitely/not/here' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('is not a folder')
  })

  it('saves identity', async () => {
    expect((await post('/settings', { initials: 'SZ', name: 'Salman' })).status).toBe(302)
    expect(loadConfig().initials).toBe('sz')
  })

  it('explains a corrupted project list instead of crashing', async () => {
    fs.writeFileSync(configFile(), '{ nope')
    const res = await createApp().request('/')
    expect(res.status).toBe(500)
    expect(await res.text()).toContain('is not valid JSON')
  })
})

describe('request safety', () => {
  it('rejects cross-origin and origin-less posts', async () => {
    expect((await post('/settings', { initials: 'sz', name: '' }, 'http://evil.example')).status).toBe(403)
    const bare = await createApp().request('/settings', { method: 'POST', body: new URLSearchParams({ initials: 'sz' }) })
    expect(bare.status).toBe(403)
  })

  it('rejects requests for a non-local host name', async () => {
    expect((await createApp().request('http://evil.example/')).status).toBe(403)
  })

  it('sends a content security policy and a 404 page', async () => {
    const res = await createApp().request('/nope')
    expect(res.status).toBe(404)
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(await res.text()).toContain('Page not found')
  })
})

describe('renderMarkdown', () => {
  it('renders markdown and strips scripts and handlers', () => {
    const html = renderMarkdown('## Goal\n\n<script>alert(1)</script><img src=x onerror=alert(1)>[x](javascript:alert(1))')
    expect(html).toContain('<h2>Goal</h2>')
    expect(html).not.toMatch(/script|onerror|javascript:/)
  })
})
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run test/server-projects.test.ts`
Expected: FAIL, cannot resolve `../src/server/app`.

- [ ] **Step 3: Implement markdown, layout and context**

`app/src/server/markdown.ts`:

```ts
import { marked } from 'marked'
import sanitizeHtml from 'sanitize-html'

const ALLOWED = {
  allowedTags: [...sanitizeHtml.defaults.allowedTags, 'h1', 'h2'],
  allowedAttributes: { a: ['href'], code: ['class'] },
  allowedSchemes: ['http', 'https', 'mailto'],
}

export function renderMarkdown(md: string): string {
  return sanitizeHtml(marked.parse(md, { async: false }) as string, ALLOWED)
}
```

`app/src/server/layout.tsx`:

```tsx
import type { PropsWithChildren } from 'hono/jsx'
import type { Project } from '../projects'

const CSS = `
:root{--bg:#f3f5f8;--surface:#fff;--sunk:#e9edf2;--line:#d3dae3;--fg:#16202c;--muted:#5a6878;--accent:#1f5fbf;--accent-soft:#e2ecfb;--ok:#17764a;--ok-soft:#dff3e8;--warn:#96600a;--warn-soft:#fbeed3;--bad:#b3261e;--bad-soft:#fbe3e1;--idle-soft:#e6eaef}
@media (prefers-color-scheme:dark){:root{--bg:#10151c;--surface:#18202a;--sunk:#0c1016;--line:#2b3745;--fg:#e6ebf1;--muted:#96a3b3;--accent:#7fb0f5;--accent-soft:#1c2f4a;--ok:#6fd3a0;--ok-soft:#153526;--warn:#f0bd62;--warn-soft:#3a2c10;--bad:#f59089;--bad-soft:#43201d;--idle-soft:#232d3a;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
code,pre,.mono{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:.88em}
.top{display:flex;gap:20px;align-items:center;flex-wrap:wrap;padding:10px 20px;background:var(--surface);border-bottom:1px solid var(--line)}
.brand{font-weight:700;color:var(--fg)}
.top nav{display:flex;gap:14px;flex-wrap:wrap}
.top form{margin-left:auto}
main{max-width:1040px;margin:0 auto;padding:24px 20px 64px;display:flex;flex-direction:column;gap:18px}
h1{font-size:1.5rem;margin:0}h2{font-size:1.1rem;margin:0}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.stack{display:flex;flex-direction:column;gap:10px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:14px;display:flex;flex-direction:column;gap:8px;min-width:0}
.muted{color:var(--muted)}.small{font-size:.85rem}.wrap{overflow-wrap:anywhere}
.chip{display:inline-block;font-size:.76rem;padding:1px 8px;border-radius:999px;background:var(--idle-soft);color:var(--muted);white-space:nowrap}
.chip.ok{background:var(--ok-soft);color:var(--ok)}.chip.warn{background:var(--warn-soft);color:var(--warn)}.chip.bad{background:var(--bad-soft);color:var(--bad)}.chip.live{background:var(--accent-soft);color:var(--accent)}
.tablewrap{overflow-x:auto;background:var(--surface);border:1px solid var(--line);border-radius:8px}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line);vertical-align:top}
tr:last-child td{border-bottom:0}
th{font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);background:var(--sunk)}
input,select,textarea,button{font:inherit;color:inherit;background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:6px 10px}
textarea{width:100%;min-height:320px;font-family:ui-monospace,Menlo,monospace;font-size:.88rem}
input[type=text]{min-width:220px}
button,.btn{background:var(--accent);color:var(--surface);border-color:var(--accent);cursor:pointer;padding:6px 12px;border-radius:6px;display:inline-block}
button.ghost,.btn.ghost{background:transparent;color:var(--accent);border-color:var(--line)}
label{display:flex;flex-direction:column;gap:4px;font-size:.85rem;color:var(--muted)}
.note{border-left:3px solid var(--warn);background:var(--warn-soft);padding:8px 12px;border-radius:0 6px 6px 0}
.note.bad{border-color:var(--bad);background:var(--bad-soft)}
.split{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:20px}
@media (max-width:720px){.split{grid-template-columns:1fr}}
.md{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:4px 18px;min-width:0;overflow-wrap:anywhere}
.md pre,pre.raw{background:var(--sunk);padding:12px;border-radius:6px;overflow-x:auto}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:0}dt{color:var(--muted)}dd{margin:0;min-width:0;overflow-wrap:anywhere}
`

export function Layout({ title, project, children }: PropsWithChildren<{ title: string; project?: Project }>) {
  const base = project ? `/p/${project.id}` : ''
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title} · Agent Register</title>
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
      </head>
      <body>
        <header class="top">
          <a class="brand" href="/">Agent Register</a>
          {project && (
            <nav>
              <a href={base}>{project.name}</a>
              <a href={`${base}/tasks`}>Tasks</a>
              <a href={`${base}/memory`}>Memory</a>
              <a href={`${base}/mistakes`}>Mistakes</a>
              <a href={`${base}/artifacts`}>Artifacts</a>
              <a href={`${base}/health`}>Health</a>
            </nav>
          )}
          {project && (
            <form method="get" action={`${base}/search`}>
              <input type="text" name="q" placeholder="Search this project" aria-label="Search this project" />
            </form>
          )}
        </header>
        <main>{children}</main>
      </body>
    </html>
  )
}

export type Tone = 'ok' | 'warn' | 'bad' | 'live'

export function Chip({ tone, children }: PropsWithChildren<{ tone?: Tone }>) {
  return <span class={tone ? `chip ${tone}` : 'chip'}>{children}</span>
}

export function statusTone(status: string): Tone | undefined {
  if (status === 'done' || status === 'promoted') return 'ok'
  if (status === 'in progress' || status === 'active') return 'live'
  if (status === 'blocked') return 'warn'
  return undefined
}
```

`app/src/server/context.tsx`:

```tsx
import fs from 'node:fs'
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { html } from 'hono/html'
import type { Child } from 'hono/jsx'
import { makeCommitsBehind } from '../core/git'
import { type Warning, checkHealth } from '../core/health'
import { registerRoot } from '../core/paths'
import { type Register, loadRegister } from '../core/register'
import { type Config, type Project, loadConfig } from '../projects'

export interface Deps { now: () => Date }

export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function page(c: Context, node: Child, status = 200): Response {
  return c.html(html`<!doctype html>${node}`, status as 200)
}

export interface Opened {
  project: Project
  root: string
  reg: Register
  now: Date
  warnings: Warning[]
  config: Config
}

export function open(c: Context, deps: Deps): Opened {
  const config = loadConfig()
  const project = config.projects.find((p) => p.id === c.req.param('p'))
  if (!project) throw new HTTPException(404, { message: 'Project not found' })
  const root = registerRoot(project.path)
  if (!fs.existsSync(root)) throw new HTTPException(404, { message: `No .register/ folder at ${project.path}` })
  const reg = loadRegister(root)
  const now = deps.now()
  const warnings = checkHealth(reg, { now, commitsBehind: makeCommitsBehind(project.path) })
  return { project, root, reg, now, warnings, config }
}

export async function formOf(c: Context): Promise<(key: string) => string> {
  const body = await c.req.parseBody()
  return (key) => (typeof body[key] === 'string' ? (body[key] as string) : '')
}

export const tagList = (s: string): string[] => s.split(',').map((t) => t.trim()).filter(Boolean)

export const me = (config: Config): string => config.name || config.initials || 'human'
```

- [ ] **Step 4: Implement the app and project routes**

`app/src/server/app.tsx`:

```tsx
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { PathEscapeError } from '../core/paths'
import { NotFoundError } from '../core/write'
import { type Deps, page } from './context'
import { Layout } from './layout'
import { projectRoutes } from './project-routes'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'"

function sameOrigin(origin: string | undefined, url: URL): boolean {
  if (!origin) return false
  try {
    return new URL(origin).host === url.host
  } catch {
    return false
  }
}

export function createApp(deps: Deps = { now: () => new Date() }): Hono {
  const app = new Hono()

  app.use('*', async (c, next) => {
    const url = new URL(c.req.url)
    if (!LOCAL_HOSTS.has(url.hostname)) return c.text('Forbidden host', 403)
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !sameOrigin(c.req.header('origin'), url)) {
      return c.text('Cross-origin request rejected', 403)
    }
    await next()
    c.header('Content-Security-Policy', CSP)
    c.header('X-Content-Type-Options', 'nosniff')
  })

  projectRoutes(app, deps)

  const errorPage = (c: Parameters<typeof page>[0], status: number, message: string) =>
    page(c, <Layout title="Error"><h1>{message}</h1><p><a href="/">Back to projects</a></p></Layout>, status)

  app.notFound((c) => errorPage(c, 404, 'Page not found'))
  app.onError((err, c) => {
    c.header('Content-Security-Policy', CSP)
    if (err instanceof HTTPException) return errorPage(c, err.status, err.message)
    if (err instanceof PathEscapeError) return errorPage(c, 400, 'That path is outside the register')
    if (err instanceof NotFoundError) return errorPage(c, 404, err.message)
    return errorPage(c, 500, err.message)
  })

  return app
}
```

`app/src/server/project-routes.tsx`:

```tsx
import fs from 'node:fs'
import type { Hono } from 'hono'
import { checkHealth } from '../core/health'
import { registerRoot } from '../core/paths'
import { loadRegister } from '../core/register'
import {
  type Config, type Project, addProject, expandPath, hasRegister, initRegister, loadConfig, removeProject, setIdentity,
} from '../projects'
import { type Deps, formOf, page } from './context'
import { Chip, Layout } from './layout'

function summary(p: Project, now: Date): { tasks: number; claimed: number; warnings: number } | undefined {
  if (!hasRegister(p.path)) return undefined
  const reg = loadRegister(registerRoot(p.path))
  return {
    tasks: reg.tasks.length,
    claimed: reg.tasks.filter((t) => t.data.claimed_by).length,
    warnings: checkHealth(reg, { now }).length,
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function ProjectsPage({ config, now, error, values }: { config: Config; now: Date; error?: string; values?: { name: string; path: string } }) {
  return (
    <Layout title="Projects">
      <h1>Projects</h1>
      {error && <p class="note bad">{error}</p>}
      {config.projects.length === 0 && <p class="muted">No projects yet. Add one below by giving it a name and the path to its folder.</p>}
      <div class="cards">
        {config.projects.map((p) => {
          const s = summary(p, now)
          return (
            <div class="card">
              {s ? <a href={`/p/${p.id}`}><strong>{p.name}</strong></a> : <strong>{p.name}</strong>}
              <span class="muted small mono wrap">{p.path}</span>
              <div class="row">
                {s ? (
                  <>
                    <Chip>{plural(s.tasks, 'task')}</Chip>
                    {s.claimed > 0 && <Chip tone="live">{s.claimed} claimed</Chip>}
                    {s.warnings > 0 ? <Chip tone="warn">{plural(s.warnings, 'warning')}</Chip> : <Chip tone="ok">no warnings</Chip>}
                  </>
                ) : (
                  <Chip tone="bad">.register/ not found</Chip>
                )}
              </div>
              <form method="post" action={`/projects/${p.id}/remove`}>
                <button class="ghost" type="submit">Remove from list</button>
              </form>
            </div>
          )
        })}
      </div>

      <h2>Add a project</h2>
      <form method="post" action="/projects" class="row">
        <label>Name<input type="text" name="name" id="project-name" value={values?.name ?? ''} required /></label>
        <label>Folder path<input type="text" name="path" id="project-path" value={values?.path ?? ''} placeholder="/path/to/project" required /></label>
        <button type="submit">Add project</button>
      </form>

      <h2>You</h2>
      <p class="muted small">Your initials go into new task and mistake IDs. Your name is used when you claim a task.</p>
      <form method="post" action="/settings" class="row">
        <label>Initials<input type="text" name="initials" id="initials" value={config.initials} required /></label>
        <label>Name<input type="text" name="name" id="your-name" value={config.name} /></label>
        <button type="submit">Save</button>
      </form>
    </Layout>
  )
}

export function projectRoutes(app: Hono, deps: Deps): void {
  app.get('/', (c) => page(c, <ProjectsPage config={loadConfig()} now={deps.now()} />))

  app.post('/projects', async (c) => {
    const f = await formOf(c)
    const values = { name: f('name'), path: f('path') }
    try {
      const abs = expandPath(values.path)
      if (values.name.trim() && values.path.trim() && !hasRegister(abs)) {
        if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
          if (f('init') !== '1') {
            return page(c, (
              <Layout title="Create register">
                <h1>No .register/ folder in {abs}</h1>
                <p>Create it now, with empty tasks, artifacts, memory and mistakes folders?</p>
                <form method="post" action="/projects" class="row">
                  <input type="hidden" name="name" value={values.name} />
                  <input type="hidden" name="path" value={values.path} />
                  <input type="hidden" name="init" value="1" />
                  <button type="submit">Create .register/ and add project</button>
                  <a class="btn ghost" href="/">Cancel</a>
                </form>
              </Layout>
            ))
          }
          initRegister(abs)
        }
      }
      const project = addProject(values.name, values.path)
      return c.redirect(`/p/${project.id}`)
    } catch (e) {
      return page(c, <ProjectsPage config={loadConfig()} now={deps.now()} error={(e as Error).message} values={values} />, 400)
    }
  })

  app.post('/projects/:id/remove', (c) => {
    removeProject(c.req.param('id'))
    return c.redirect('/')
  })

  app.post('/settings', async (c) => {
    const f = await formOf(c)
    try {
      setIdentity(f('initials'), f('name'))
      return c.redirect('/')
    } catch (e) {
      return page(c, <ProjectsPage config={loadConfig()} now={deps.now()} error={(e as Error).message} />, 400)
    }
  })
}
```

`app/src/main.ts`:

```ts
import { serve } from '@hono/node-server'
import { createApp } from './server/app'

const port = Number(process.env.PORT ?? 4747)

serve({ fetch: createApp().fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`Agent Register viewer: http://localhost:${port}`)
})
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run test/server-projects.test.ts && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 6: Commit**

```bash
git add app/src/server app/src/main.ts app/test/server-projects.test.ts
git commit -m "Add the server shell and project pages"
```

---

### Task 9: Read pages

**Files:**
- Create: `app/src/server/read-routes.tsx`, `app/test/server-read.test.ts`
- Modify: `app/src/server/app.tsx` (register `readRoutes(app, deps)` after `projectRoutes`)

**Interfaces:**
- Consumes: Tasks 1–8.
- Produces: `readRoutes(app: Hono, deps: Deps): void`; `hrefFor(projectId: string, reg: Register, path: string): string` (the page URL for a register-relative file path, used by search results and health rows)

- [ ] **Step 1: Write the failing test**

`app/test/server-read.test.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { HEADER, MISTAKE_ID, TASK_ID, fixture, makeProject, tempDir } from './helpers'

let root: string
const get = async (url: string) => {
  const res = await createApp().request(url)
  return { status: res.status, html: await res.text(), res }
}

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  const made = makeProject(fixture())
  root = made.root
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: made.project }] })
})

describe('read pages', () => {
  it('shows the overview', async () => {
    const { status, html } = await get('/p/demo')
    expect(status).toBe(200)
    expect(html).toContain('Flaky e2e login test')
    expect(html).toContain('codex')
  })

  it('lists and filters tasks', async () => {
    fs.writeFileSync(path.join(root, 'tasks/T-20261002-sz-1-other.md'), '---\nid: T-20261002-sz-1\ntitle: Other work\nstatus: done\ntags: [api]\nupdated: 2026-10-02\n---\n')
    expect((await get('/p/demo/tasks')).html).toContain('Other work')
    const filtered = (await get('/p/demo/tasks?status=in+progress')).html
    expect(filtered).toContain('Flaky e2e login test')
    expect(filtered).not.toContain('Other work')
    expect((await get('/p/demo/tasks?tag=api')).html).not.toContain('Flaky e2e login test')
    expect((await get('/p/demo/tasks?claimed_by=codex')).html).not.toContain('Other work')
  })

  it('shows a task with links to its memory, artifacts and mistakes', async () => {
    const { html } = await get(`/p/demo/tasks/${TASK_ID}`)
    expect(html).toContain('<h2>Goal</h2>')
    expect(html).toContain(`href="/p/demo/memory/${TASK_ID}"`)
    expect(html).toContain(`href="/p/demo/artifacts/${TASK_ID}/retry-report.md"`)
    expect(html).toContain(`href="/p/demo/mistakes/${MISTAKE_ID}"`)
  })

  it('shows memory and mistakes linked back to the task', async () => {
    expect((await get('/p/demo/memory')).html).toContain(`href="/p/demo/memory/${TASK_ID}"`)
    expect((await get(`/p/demo/memory/${TASK_ID}`)).html).toContain(`href="/p/demo/tasks/${TASK_ID}"`)
    expect((await get('/p/demo/mistakes?status=superseded')).html).not.toContain(MISTAKE_ID)
    const mistake = (await get(`/p/demo/mistakes/${MISTAKE_ID}`)).html
    expect(mistake).toContain(`href="/p/demo/tasks/${TASK_ID}"`)
    expect(mistake).toContain('Refresh the token')
  })

  it('renders markdown artifacts, shows text, and serves images', async () => {
    expect((await get(`/p/demo/artifacts/${TASK_ID}/retry-report.md`)).html).toContain('<h1>Retry report</h1>')
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'page.html'), '<script>alert(1)</script>')
    const text = (await get(`/p/demo/artifacts/${TASK_ID}/page.html`)).html
    expect(text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'shot.png'), 'png-bytes')
    expect((await get(`/p/demo/artifacts/${TASK_ID}/shot.png`)).html).toContain(`src="/p/demo/raw/artifacts/${TASK_ID}/shot.png"`)
    const raw = await createApp().request(`/p/demo/raw/artifacts/${TASK_ID}/shot.png`)
    expect(raw.headers.get('content-type')).toBe('image/png')
    const other = await createApp().request(`/p/demo/raw/artifacts/${TASK_ID}/page.html`)
    expect(other.headers.get('content-type')).toBe('application/octet-stream')
    expect(other.headers.get('content-disposition')).toContain('attachment')
  })

  it('refuses paths outside the register', async () => {
    const { status } = await get('/p/demo/raw/..%2F..%2Fsecret.txt')
    expect(status).toBe(400)
  })

  it('searches', async () => {
    const { html } = await get('/p/demo/search?q=token')
    expect(html).toContain(`href="/p/demo/mistakes/${MISTAKE_ID}"`)
    expect(html).toContain('The token expired mid-test.')
  })

  it('shows health warnings and malformed files as raw text', async () => {
    fs.writeFileSync(path.join(root, 'tasks/T-bad.md'), 'broken <b>file</b>')
    fs.writeFileSync(path.join(root, 'tasks/index'), `${HEADER}- T-bad | bad | open | 2026-10-01 | tasks/T-bad.md\n`)
    const health = (await get('/p/demo/health')).html
    expect(health).toContain('malformed')
    expect(health).toContain('not-indexed')
    const bad = (await get('/p/demo/tasks/T-bad')).html
    expect(bad).toContain('no front matter')
    expect(bad).toContain('broken &lt;b&gt;file&lt;/b&gt;')
  })

  it('returns 404 for unknown entries', async () => {
    expect((await get('/p/demo/tasks/T-nope')).status).toBe(404)
    expect((await get('/p/demo/mistakes/M-nope')).status).toBe(404)
    expect((await get('/p/demo/artifacts/nope.md')).status).toBe(404)
  })
})
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run test/server-read.test.ts`
Expected: FAIL, the routes return 404.

- [ ] **Step 3: Implement**

`app/src/server/read-routes.tsx`:

```tsx
import fs from 'node:fs'
import path from 'node:path'
import type { Context, Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { claimState } from '../core/health'
import { list, str } from '../core/parse'
import { resolveInside } from '../core/paths'
import { type Entry, type Register, titleOf } from '../core/register'
import { TEXT_FILE, search } from '../core/search'
import { MISTAKE_STATUSES, TASK_STATUSES } from '../core/write'
import { type Deps, type Opened, open, page } from './context'
import { Chip, Layout, statusTone } from './layout'
import { renderMarkdown } from './markdown'

const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const enc = encodeURIComponent
const encPath = (p: string) => p.split('/').map(enc).join('/')

export function hrefFor(projectId: string, reg: Register, filePath: string): string {
  const base = `/p/${projectId}`
  const task = reg.tasks.find((e) => e.path === filePath)
  if (task) return `${base}/tasks/${enc(task.id)}`
  const memory = reg.memory.find((e) => e.path === filePath)
  if (memory) return `${base}/memory/${enc(memory.id)}`
  const mistake = reg.mistakes.find((e) => e.path === filePath)
  if (mistake) return `${base}/mistakes/${enc(mistake.id)}`
  if (filePath.startsWith('artifacts/')) return `${base}/${encPath(filePath)}`
  return `${base}/health`
}

function find(entries: Entry[], id: string, what: string): Entry {
  const e = entries.find((x) => x.id === id)
  if (!e) throw new HTTPException(404, { message: `${what} ${id} not found` })
  return e
}

function Body({ e }: { e: Entry }) {
  if (e.error) {
    return (
      <>
        <p class="note bad">This file is malformed: {e.error}. Showing it as raw text.</p>
        <pre class="raw">{e.raw}</pre>
      </>
    )
  }
  return <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(e.body) }} />
}

function Claim({ o, t }: { o: Opened; t: Entry }) {
  const who = str(t.data.claimed_by)
  if (!who) return <span class="muted">unclaimed</span>
  const state = claimState(t, o.reg.memory.find((m) => m.id === t.id), o.now)
  return <>{who} <Chip tone={state === 'live' ? 'live' : 'warn'}>{state}</Chip></>
}

function TaskTable({ o, tasks }: { o: Opened; tasks: Entry[] }) {
  return (
    <div class="tablewrap">
      <table>
        <tr><th>ID</th><th>Title</th><th>Status</th><th>Claim</th><th>Tags</th><th>Updated</th></tr>
        {tasks.map((t) => (
          <tr>
            <td class="mono"><a href={`/p/${o.project.id}/tasks/${enc(t.id)}`}>{t.id}</a></td>
            <td>{titleOf(t)} {t.error && <Chip tone="bad">malformed</Chip>}</td>
            <td><Chip tone={statusTone(str(t.data.status))}>{str(t.data.status) || 'unknown'}</Chip></td>
            <td><Claim o={o} t={t} /></td>
            <td>{list(t.data.tags).map((tag) => <><Chip>{tag}</Chip> </>)}</td>
            <td class="mono">{str(t.data.updated)}</td>
          </tr>
        ))}
        {tasks.length === 0 && <tr><td colspan={6} class="muted">No tasks match.</td></tr>}
      </table>
    </div>
  )
}

function WarningTable({ o, limit }: { o: Opened; limit?: number }) {
  const rows = limit ? o.warnings.slice(0, limit) : o.warnings
  if (rows.length === 0) return <p><Chip tone="ok">no warnings</Chip></p>
  return (
    <div class="tablewrap">
      <table>
        <tr><th>Warning</th><th>Where</th><th>Detail</th></tr>
        {rows.map((w) => (
          <tr>
            <td><Chip tone={w.kind === 'missing-file' || w.kind === 'malformed' || w.kind === 'broken-link' ? 'bad' : 'warn'}>{w.kind}</Chip></td>
            <td class="mono wrap">{w.where}</td>
            <td>{w.detail}</td>
          </tr>
        ))}
      </table>
    </div>
  )
}

function Select({ name, value, options }: { name: string; value: string; options: string[] }) {
  return (
    <label>{name.replace('_', ' ')}
      <select name={name} id={`filter-${name}`}>
        <option value="">any</option>
        {options.map((opt) => <option value={opt} selected={opt === value}>{opt}</option>)}
      </select>
    </label>
  )
}

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort()

function registerFile(c: Context, o: Opened, marker: string): { rel: string; abs: string } {
  const rel = decodeURIComponent(c.req.path.split(marker)[1] ?? '')
  const abs = resolveInside(o.root, rel)
  if (!rel || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new HTTPException(404, { message: 'File not found' })
  return { rel, abs }
}

export function readRoutes(app: Hono, deps: Deps): void {
  app.get('/p/:p', (c) => {
    const o = open(c, deps)
    const base = `/p/${o.project.id}`
    const counts = TASK_STATUSES.map((s) => [s, o.reg.tasks.filter((t) => str(t.data.status) === s).length] as const)
    const claimed = o.reg.tasks.filter((t) => str(t.data.claimed_by))
    const recent = [...o.reg.tasks].sort((a, b) => str(b.data.updated).localeCompare(str(a.data.updated))).slice(0, 5)
    return page(c, (
      <Layout title={o.project.name} project={o.project}>
        <h1>{o.project.name}</h1>
        <p class="muted small mono wrap">{o.root}</p>
        <div class="row">
          {counts.map(([s, n]) => <a href={`${base}/tasks?status=${enc(s)}`}><Chip tone={statusTone(s)}>{n} {s}</Chip></a>)}
          <Chip>{o.reg.mistakes.filter((m) => str(m.data.status) === 'active').length} active mistakes</Chip>
        </div>
        <h2>Claimed now</h2>
        <TaskTable o={o} tasks={claimed} />
        <h2>Recently updated</h2>
        <TaskTable o={o} tasks={recent} />
        <h2>Health</h2>
        <WarningTable o={o} limit={5} />
        {o.warnings.length > 5 && <p><a href={`${base}/health`}>All {o.warnings.length} warnings</a></p>}
      </Layout>
    ))
  })

  app.get('/p/:p/tasks', (c) => {
    const o = open(c, deps)
    const status = c.req.query('status') ?? ''
    const tag = c.req.query('tag') ?? ''
    const claimedBy = c.req.query('claimed_by') ?? ''
    const tasks = o.reg.tasks.filter((t) =>
      (!status || str(t.data.status) === status) &&
      (!tag || list(t.data.tags).includes(tag)) &&
      (!claimedBy || str(t.data.claimed_by) === claimedBy))
    return page(c, (
      <Layout title="Tasks" project={o.project}>
        <div class="row"><h1>Tasks</h1><a class="btn" href={`/p/${o.project.id}/tasks/new`}>New task</a></div>
        <form method="get" class="row">
          <Select name="status" value={status} options={TASK_STATUSES} />
          <Select name="tag" value={tag} options={uniq(o.reg.tasks.flatMap((t) => list(t.data.tags)))} />
          <Select name="claimed_by" value={claimedBy} options={uniq(o.reg.tasks.map((t) => str(t.data.claimed_by)))} />
          <button type="submit" class="ghost">Filter</button>
        </form>
        <TaskTable o={o} tasks={tasks} />
      </Layout>
    ))
  })

  app.get('/p/:p/tasks/:id', (c) => {
    const o = open(c, deps)
    const base = `/p/${o.project.id}`
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const memory = o.reg.memory.find((m) => m.id === t.id)
    const artifacts = uniq([...list(t.data.artifacts), ...o.reg.artifacts.filter((a) => a.taskId === t.id).map((a) => a.path)])
    const linked = o.reg.mistakes.filter((m) => list(t.data.mistakes).includes(m.id) || str(m.data.task) === t.id)
    const tags = list(t.data.tags)
    const matching = o.reg.mistakes.filter((m) =>
      !linked.includes(m) && str(m.data.status) === 'active' && list(m.data.tags).some((tag) => tags.includes(tag)))
    const mine = o.warnings.filter((w) => w.where === t.id || w.where === t.path)
    return page(c, (
      <Layout title={titleOf(t)} project={o.project}>
        <p class="muted small mono">{t.id}</p>
        <div class="row">
          <h1>{titleOf(t)}</h1>
          <Chip tone={statusTone(str(t.data.status))}>{str(t.data.status) || 'unknown'}</Chip>
        </div>
        {!t.error && (
          <div class="row">
            <a class="btn ghost" href={`${base}/tasks/${enc(t.id)}/edit`}>Edit</a>
            <form method="post" action={`${base}/tasks/${enc(t.id)}/${str(t.data.claimed_by) ? 'release' : 'claim'}`}>
              <button class="ghost" type="submit">{str(t.data.claimed_by) ? 'Release claim' : 'Claim'}</button>
            </form>
            <a class="btn ghost" href={`${base}/mistakes/new?task=${enc(t.id)}`}>Record a mistake</a>
          </div>
        )}
        {mine.map((w) => <p class="note">{w.kind}: {w.detail}</p>)}
        <div class="split">
          <div class="stack">
            <Body e={t} />
            {!t.error && (
              <form method="post" action={`${base}/tasks/${enc(t.id)}/children`} class="row">
                <label>Add a child task<input type="text" name="title" id="child-title" required /></label>
                <button class="ghost" type="submit">Add child</button>
              </form>
            )}
          </div>
          <dl>
            <dt>Claim</dt><dd><Claim o={o} t={t} /></dd>
            <dt>Tags</dt><dd>{tags.map((tag) => <><Chip>{tag}</Chip> </>)}</dd>
            <dt>Updated</dt><dd class="mono">{str(t.data.updated)}</dd>
            <dt>Memory</dt>
            <dd>{memory
              ? <a href={`${base}/memory/${enc(t.id)}`}>{memory.path}</a>
              : <a href={`${base}/memory/${enc(t.id)}/edit`}>Write memory</a>}</dd>
            <dt>Artifacts</dt>
            <dd>{artifacts.length === 0 ? <span class="muted">none</span> : artifacts.map((a) => <div><a href={`${base}/${encPath(a)}`}>{a.replace(`artifacts/${t.id}/`, '')}</a></div>)}</dd>
            <dt>Mistakes</dt>
            <dd>{linked.length === 0 ? <span class="muted">none</span> : linked.map((m) => <div><a href={`${base}/mistakes/${enc(m.id)}`}>{m.id}</a> {titleOf(m)}</div>)}</dd>
            {matching.length > 0 && (
              <>
                <dt>Rules that apply</dt>
                <dd>{matching.map((m) => <div><a href={`${base}/mistakes/${enc(m.id)}`}>{m.id}</a> {titleOf(m)} <Chip>matches tag</Chip></div>)}</dd>
              </>
            )}
          </dl>
        </div>
      </Layout>
    ))
  })

  app.get('/p/:p/memory', (c) => {
    const o = open(c, deps)
    const base = `/p/${o.project.id}`
    return page(c, (
      <Layout title="Memory" project={o.project}>
        <h1>Memory</h1>
        <div class="tablewrap">
          <table>
            <tr><th>Task</th><th>Title</th><th>Agent</th><th>Commit</th><th>Updated</th></tr>
            {o.reg.memory.map((m) => {
              const task = o.reg.tasks.find((t) => t.id === m.id)
              return (
                <tr>
                  <td class="mono"><a href={`${base}/memory/${enc(m.id)}`}>{m.id}</a></td>
                  <td>{task ? titleOf(task) : <span class="muted">task not found</span>} {m.error && <Chip tone="bad">malformed</Chip>}</td>
                  <td>{str(m.data.agent)}</td>
                  <td class="mono">{str(m.data.commit)}</td>
                  <td class="mono">{str(m.data.updated)}</td>
                </tr>
              )
            })}
            {o.reg.memory.length === 0 && <tr><td colspan={5} class="muted">No memory files yet.</td></tr>}
          </table>
        </div>
      </Layout>
    ))
  })

  app.get('/p/:p/memory/:id', (c) => {
    const o = open(c, deps)
    const base = `/p/${o.project.id}`
    const m = find(o.reg.memory, c.req.param('id'), 'Memory for')
    const mine = o.warnings.filter((w) => w.where === m.id && w.kind === 'stale-memory')
    return page(c, (
      <Layout title={`Memory ${m.id}`} project={o.project}>
        <p class="muted small">Memory for task <a href={`${base}/tasks/${enc(m.id)}`}>{m.id}</a></p>
        <div class="row">
          <h1>Memory</h1>
          {!m.error && <a class="btn ghost" href={`${base}/memory/${enc(m.id)}/edit`}>Edit</a>}
        </div>
        <p class="muted small">Written by {str(m.data.agent) || 'unknown'} on {str(m.data.updated) || 'unknown date'}{str(m.data.commit) && <> at commit <span class="mono">{str(m.data.commit)}</span></>}</p>
        {mine.map((w) => <p class="note">{w.detail}. Check it against the code before relying on it.</p>)}
        <Body e={m} />
      </Layout>
    ))
  })

  app.get('/p/:p/mistakes', (c) => {
    const o = open(c, deps)
    const base = `/p/${o.project.id}`
    const status = c.req.query('status') ?? ''
    const tag = c.req.query('tag') ?? ''
    const rows = o.reg.mistakes.filter((m) =>
      (!status || str(m.data.status) === status) && (!tag || list(m.data.tags).includes(tag)))
    return page(c, (
      <Layout title="Mistakes" project={o.project}>
        <h1>Mistakes</h1>
        <form method="get" class="row">
          <Select name="status" value={status} options={MISTAKE_STATUSES} />
          <Select name="tag" value={tag} options={uniq(o.reg.mistakes.flatMap((m) => list(m.data.tags)))} />
          <button type="submit" class="ghost">Filter</button>
        </form>
        <div class="tablewrap">
          <table>
            <tr><th>ID</th><th>Summary</th><th>Status</th><th>Task</th><th>Tags</th><th>Date</th></tr>
            {rows.map((m) => (
              <tr>
                <td class="mono"><a href={`${base}/mistakes/${enc(m.id)}`}>{m.id}</a></td>
                <td>{titleOf(m)} {m.error && <Chip tone="bad">malformed</Chip>}</td>
                <td><Chip tone={statusTone(str(m.data.status))}>{str(m.data.status) || 'unknown'}</Chip></td>
                <td class="mono"><a href={`${base}/tasks/${enc(str(m.data.task))}`}>{str(m.data.task)}</a></td>
                <td>{list(m.data.tags).map((t) => <><Chip>{t}</Chip> </>)}</td>
                <td class="mono">{str(m.data.date)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colspan={6} class="muted">No mistakes match.</td></tr>}
          </table>
        </div>
      </Layout>
    ))
  })

  app.get('/p/:p/mistakes/:id', (c) => {
    const o = open(c, deps)
    const base = `/p/${o.project.id}`
    const m = find(o.reg.mistakes, c.req.param('id'), 'Mistake')
    const sup = str(m.data.superseded_by)
    return page(c, (
      <Layout title={m.id} project={o.project}>
        <p class="muted small mono">{m.id}</p>
        <div class="row">
          <h1>{titleOf(m)}</h1>
          <Chip tone={statusTone(str(m.data.status))}>{str(m.data.status) || 'unknown'}</Chip>
          {!m.error && <a class="btn ghost" href={`${base}/mistakes/${enc(m.id)}/edit`}>Edit</a>}
        </div>
        <dl>
          <dt>Task</dt><dd><a href={`${base}/tasks/${enc(str(m.data.task))}`}>{str(m.data.task)}</a></dd>
          <dt>Tags</dt><dd>{list(m.data.tags).map((t) => <><Chip>{t}</Chip> </>)}</dd>
          <dt>Date</dt><dd class="mono">{str(m.data.date)}</dd>
          {sup && <><dt>Superseded by</dt><dd><a href={`${base}/mistakes/${enc(sup)}`}>{sup}</a></dd></>}
          {str(m.data.promoted_to) && <><dt>Promoted to</dt><dd>{str(m.data.promoted_to)}</dd></>}
        </dl>
        <Body e={m} />
      </Layout>
    ))
  })

  app.get('/p/:p/artifacts', (c) => {
    const o = open(c, deps)
    const base = `/p/${o.project.id}`
    const groups = uniq(o.reg.artifacts.map((a) => a.taskId))
    return page(c, (
      <Layout title="Artifacts" project={o.project}>
        <h1>Artifacts</h1>
        {groups.length === 0 && <p class="muted">No artifacts yet. Agents save what a task produces under artifacts/&lt;task id&gt;/.</p>}
        {groups.map((taskId) => (
          <div class="stack">
            <h2><a href={`${base}/tasks/${enc(taskId)}`}>{taskId}</a></h2>
            <div class="tablewrap">
              <table>
                {o.reg.artifacts.filter((a) => a.taskId === taskId).map((a) => (
                  <tr>
                    <td><a href={`${base}/${encPath(a.path)}`}>{a.path.replace(`artifacts/${taskId}/`, '')}</a></td>
                    <td class="mono muted">{a.size.toLocaleString('en-US')} bytes</td>
                  </tr>
                ))}
              </table>
            </div>
          </div>
        ))}
      </Layout>
    ))
  })

  app.get('/p/:p/artifacts/*', (c) => {
    const o = open(c, deps)
    const base = `/p/${o.project.id}`
    const { rel, abs } = registerFile(c, o, `/p/${c.req.param('p')}/`)
    const ext = path.extname(rel).toLowerCase()
    const rawHref = `${base}/raw/${encPath(rel)}`
    const taskId = rel.split('/')[1]
    let view
    if (ext === '.md') view = <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(fs.readFileSync(abs, 'utf8')) }} />
    else if (IMAGE_TYPES[ext]) view = <img src={rawHref} alt={path.basename(rel)} style="max-width:100%" />
    else if (TEXT_FILE.test(rel) && fs.statSync(abs).size <= 1_000_000) view = <pre class="raw">{fs.readFileSync(abs, 'utf8')}</pre>
    else view = <p class="muted">This file type is not shown here.</p>
    return page(c, (
      <Layout title={path.basename(rel)} project={o.project}>
        <p class="muted small">Artifact of task <a href={`${base}/tasks/${enc(taskId)}`}>{taskId}</a></p>
        <div class="row"><h1 class="wrap">{path.basename(rel)}</h1><a class="btn ghost" href={rawHref}>Download</a></div>
        {view}
      </Layout>
    ))
  })

  app.get('/p/:p/raw/*', (c) => {
    const o = open(c, deps)
    const { rel, abs } = registerFile(c, o, `/p/${c.req.param('p')}/raw/`)
    const type = IMAGE_TYPES[path.extname(rel).toLowerCase()]
    const headers: Record<string, string> = type
      ? { 'Content-Type': type }
      : { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${path.basename(rel).replace(/[^\w.-]/g, '_')}"` }
    return c.body(fs.readFileSync(abs), 200, headers)
  })

  app.get('/p/:p/search', (c) => {
    const o = open(c, deps)
    const q = c.req.query('q') ?? ''
    const hits = search(o.reg, q)
    return page(c, (
      <Layout title="Search" project={o.project}>
        <h1>Search</h1>
        <form method="get" class="row">
          <input type="text" name="q" id="search-q" value={q} aria-label="Search text" />
          <button type="submit">Search</button>
        </form>
        {q.trim() && <p class="muted small">{hits.length} {hits.length === 1 ? 'match' : 'matches'} for “{q}”{hits.length === 200 && ', showing the first 200'}</p>}
        <div class="tablewrap">
          <table>
            {hits.map((h) => (
              <tr>
                <td class="mono wrap"><a href={hrefFor(o.project.id, o.reg, h.path)}>{h.path}</a>:{h.line}</td>
                <td>{h.snippet}</td>
              </tr>
            ))}
          </table>
        </div>
      </Layout>
    ))
  })

  app.get('/p/:p/health', (c) => {
    const o = open(c, deps)
    return page(c, (
      <Layout title="Health" project={o.project}>
        <div class="row"><h1>Health</h1>{o.warnings.length > 0 && <Chip tone="warn">{o.warnings.length} warnings</Chip>}</div>
        <WarningTable o={o} />
      </Layout>
    ))
  })
}
```

Note on the artifact route: `registerFile` is called with the marker `/p/<project>/`, so `rel` is `artifacts/<task id>/<file>`, already relative to the register root.

In `app/src/server/app.tsx`, add the import and the call after `projectRoutes(app, deps)`:

```tsx
import { readRoutes } from './read-routes'
// ...
  projectRoutes(app, deps)
  readRoutes(app, deps)
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/server-read.test.ts && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add app/src/server/read-routes.tsx app/src/server/app.tsx app/test/server-read.test.ts
git commit -m "Add pages for tasks, memory, mistakes, artifacts, search and health"
```

---

### Task 10: Editing

**Files:**
- Create: `app/src/server/edit-routes.tsx`, `app/test/server-edit.test.ts`
- Modify: `app/src/server/app.tsx` (register `editRoutes(app, deps)` **before** `readRoutes`)

**Interfaces:**
- Consumes: Tasks 1–9.
- Produces: `editRoutes(app: Hono, deps: Deps): void`

- [ ] **Step 1: Write the failing test**

`app/test/server-edit.test.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { list, str } from '../src/core/parse'
import { loadRegister } from '../src/core/register'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { MISTAKE_ID, TASK_ID, fixture, makeProject, tempDir } from './helpers'

let root: string
let project: string
const TASK_FILE = `tasks/${TASK_ID}-e2e-flaky-login.md`
const get = async (url: string) => (await createApp().request(url)).text()
const post = (url: string, fields: Record<string, string>) =>
  createApp().request(url, { method: 'POST', body: new URLSearchParams(fields), headers: { origin: 'http://localhost' } })
const hashIn = (html: string) => /name="hash" value="([0-9a-f]+)"/.exec(html)![1]

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  ;({ root, project } = makeProject(fixture()))
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
})

describe('tasks', () => {
  it('creates a task and redirects to it', async () => {
    const res = await post('/p/demo/tasks', { title: 'Rate-limit refunds', tags: 'api, payments', goal: 'Limited.' })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toMatch(/^\/p\/demo\/tasks\/T-\d{8}-sz-1$/)
    const task = loadRegister(root).tasks.find((t) => str(t.data.title) === 'Rate-limit refunds')!
    expect(list(task.data.tags)).toEqual(['api', 'payments'])
  })

  it('needs initials before it can create IDs', async () => {
    saveConfig({ initials: '', name: '', projects: [{ id: 'demo', name: 'Demo', path: project }] })
    const res = await post('/p/demo/tasks', { title: 'x', tags: '', goal: '' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('Set your initials')
  })

  it('asks for confirmation before editing a task someone else has claimed', async () => {
    const hash = hashIn(await get(`/p/demo/tasks/${TASK_ID}/edit`))
    const fields = { title: 'Flaky login', status: 'blocked', tags: 'e2e', body: '## Goal\nNew.\n', hash }
    const warned = await post(`/p/demo/tasks/${TASK_ID}/edit`, fields)
    expect(warned.status).toBe(409)
    const html = await warned.text()
    expect(html).toContain('claimed by codex')
    expect(html).toContain('## Goal\nNew.')
    expect(str(loadRegister(root).tasks[0].data.status)).toBe('in progress')
    const saved = await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, confirm: '1' })
    expect(saved.status).toBe(302)
    expect(str(loadRegister(root).tasks[0].data.status)).toBe('blocked')
  })

  it('rejects a save when the file changed on disk, keeping the typed text', async () => {
    const hash = hashIn(await get(`/p/demo/tasks/${TASK_ID}/edit`))
    fs.appendFileSync(path.join(root, TASK_FILE), '\nAn agent wrote this.\n')
    const res = await post(`/p/demo/tasks/${TASK_ID}/edit`, { title: 't', status: 'done', tags: '', body: 'my unsaved text', hash, confirm: '1' })
    expect(res.status).toBe(409)
    const html = await res.text()
    expect(html).toContain('changed on disk')
    expect(html).toContain('my unsaved text')
    expect(html).toContain('An agent wrote this.')
    expect(hashIn(html)).not.toBe(hash)
    expect(str(loadRegister(root).tasks[0].data.status)).toBe('in progress')
  })

  it('adds a child, releases and claims', async () => {
    expect((await post(`/p/demo/tasks/${TASK_ID}/children`, { title: 'tune timeouts' })).status).toBe(302)
    expect(loadRegister(root).tasks[0].body).toContain(`### ${TASK_ID}.2 — tune timeouts`)
    await post(`/p/demo/tasks/${TASK_ID}/release`, {})
    expect(str(loadRegister(root).tasks[0].data.claimed_by)).toBe('')
    await post(`/p/demo/tasks/${TASK_ID}/claim`, {})
    expect(str(loadRegister(root).tasks[0].data.claimed_by)).toBe('salman')
  })

  it('does not let a claim take over a live claim held by someone else', async () => {
    const res = await post(`/p/demo/tasks/${TASK_ID}/claim`, {})
    expect(res.status).toBe(409)
    expect(str(loadRegister(root).tasks[0].data.claimed_by)).toBe('codex')
  })
})

describe('mistakes', () => {
  it('creates a mistake linked to its task', async () => {
    expect(await get(`/p/demo/mistakes/new?task=${TASK_ID}`)).toContain('## Rule for next time')
    const res = await post('/p/demo/mistakes', { task: TASK_ID, summary: 'Stale cache', tags: 'e2e', body: '## What happened\nCache.\n' })
    expect(res.status).toBe(302)
    const reg = loadRegister(root)
    expect(reg.mistakes).toHaveLength(2)
    expect(list(reg.tasks[0].data.mistakes)).toHaveLength(2)
  })

  it('edits status and promoted_to', async () => {
    const hash = hashIn(await get(`/p/demo/mistakes/${MISTAKE_ID}/edit`))
    const res = await post(`/p/demo/mistakes/${MISTAKE_ID}/edit`, { status: 'promoted', tags: 'auth', superseded_by: '', promoted_to: 'AGENTS.md', body: 'b\n', hash })
    expect(res.status).toBe(302)
    expect(str(loadRegister(root).mistakes[0].data.promoted_to)).toBe('AGENTS.md')
  })
})

describe('memory', () => {
  it('edits existing memory', async () => {
    const hash = hashIn(await get(`/p/demo/memory/${TASK_ID}/edit`))
    const res = await post(`/p/demo/memory/${TASK_ID}/edit`, { agent: 'salman', commit: '', body: '## Done\nMore.\n', hash })
    expect(res.status).toBe(302)
    expect(loadRegister(root).memory[0].body).toBe('## Done\nMore.\n')
  })

  it('creates memory for a task that has none', async () => {
    const created = await post('/p/demo/tasks', { title: 'Fresh', tags: '', goal: '' })
    const id = created.headers.get('location')!.split('/').pop()!
    expect(await get(`/p/demo/memory/${id}/edit`)).toContain('## Next step')
    const res = await post(`/p/demo/memory/${id}/edit`, { agent: 'salman', commit: '', body: '## Done\nx\n', hash: '' })
    expect(res.status).toBe(302)
    expect(loadRegister(root).memory.map((m) => m.id)).toContain(id)
  })
})
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npx vitest run test/server-edit.test.ts`
Expected: FAIL, the routes return 404.

- [ ] **Step 3: Implement**

`app/src/server/edit-routes.tsx`:

```tsx
import type { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { claimState } from '../core/health'
import { list, str } from '../core/parse'
import { type Entry, titleOf } from '../core/register'
import {
  MEMORY_BODY, MISTAKE_BODY, MISTAKE_STATUSES, StaleError, TASK_STATUSES, addChild, claimTask, createMistake,
  createTask, hashOf, releaseTask, saveMemory, updateMistake, updateTask,
} from '../core/write'
import type { Project } from '../projects'
import { type Deps, type Opened, formOf, localDate, me, open, page, tagList } from './context'
import { Layout } from './layout'

const enc = encodeURIComponent

function find(entries: Entry[], id: string, what: string): Entry {
  const e = entries.find((x) => x.id === id)
  if (!e) throw new HTTPException(404, { message: `${what} ${id} not found` })
  if (e.error) throw new HTTPException(400, { message: `${e.path} is malformed and cannot be edited here: ${e.error}` })
  return e
}

function StatusSelect({ value, options }: { value: string; options: string[] }) {
  return (
    <label>Status
      <select name="status" id="status">
        {options.map((s) => <option value={s} selected={s === value}>{s}</option>)}
      </select>
    </label>
  )
}

interface FormState { error?: string; unsaved?: string; needsConfirm?: string }

function Notices({ s }: { s: FormState }) {
  return (
    <>
      {s.error && <p class="note bad">{s.error}</p>}
      {s.needsConfirm && (
        <p class="note">
          {s.needsConfirm}
          <label style="flex-direction:row;align-items:center;gap:8px">
            <input type="checkbox" name="confirm" id="confirm" value="1" /> Save anyway
          </label>
        </p>
      )}
      {s.unsaved !== undefined && (
        <label>Your unsaved text. The editor below now shows the file as it is on disk; copy what you need into it.
          <textarea name="unsaved" id="unsaved" readonly>{s.unsaved}</textarea>
        </label>
      )}
    </>
  )
}

function TaskForm({ project, t, v, s }: { project: Project; t: Entry; v: { title: string; status: string; tags: string; body: string }; s: FormState }) {
  return (
    <Layout title={`Edit ${t.id}`} project={project}>
      <h1>Edit task <span class="mono">{t.id}</span></h1>
      <form method="post" action={`/p/${project.id}/tasks/${enc(t.id)}/edit`} class="stack">
        <Notices s={s} />
        <input type="hidden" name="hash" value={hashOf(t.raw)} />
        <div class="row">
          <label>Title<input type="text" name="title" id="title" value={v.title} required /></label>
          <StatusSelect value={v.status} options={TASK_STATUSES} />
          <label>Tags, comma-separated<input type="text" name="tags" id="tags" value={v.tags} /></label>
        </div>
        <label>Body (markdown)<textarea name="body" id="body">{v.body}</textarea></label>
        <div class="row"><button type="submit">Save task</button><a class="btn ghost" href={`/p/${project.id}/tasks/${enc(t.id)}`}>Cancel</a></div>
      </form>
    </Layout>
  )
}

function MistakeForm({ project, m, v, s }: { project: Project; m: Entry; v: { status: string; tags: string; supersededBy: string; promotedTo: string; body: string }; s: FormState }) {
  return (
    <Layout title={`Edit ${m.id}`} project={project}>
      <h1>Edit mistake <span class="mono">{m.id}</span></h1>
      <form method="post" action={`/p/${project.id}/mistakes/${enc(m.id)}/edit`} class="stack">
        <Notices s={s} />
        <input type="hidden" name="hash" value={hashOf(m.raw)} />
        <div class="row">
          <StatusSelect value={v.status} options={MISTAKE_STATUSES} />
          <label>Tags, comma-separated<input type="text" name="tags" id="tags" value={v.tags} /></label>
          <label>Superseded by (mistake ID)<input type="text" name="superseded_by" id="superseded_by" value={v.supersededBy} /></label>
          <label>Promoted to (where the rule lives now)<input type="text" name="promoted_to" id="promoted_to" value={v.promotedTo} /></label>
        </div>
        <label>Body (markdown)<textarea name="body" id="body">{v.body}</textarea></label>
        <div class="row"><button type="submit">Save mistake</button><a class="btn ghost" href={`/p/${project.id}/mistakes/${enc(m.id)}`}>Cancel</a></div>
      </form>
    </Layout>
  )
}

function MemoryForm({ project, taskId, existing, v, s }: { project: Project; taskId: string; existing?: Entry; v: { agent: string; commit: string; body: string }; s: FormState }) {
  return (
    <Layout title={`Memory ${taskId}`} project={project}>
      <h1>{existing ? 'Edit' : 'Write'} memory for <span class="mono">{taskId}</span></h1>
      <form method="post" action={`/p/${project.id}/memory/${enc(taskId)}/edit`} class="stack">
        <Notices s={s} />
        <input type="hidden" name="hash" value={existing ? hashOf(existing.raw) : ''} />
        <div class="row">
          <label>Written by<input type="text" name="agent" id="agent" value={v.agent} /></label>
          <label>Commit (HEAD when written)<input type="text" name="commit" id="commit" value={v.commit} /></label>
        </div>
        <label>Body (markdown)<textarea name="body" id="body">{v.body}</textarea></label>
        <div class="row"><button type="submit">Save memory</button><a class="btn ghost" href={`/p/${project.id}/tasks/${enc(taskId)}`}>Cancel</a></div>
      </form>
    </Layout>
  )
}

function liveClaimByOther(o: Opened, t: Entry): string | undefined {
  const who = str(t.data.claimed_by)
  if (!who || who === me(o.config)) return undefined
  return claimState(t, o.reg.memory.find((m) => m.id === t.id), o.now) === 'live' ? who : undefined
}

export function editRoutes(app: Hono, deps: Deps): void {
  const today = () => localDate(deps.now())

  app.get('/p/:p/tasks/new', (c) => {
    const o = open(c, deps)
    return page(c, (
      <Layout title="New task" project={o.project}>
        <h1>New task</h1>
        {!o.config.initials && <p class="note">Set your initials on the <a href="/">Projects page</a> first; they go into the task ID.</p>}
        <form method="post" action={`/p/${o.project.id}/tasks`} class="stack">
          <div class="row">
            <label>Title<input type="text" name="title" id="title" required /></label>
            <label>Tags, comma-separated<input type="text" name="tags" id="tags" /></label>
          </div>
          <label>Goal: what done looks like<textarea name="goal" id="goal" style="min-height:120px"></textarea></label>
          <div class="row"><button type="submit">Create task</button><a class="btn ghost" href={`/p/${o.project.id}/tasks`}>Cancel</a></div>
        </form>
      </Layout>
    ))
  })

  app.post('/p/:p/tasks', async (c) => {
    const o = open(c, deps)
    const f = await formOf(c)
    if (!o.config.initials) throw new HTTPException(400, { message: 'Set your initials on the Projects page before creating a task' })
    if (!f('title').trim()) throw new HTTPException(400, { message: 'A task needs a title' })
    const id = createTask(o.root, { title: f('title'), tags: tagList(f('tags')), goal: f('goal'), initials: o.config.initials, today: today() })
    return c.redirect(`/p/${o.project.id}/tasks/${enc(id)}`)
  })

  app.get('/p/:p/tasks/:id/edit', (c) => {
    const o = open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const other = liveClaimByOther(o, t)
    const v = { title: titleOf(t), status: str(t.data.status), tags: list(t.data.tags).join(', '), body: t.body }
    const s = other ? { needsConfirm: `This task is claimed by ${other} and the claim is live. Saving may overwrite work in progress.` } : {}
    return page(c, <TaskForm project={o.project} t={t} v={v} s={s} />)
  })

  app.post('/p/:p/tasks/:id/edit', async (c) => {
    const o = open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const f = await formOf(c)
    const v = { title: f('title'), status: f('status'), tags: f('tags'), body: f('body') }
    const other = liveClaimByOther(o, t)
    if (other && f('confirm') !== '1') {
      const s = { needsConfirm: `This task is claimed by ${other} and the claim is live. Tick the box to save anyway.` }
      return page(c, <TaskForm project={o.project} t={t} v={v} s={s} />, 409)
    }
    try {
      updateTask(o.root, t.id, { title: v.title, status: v.status, tags: tagList(v.tags), body: v.body, expectedHash: f('hash'), today: today() })
    } catch (e) {
      if (!(e instanceof StaleError)) throw e
      const current = { title: titleOf(t), status: str(t.data.status), tags: list(t.data.tags).join(', '), body: t.body }
      const s = { error: 'This file changed on disk after you opened it, so nothing was saved.', unsaved: v.body }
      return page(c, <TaskForm project={o.project} t={t} v={current} s={s} />, 409)
    }
    return c.redirect(`/p/${o.project.id}/tasks/${enc(t.id)}`)
  })

  app.post('/p/:p/tasks/:id/children', async (c) => {
    const o = open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const f = await formOf(c)
    if (!f('title').trim()) throw new HTTPException(400, { message: 'A child task needs a title' })
    addChild(o.root, t.id, f('title'), today())
    return c.redirect(`/p/${o.project.id}/tasks/${enc(t.id)}`)
  })

  app.post('/p/:p/tasks/:id/claim', (c) => {
    const o = open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const other = liveClaimByOther(o, t)
    if (other) throw new HTTPException(409, { message: `${t.id} is claimed by ${other} and the claim is still live` })
    claimTask(o.root, t.id, me(o.config), o.now, today())
    return c.redirect(`/p/${o.project.id}/tasks/${enc(t.id)}`)
  })

  app.post('/p/:p/tasks/:id/release', (c) => {
    const o = open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    releaseTask(o.root, t.id, today())
    return c.redirect(`/p/${o.project.id}/tasks/${enc(t.id)}`)
  })

  app.get('/p/:p/mistakes/new', (c) => {
    const o = open(c, deps)
    const taskId = c.req.query('task') ?? ''
    return page(c, (
      <Layout title="Record a mistake" project={o.project}>
        <h1>Record a mistake</h1>
        {!o.config.initials && <p class="note">Set your initials on the <a href="/">Projects page</a> first; they go into the mistake ID.</p>}
        <form method="post" action={`/p/${o.project.id}/mistakes`} class="stack">
          <div class="row">
            <label>Task
              <select name="task" id="task" required>
                {o.reg.tasks.filter((t) => !t.error).map((t) => <option value={t.id} selected={t.id === taskId}>{t.id} · {titleOf(t)}</option>)}
              </select>
            </label>
            <label>Short summary<input type="text" name="summary" id="summary" required /></label>
            <label>Tags, comma-separated<input type="text" name="tags" id="tags" /></label>
          </div>
          <label>Body (markdown)<textarea name="body" id="body">{MISTAKE_BODY}</textarea></label>
          <div class="row"><button type="submit">Save mistake</button><a class="btn ghost" href={`/p/${o.project.id}/mistakes`}>Cancel</a></div>
        </form>
      </Layout>
    ))
  })

  app.post('/p/:p/mistakes', async (c) => {
    const o = open(c, deps)
    const f = await formOf(c)
    if (!o.config.initials) throw new HTTPException(400, { message: 'Set your initials on the Projects page before recording a mistake' })
    if (!f('summary').trim()) throw new HTTPException(400, { message: 'A mistake needs a short summary' })
    const id = createMistake(o.root, { taskId: f('task'), summary: f('summary'), tags: tagList(f('tags')), body: f('body'), initials: o.config.initials, today: today() })
    return c.redirect(`/p/${o.project.id}/mistakes/${enc(id)}`)
  })

  app.get('/p/:p/mistakes/:id/edit', (c) => {
    const o = open(c, deps)
    const m = find(o.reg.mistakes, c.req.param('id'), 'Mistake')
    const v = { status: str(m.data.status) || 'active', tags: list(m.data.tags).join(', '), supersededBy: str(m.data.superseded_by), promotedTo: str(m.data.promoted_to), body: m.body }
    return page(c, <MistakeForm project={o.project} m={m} v={v} s={{}} />)
  })

  app.post('/p/:p/mistakes/:id/edit', async (c) => {
    const o = open(c, deps)
    const m = find(o.reg.mistakes, c.req.param('id'), 'Mistake')
    const f = await formOf(c)
    try {
      updateMistake(o.root, m.id, { status: f('status'), tags: tagList(f('tags')), supersededBy: f('superseded_by'), promotedTo: f('promoted_to'), body: f('body'), expectedHash: f('hash'), today: today() })
    } catch (e) {
      if (!(e instanceof StaleError)) throw e
      const current = { status: str(m.data.status) || 'active', tags: list(m.data.tags).join(', '), supersededBy: str(m.data.superseded_by), promotedTo: str(m.data.promoted_to), body: m.body }
      const s = { error: 'This file changed on disk after you opened it, so nothing was saved.', unsaved: f('body') }
      return page(c, <MistakeForm project={o.project} m={m} v={current} s={s} />, 409)
    }
    return c.redirect(`/p/${o.project.id}/mistakes/${enc(m.id)}`)
  })

  app.get('/p/:p/memory/:id/edit', (c) => {
    const o = open(c, deps)
    const task = find(o.reg.tasks, c.req.param('id'), 'Task')
    const existing = o.reg.memory.find((m) => m.id === task.id)
    if (existing?.error) throw new HTTPException(400, { message: `${existing.path} is malformed and cannot be edited here: ${existing.error}` })
    const v = existing
      ? { agent: str(existing.data.agent), commit: str(existing.data.commit), body: existing.body }
      : { agent: me(o.config), commit: '', body: MEMORY_BODY }
    return page(c, <MemoryForm project={o.project} taskId={task.id} existing={existing} v={v} s={{}} />)
  })

  app.post('/p/:p/memory/:id/edit', async (c) => {
    const o = open(c, deps)
    const task = find(o.reg.tasks, c.req.param('id'), 'Task')
    const existing = o.reg.memory.find((m) => m.id === task.id)
    const f = await formOf(c)
    try {
      saveMemory(o.root, task.id, { agent: f('agent'), commit: f('commit'), body: f('body'), expectedHash: f('hash'), today: today() })
    } catch (e) {
      if (!(e instanceof StaleError) || !existing) throw e
      const current = { agent: str(existing.data.agent), commit: str(existing.data.commit), body: existing.body }
      const s = { error: 'This file changed on disk after you opened it, so nothing was saved.', unsaved: f('body') }
      return page(c, <MemoryForm project={o.project} taskId={task.id} existing={existing} v={current} s={s} />, 409)
    }
    return c.redirect(`/p/${o.project.id}/memory/${enc(task.id)}`)
  })
}
```

In `app/src/server/app.tsx`, register edit routes before read routes:

```tsx
import { editRoutes } from './edit-routes'
// ...
  projectRoutes(app, deps)
  editRoutes(app, deps)
  readRoutes(app, deps)
```

- [ ] **Step 4: Run every test and the type check**

Run: `npm test && npm run typecheck`
Expected: every test file PASSES, no type errors.

- [ ] **Step 5: Commit**

```bash
git add app/src/server/edit-routes.tsx app/src/server/app.tsx app/test/server-edit.test.ts
git commit -m "Add create and edit forms with stale-edit and claim checks"
```

---

### Task 11: Run it for real, document it

**Files:**
- Create: `app/README.md`
- Modify: `README.md` (Contents and Roadmap), `AGENTS.md` (only if a command in it turned out wrong)

**Interfaces:**
- Consumes: the finished app.

- [ ] **Step 1: Start the app against this repo's own register**

Run from `app/`: `AGENT_REGISTER_HOME="$(mktemp -d)" PORT=4747 npm start` (in the background).

Then, with `curl`, sending `Origin: http://localhost:4747` on POSTs:

1. `POST /settings` with `initials=sz&name=salman`.
2. `POST /projects` with `name=agent-register&path=<absolute path of this repo>`; expect a 302 to `/p/agent-register`.
3. `GET /p/agent-register`, `/tasks`, `/tasks/T-20261003-sz-1`, `/memory/T-20261003-sz-1`, `/artifacts`, `/health`, `/search?q=Hono`; expect 200 for each and the task title "Register viewer app" on the task page.
4. Read the health page output. Fix any warning that is a real problem in this repo's `.register/` (for example a missing index line). Any warning caused by a bug in the app is a bug: write a failing test in the owning task's test file, then fix it.

Stop the server afterwards.

- [ ] **Step 2: Write `app/README.md`**

```markdown
# Agent Register viewer

A local web app for browsing and editing a project's `.register/` folder.

## Run it

    cd app
    npm install
    npm start

Open http://localhost:4747. Set `PORT` to use another port.

## Use it

1. Under **You**, enter your initials. They go into new task and mistake IDs.
2. Under **Add a project**, give a name and the path to a project folder. If the
   folder has no `.register/`, the app offers to create one.
3. Open the project to see its tasks, memory, mistakes, artifacts and health
   warnings. Nothing is imported or copied: every page reads the files as they
   are on disk, so a refresh shows what agents last wrote.

The project list is saved in `~/.agent-register/projects.json`. Removing a
project only removes it from that list.

## What editing does

Saving a task, mistake or memory file writes that file and updates only its own
line in the folder's `index`. A save is refused if the file changed on disk
after you opened it. Nothing can be deleted from the app: set a task to
`dropped` or a mistake to `superseded` instead.

## Safety

The server listens on `127.0.0.1` only, reads and writes only inside each
project's `.register/`, sends no JavaScript to the browser, and rejects form
posts from other origins.

## Develop

    npm test
    npm run typecheck

`src/core/` has no web code and can be reused by a CLI.
```

- [ ] **Step 3: Update the root `README.md`**

In **Contents**, add after the `examples/AGENTS.md` line:

```markdown
- [`app/`](app/): a local viewer for browsing and editing a register
```

In **Roadmap**, add as item 2 and renumber the CLI and tracker to 3 and 4:

```markdown
2. **Viewer** ([`app/`](app/)): a local web app that lists, searches and edits a
   project's register and flags expired claims, broken links and stale memory.
```

- [ ] **Step 4: Run everything once more**

Run: `npm test && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit and close out the register task**

```bash
git add app/README.md README.md
git commit -m "Document the register viewer"
```

Then in `.register/` (not committed): set `tasks/T-20261003-sz-1-register-viewer-app.md` to `status: done`, clear `claimed_by` and `claimed_at`, finish `memory/T-20261003-sz-1.md` with the final `commit`, add a mistake file for anything that went wrong, and update this task's lines in each index.
