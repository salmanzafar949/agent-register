# Formats

## IDs

| Kind | Format | Example |
| --- | --- | --- |
| Task | `T-<YYYYMMDD>-<initials>-<n>` | `T-20261001-sz-1` |
| Child task | `<parent id>.<n>` | `T-20261001-sz-1.1` |
| Mistake | `M-<YYYYMMDD>-<initials>-<n>` | `M-20260928-ak-1` |

`<initials>` come from AGENTS.md. `<n>` is one more than the highest number in the
index for the same date and initials, starting at 1. File names are
`<id>-<slug>.md` with a short kebab-case slug.

## Index line

One line per entry in each folder's `index`. No field contains `|` or a line break.

```
- <id> | <title> | <status> | <last updated> | <path>
```

| Index | title | status |
| --- | --- | --- |
| `tasks/index` | the task title | the status; add `(<agent>/<initials>)` while claimed |
| `memory/index` | the task title | the agent that last wrote it |
| `artifacts/index` | the file name | the file type |
| `mistakes/index` | the rule in one sentence | the status, then the tags: `active [auth, e2e]` |

```
- T-20261001-sz-1 | Flaky e2e login test | in progress (codex/sz) | 2026-10-01 | tasks/T-20261001-sz-1-e2e-flaky-login.md
- M-20260928-ak-1 | Refresh the token before every e2e login, not once per suite | active [auth, e2e] | 2026-09-28 | mistakes/M-20260928-ak-1-token-expiry.md
```

## Task: `tasks/<id>-<slug>.md`

```markdown
---
id: T-20261001-sz-1
title: Flaky e2e login test
status: in progress        # open | in progress | blocked | done | dropped
claimed_by: codex/sz       # <agent>/<initials>; empty when unclaimed
claimed_at: 2026-10-01T09:12:00Z
tags: [e2e, auth]
updated: 2026-10-01
memory: memory/T-20261001-sz-1.md
artifacts: [artifacts/T-20261001-sz-1/retry-report.md]
mistakes: []
---
## Goal
What done looks like.

## Children
### T-20261001-sz-1.1 — retry wrapper
```

## Memory: `memory/<task id>.md`

```markdown
---
task: T-20261001-sz-1
agent: claude-code
updated: 2026-10-01
commit: 3f2a9c1
phase: build                # only when the project uses the work loop
---
## Done
## Decisions
## Files touched
## Next step
```

## Mistake: `mistakes/<id>-<slug>.md`

```markdown
---
id: M-20260928-ak-1
task: T-20260928-ak-1
tags: [auth]
date: 2026-09-28
status: active              # active | superseded | promoted
superseded_by:              # mistake id, when superseded
promoted_to:                # where the rule now lives: AGENTS.md, a test, a lint rule
---
## What happened
## How it was caught
## Root cause
## Fix
## Rule for next time
```
