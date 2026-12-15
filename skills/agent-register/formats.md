# Formats

## IDs

| Kind | Format | Example |
| --- | --- | --- |
| Task | `T-<YYYYMMDD>-<initials>-<n>` | `T-20261001-sz-1` |
| Child task | `<parent id>.<n>` | `T-20261001-sz-1.1` |
| Mistake | `M-<YYYYMMDD>-<initials>-<n>` | `M-20260928-ak-1` |
| Learning | `L-<YYYYMMDD>-<initials>-<n>` | `L-20261206-sz-1` |
| Sprint | `S-<YYYYMMDD>-<n>` | `S-20261006-1` |

`<initials>` come from AGENTS.md (with a server, the code the server gave the person). `<n>` is one more than the highest number in the
index for the same date and initials, starting at 1. A child's `<n>` counts the
children of its parent; a child has no children of its own. A sprint's date is
the day it starts and its `<n>` counts the sprints starting that day. File names
are `<id>-<slug>.md` with a short kebab-case slug.

## Index line

One line per entry in each folder's `index`. `history/` has no index. No field contains `|` or a line break.

```
- <id> | <title> | <status> | <last updated> | <path>
```

| Index | title | status |
| --- | --- | --- |
| `tasks/index` | the task title | the status; add `(<agent>/<initials>)` while claimed |
| `memory/index` | the task title | the agent that last wrote it |
| `artifacts/index` | the file name | the file type |
| `mistakes/index` | the rule in one sentence | the status, then the tags: `active [auth, e2e]` |
| `learnings/index` | the learning in one sentence | `active` or `superseded`, then the tags, then `supersedes <ids>` on a line that replaces others |
| `sprints/index` | the sprint name | `planned`, `active` or `closed` |

```
- T-20261001-sz-1 | Flaky e2e login test | in progress (codex/sz) | 2026-10-01 | tasks/T-20261001-sz-1-e2e-flaky-login.md
- M-20260928-ak-1 | Refresh the token before every e2e login, not once per suite | active [auth, e2e] | 2026-09-28 | mistakes/M-20260928-ak-1-token-expiry.md
- L-20261210-ak-1 | Access tokens rotate every 15 minutes since the December change | active [auth, tokens] supersedes L-20261206-sz-1 | 2026-12-10 | learnings/L-20261210-ak-1-tokens-rotate-15-min.md
```

## Task: `tasks/<id>-<slug>.md`

```markdown
---
id: T-20261001-sz-1
title: Flaky e2e login test
status: in progress        # open | in progress | in review | blocked | done | dropped
claimed_by: codex/sz       # <agent>/<initials>; empty when unclaimed
claimed_at: 2026-10-01T09:12:00Z
tags: [e2e, auth]
updated: 2026-10-01
priority: high             # optional: high | normal | low; none means normal
sprint: S-20261006-1       # optional; none means backlog
memory: memory/T-20261001-sz-1.md
artifacts: [artifacts/T-20261001-sz-1/retry-report.md]
mistakes: []
learnings: []              # optional: paths of the learnings this task produced
refs: [SHOP-123]           # optional: ids of this work on the team's board (task, bug, sprint)
docs: []                   # optional: product documentation pages this task changed
---
## Goal
What done looks like.

## Children
### T-20261001-sz-1.1 — retry wrapper
```

`in review` means the work is finished and waiting to be checked.

## Subtask: `tasks/<parent id>.<n>-<slug>.md`

A child is always one line under the parent's `## Children`:
`### <child id> — <title>`. That line alone is an inline child, with no status or
claim of its own. Give the child a file as well when it needs its own status and
claim, for example so another agent can work on it:

```markdown
---
id: T-20261001-sz-1.1
title: retry wrapper
parent: T-20261001-sz-1
status: open
claimed_by:
claimed_at:
tags: [e2e, auth]
updated: 2026-10-01
memory: memory/T-20261001-sz-1.md
artifacts: []
mistakes: []
---
## Goal
What done looks like.
```

