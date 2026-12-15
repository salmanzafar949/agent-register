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
| 2 | Not indexed | A file in `tasks/`, `memory/`, `mistakes/`, `learnings/` or `sprints/`, or under `artifacts/`, has no line in that folder's `index`. A subtask's file needs its own line in `tasks/index`. |
| 3 | Index out of date | An index line's title, status or date differs from the file. For status, compare the word before any `(...)` or `[...]`. Open every indexed file to compare; do not trust the line. |
| 4 | Duplicate ID | Two files, or two index lines, carry the same ID. |
| 5 | Malformed file | Front matter does not open and close with `---`, does not parse, or lacks a required field. Required: task `id title status tags updated`; memory `task agent updated`, and `commit` when the project is in Git; mistake `id task tags date status`; learning `id task tags date`; sprint `id name start end status`. |
| 6 | Expired claim | `claimed_by` is set and the latest of `claimed_at`, the task's `updated` and its memory's `updated` is more than 4 hours ago (or the limit set in AGENTS.md). |
| 7 | Broken link | A path in a task's `artifacts` or `mistakes` does not exist; a task that is `in review` or `done` names a `memory` file that does not exist; a mistake's `task` or `superseded_by`, or a memory's `task`, names an ID with no file; a path in a task's `learnings` does not exist; a learning's `task`, or an ID in its `supersedes`, names nothing that exists; a task's `parent` names no existing task; a task's `sprint` names no existing sprint. |
| 8 | One-way link | A mistake names a task whose `mistakes` list does not include it. |
| 9 | Stale memory | The memory's `commit` is not in the repository (`git cat-file -e <commit>^{commit}` fails) or is more than 20 commits behind (`git rev-list --count <commit>..HEAD`). Pass a value to git only if it is 7 to 40 hex characters; otherwise report it as unknown. Skip this check outside a Git repository, and skip it for a memory whose task is `done` or `dropped`. |
| 10 | Empty rule | An `active` mistake has nothing under "Rule for next time". |
| 11 | Two active sprints | More than one sprint file has `status: active`. |
| 12 | Parent done early | A task is `done` while a task whose `parent` names it is `open`, `in progress`, `in review` or `blocked`. |
| 13 | Supersede not in the index | A learning with IDs in `supersedes` has an index line that does not end its status with `supersedes <those ids>`. |
| 14 | One-way learning link | A learning names a task whose `learnings` list does not include it. |
| 15 | Topic not listed | A learning's first tag has no line under `## Topics` in `.register/index`, or a topic line there matches no learning's first tag. Skip this check when there is no `.register/index`. |
| 16 | Doc and task disagree | Only when `docs/product/` exists. A feature page lists a task in `tasks` whose `docs` does not include the page, or a task lists a page in `docs` that does not exist or does not list the task. A task ID in `tasks` that names no task. |
| 17 | Feature graph out of date | Only when `docs/product/` exists. A `depends_on` names a feature with no page; or the feature list or the mermaid graph in `docs/product/index.md` does not match the pages whose status is not `removed` (a feature or an arrow is missing, or one is there that no page gives). |
| 18 | Malformed feature page | A file in `docs/product/features/` whose front matter does not parse, lacks `feature`, `title` or `status`, whose `feature` is not its file name, or that has no "What it does" section. |
| 19 | Malformed log line | Only when `.register/log` exists. Its first two lines are not the header (`# One line per small change...` and `# - date \| what was done \| who \| commit \| entries`); or a line starting with `- ` does not have five fields; or an ID in its last field names no mistake or learning. Report it. Never rewrite the log. |

## Not problems

Do not report any of these:

- No `.register/log`, or a log holding only its two header lines. It is optional.
- Log lines that are not in date order.
- A mistake or a learning with `task: log`. It was written by a small change,
  which has no task: checks 7, 8 and 14 do not apply to its `task`.

- The status field of `memory/index` holding an agent name, or of
  `artifacts/index` holding a file type. That is the format.
