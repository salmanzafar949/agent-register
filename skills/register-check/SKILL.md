---
name: register-check
description: Use when asked to check, audit, validate, lint or repair a project's .register/ folder, when its indexes look out of step with its files, when a task, memory or mistake link is broken, or when a register has not been checked for a while.
---

# Checking a register

Run every check below, in order, over the whole of `.register/`. Report only what
these checks find. Change nothing unless the user asks you to fix it.

## Checks

| # | Name | Report when |
| --- | --- | --- |
| 1 | Missing file | An index line's path does not exist. |
| 2 | Not indexed | A file in `tasks/`, `memory/`, `mistakes/` or under `artifacts/` has no line in that folder's `index`. |
| 3 | Index out of date | An index line's title, status or date differs from the file. For status, compare the word before any `(...)` or `[...]`. Open every indexed file to compare; do not trust the line. |
| 4 | Duplicate ID | Two files, or two index lines, carry the same ID. |
| 5 | Malformed file | Front matter does not open and close with `---`, does not parse, or lacks a required field. Required: task `id title status tags updated`; memory `task agent updated commit`; mistake `id task tags date status`. |
| 6 | Expired claim | `claimed_by` is set and the latest of `claimed_at`, the task's `updated` and its memory's `updated` is more than 4 hours ago (or the limit set in AGENTS.md). |
| 7 | Broken link | A path in a task's `artifacts` or `mistakes` does not exist; a task that has left `open` names a `memory` file that does not exist; a mistake's `task` or `superseded_by`, or a memory's `task`, names an ID with no file. |
| 8 | One-way link | A mistake names a task whose `mistakes` list does not include it. |
| 9 | Stale memory | The memory's `commit` is not in the repository (`git cat-file -e <commit>^{commit}` fails) or is more than 20 commits behind (`git rev-list --count <commit>..HEAD`). Pass a value to git only if it is 7 to 40 hex characters; otherwise report it as unknown. Skip this check outside a Git repository. |
| 10 | Empty rule | An `active` mistake has nothing under "Rule for next time". |

## Not problems

Do not report any of these:

- The status field of `memory/index` holding an agent name, or of
  `artifacts/index` holding a file type. That is the format.
- A task still `open` whose memory file does not exist yet.
- No `memory/index` line for a task that has no memory file.
- IDs with other people's initials.
- Thin or placeholder wording in a file.
- `claimed_by` without initials, or a mistakes index line with a title instead of
  a rule. These are the older format; mention it once at the end, not per line.

## Report

One line per finding, grouped by check, then a count:

```
3 Index out of date | T-20260928-sz-1 | index says done, file says in progress
6 Expired claim | T-20260928-sz-1 | cursor, claimed 2026-09-28T10:00Z
...
9 findings across 6 checks. Checks with nothing to report: 4, 8.
```

Name the checks that found nothing, so the reader knows they were run.

## Fixing, when asked

- Fix an index line from its file; the file is the source of truth.
- Never delete a file. A task that should not exist becomes `dropped`; a mistake
  becomes `superseded`.
- Never rewrite or reorder index lines you are not fixing.
- A duplicate ID, a malformed file or an expired claim needs the user's decision.
  Say what the options are and wait.