- It has its own line in `tasks/index`; its heading stays in the parent.
- Its notes go in the parent's memory file, unless it has its own
  `memory/<child id>.md`. The `memory` field names whichever file is used.
- A mistake may link to the subtask or to its parent.
- The parent cannot be `done` while a subtask with a file is `open`,
  `in progress`, `in review` or `blocked`.
- While the parent is `blocked`, every unfinished subtask counts as blocked and
  must not be claimed. Do not write `blocked` into the subtasks: each keeps its
  own status in its file, and is back at it when the parent is unblocked. A
  blocked subtask blocks only itself.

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
## Learned
## Files touched
## Next step
```

"Learned" holds each fact about the project that outlives this task, as a link
to its learning file, or the word `none`.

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

A mistake written by a small change has `task: log`: there is no task file.

## Learning: `learnings/<id>-<slug>.md`

Optional. One thing that is true about the project. Only its author (the same
initials as in the ID) edits it; anyone else writes a new one that supersedes it.
See [learnings.md](learnings.md).

```markdown
---
id: L-20261206-sz-1
task: T-20261206-sz-1        # the task that taught it; always your own task
tags: [auth, tokens]         # the first tag is the topic
date: 2026-12-06             # the day it was last changed
supersedes: []               # ids of learnings this one replaces
related: []                  # paths of mistakes and other learnings
---
## What is true
Access tokens rotate every hour, so a job longer than that must refresh.

## How we know
## See also
- [Token expiry mistake](../mistakes/M-20260928-ak-1-token-expiry.md)
```

There is no `status` field. A learning is superseded when another learning names
it in `supersedes`; the old file is never edited to say so.

A learning written by a small change has `task: log`, and its ID goes in the
log line.

## Log: `.register/log`

One line per small change, added at the end. Change no other line. If the file
is missing, create it with the two header lines.

```
# One line per small change, newest last. Add yours at the end; change no other line.
# - date | what was done | who | commit | entries
- 2026-12-15 | Norway (NO) is charged 25% tax | claude-code/sz | 3f2a91c | none
```

`who` is `<agent>/<initials>`. `commit` is HEAD after your last commit, `-` when
the project is not in Git, or the HEAD you worked on followed by ` not committed`
when your tool refuses to commit. `entries` is the IDs of the mistakes and
learnings you wrote, or `none`.

## Contents page: `.register/index`

Optional. Links to each folder's index, then one line per topic under
`## Topics`, holding only the tag. A topic is the first tag of a learning. Add a
line when you first use a new topic; change no other line.

```markdown
## Topics
- auth
- deploy
```

## Sprint: `sprints/<id>-<slug>.md`

Optional. A task joins a sprint by naming it in its `sprint` field. At most one
sprint is `active`.

```markdown
---
id: S-20261006-1
name: Board foundations
start: 2026-10-06
end: 2026-10-19
status: active              # planned | active | closed
---
## Goal
What the sprint is for.
```

## History: `history/<task id>.ndjson`

A log of every change to a task, one JSON object per line with `id`, `at`,
`actor`, `type`, `task` and `data`. Tools write it. You never need to write it and
must not edit it; you may read it to see how a task got to where it is.

## Product documentation: `docs/product/`

Only in a project whose AGENTS.md has a "Product documentation" section. The
pages are in the repository, not in `.register/`. The format and the writing
rules are in the register-docs skill. A task lists the pages it changed in `docs`,
and the memory file has a `## Docs` section that names them, or says `none`.

## Names that are not register content

Inside `.register/`, a sync client with a server keeps files and folders whose
names start with a dot (`.link.json`, `.conflicts/`) and a root file
`SYNC-NOTES.md`. They have no format here: they get no index line, and nothing
checks them. `SYNC-NOTES.md` is the one to read: it says what the server refused.
See [team.md](team.md).

With a server, the index files and `history/` are written by the server; the
formats above still describe them exactly.