- A task that is `open`, `in progress`, `blocked` or `dropped` whose memory file does not exist yet.
- No `memory/index` line for a task that has no memory file.
- IDs with other people's initials.
- A `### <child id> — <title>` heading under `## Children` with no file of its
  own. That is an inline child.
- A subtask with no memory file of its own, whose `memory` field names its
  parent's memory file.
- A subtask that is not `blocked` while its parent is. The parent's block is
  never written into its subtasks.
- No `sprints/` folder, or no `history/` folder. Both are optional.
- A project that is not in Git: an empty `commit` in a memory file is right, and
  check 9 is skipped. A project that is not code has no tests or build to find.
- No `docs/product/` folder, a task with no `docs` or `refs` field, or a `refs`
  entry you cannot look up: the register never calls a board.
- Anything in `templates/`. It holds copies of the file formats for agents to
  copy, and is not register content: its files are not unindexed or malformed.
- An index whose header line reads `# id | title | ...` without the dash. That is
  the older header.
- No `learnings/` folder, no `.register/index`, a task with no `learnings` field,
  or a learning with no `status` field. All four are the format.
- A superseded learning whose file does not say so, or whose index line still says
  `active`. Only the newer learning's `supersedes`, and the `supersedes <id>` on
  its index line, record it; changing the old line is allowed, not required.
- A learning's `supersedes` naming a learning its author has since deleted is a
  broken link (check 7): report it, and leave both files alone.
- Names that belong to a sync client: files and folders whose name starts with a
  dot, at any depth (`.link.json`, `.conflicts/`), and the root file
  `SYNC-NOTES.md`. They are not register content, so they are not unindexed,
  malformed or broken links. Do not open `.conflicts/` as a task or a mistake.
- No `index` in `history/`, and no index line for a history file.
- A task with no `priority`, `sprint` or `parent`, or with any of them empty.
- Thin or placeholder wording in a file.
- `claimed_by` without initials, or a mistakes index line with a title instead of
  a rule. These are the older format; mention it once at the end, not per line.

## In a project linked to a server

If `.register/.link.json` exists, the server writes the index files and `history/`.
A finding about an index line or a history file there is fixed by syncing
(`register sync`, or the project's Sync command), not by editing the file: a hand
edit is replaced at the next sync. Check again after syncing, and report only what
is still wrong.

If `.register/SYNC-NOTES.md` is there, read it and mention it in the report: it
says the server refused something, and the user or the agent that wrote it still
has to act. Do not delete it; deleting it says it has been read.

An expired claim in a linked project is judged from the server's times, so run a
sync before you report one.

## Report

One line per finding, grouped by check, then a count:

```
3 Index out of date | T-20260928-sz-1 | index says done, file says in progress
6 Expired claim | T-20260928-sz-1 | cursor, claimed 2026-09-28T10:00Z
...
9 findings across 6 checks. Checks with nothing to report: 4, 8, 11, 12.
```

Name the checks that found nothing, so the reader knows they were run.

## Fixing, when asked

- Rebuild the feature list and the graph in `docs/product/index.md` from the
  feature pages. Do not change a feature page's text to fix a finding: say what is
  wrong and let its task's owner write it.
- Fix an index line from its file; the file is the source of truth. This includes
  a missing learnings line, a missing `supersedes <id>` on a learning's own index
  line, and the topic lines in `.register/index`.
- Never edit a learning to mark it superseded, and never edit a learning whose
  initials are not the user's.
- Never delete a file. A task that should not exist becomes `dropped`; a mistake
  becomes `superseded`.
- Never rewrite or reorder index lines you are not fixing.
- Never edit, reorder or remove lines in `history/`.
- In a linked project, fix index and history findings by syncing, not by hand.
- A duplicate ID, a malformed file, an expired claim, two active sprints or a
  parent done early needs the user's decision.
  Say what the options are and wait.
