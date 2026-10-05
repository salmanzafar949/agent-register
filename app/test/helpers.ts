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
