# Agent Register — Specification

Version 0.3 · 2026-10-06

Agent Register gives every project a register in plain files that any agent can read:
**tasks** (what to do), **artifacts** (what was produced), **memory** (what happened)
and **mistakes** (what not to repeat). Two more folders are optional: **sprints**
(which tasks are planned for when) and **history** (every change to a task, written
by tools). `AGENTS.md` says how to work; `.register/` holds everything else.

The words MUST, SHOULD and MAY are used as in RFC 2119.

## 1. Layout

```
project/
├── AGENTS.md              # how to work (in Git, 50–120 lines)
├── CLAUDE.md              # same block, or a line importing AGENTS.md
└── .register/
    ├── tasks/
    │   ├── index
    │   ├── T-20261001-sz-1-e2e-flaky-login.md
    │   └── T-20261001-sz-1.1-retry-wrapper.md      # a subtask
    ├── artifacts/
    │   ├── index
    │   └── T-20261001-sz-1/retry-report.md
    ├── memory/
    │   ├── index
    │   └── T-20261001-sz-1.md
    ├── mistakes/
    │   ├── index
    │   └── M-20260928-ak-1-token-expiry.md
    ├── sprints/                                    # optional
    │   ├── index
    │   └── S-20261006-1-board-foundations.md
    └── history/                                    # optional, written by tools
        └── T-20261001-sz-1.ndjson
```

`AGENTS.md` changes rarely and holds no history. Everything that changes lives in
`.register/`.

A register without `sprints/` or `history/` is complete and valid. Every register
written for an earlier version of this specification is still valid.

## 2. Storage

- **Default:** `.register/` is git-ignored and lives on the developer's machine.
  Teams sync it to shared storage (Azure Blob, Google Drive, OneDrive, S3) with a
  CLI they already use, such as `az`, `rclone` or `gsutil`.
- **Alternative:** commit `.register/` to Git. You get history, diffs and merge
  conflict resolution, at the cost of register changes appearing in pull requests.
  Do not commit it if it may hold secrets or personal data.

Whichever you choose, write the sync command into the AGENTS.md block (section 8).

## 3. IDs

IDs MUST NOT depend on reading a shared counter, so parallel agents do not collide.

| Kind | Format | Example |
| --- | --- | --- |
| Task | `T-<YYYYMMDD>-<initials>-<n>` | `T-20261001-sz-1` |
| Child task | `<parent id>.<n>` | `T-20261001-sz-1.1` |
| Mistake | `M-<YYYYMMDD>-<initials>-<n>` | `M-20260928-ak-1` |
| Sprint | `S-<YYYYMMDD>-<n>` | `S-20261006-1` |

- `<initials>` identifies the person the agent works for, lowercase.
- `<n>` starts at 1 and counts that person's IDs of that kind on that day. Pick the
  next number after the highest one in the index with the same prefix.
- A child's `<n>` starts at 1 and counts the children of that parent. A child has
  no children of its own: more work on a child is another child of the same
  parent.
- A sprint's date is the day it starts, as planned when the sprint is created,
  and its `<n>` counts the sprints starting that day. The ID does not change if
  the dates do.
- File names are `<id>-<slug>.md`, with a short kebab-case slug.
- Every file carries its task ID, so an agent can follow a mistake to its task to
  its artifacts.

## 4. Indexes

`tasks/`, `artifacts/`, `memory/`, `mistakes/` and `sprints/` each have one `index`
file: one line per entry, never details. `history/` has no index.

```
- T-20260928-ak-1 | auth token refresh | done | 2026-09-28 | tasks/T-20260928-ak-1-auth-refresh.md
- T-20261001-sz-1 | flaky e2e login test | in progress (codex/sz) | 2026-10-01 | tasks/T-20261001-sz-1-e2e-flaky-login.md
```

Fields: `id | title | status | last updated | path`. A field never contains `|` or
a line break. The memory and artifacts indexes use the same shape; the status field
holds the agent or the artifact type. A subtask that has its own file has its own
line in `tasks/index`. The sprints index uses the same shape too: the title field
holds the sprint's name, the status field holds `planned`, `active` or `closed`,
and the date is the day the sprint file was last changed.

```
- T-20261001-sz-1.1 | retry wrapper | open | 2026-10-01 | tasks/T-20261001-sz-1.1-retry-wrapper.md
- S-20261006-1 | Board foundations | active | 2026-10-06 | sprints/S-20261006-1-board-foundations.md
```

The mistakes index carries enough for an agent to act without opening the file. Its
title field holds the rule in one sentence, and its status field holds the status
followed by the tags:

```
- M-20260928-ak-1 | Refresh the token before every e2e login, not once per suite | active [auth, e2e] | 2026-09-28 | mistakes/M-20260928-ak-1-token-expiry.md
```

An agent MUST edit only the lines of its own task and MUST NOT rewrite or reorder
other lines. The task index is the first file an agent reads.

## 5. Files

Templates are in [`templates/`](templates/).

### Task — `tasks/<id>-<slug>.md`

```markdown
---
id: T-20261001-sz-1
title: Flaky e2e login test
status: in progress        # open | in progress | in review | blocked | done | dropped
claimed_by: codex/sz       # <agent>/<initials>; empty when unclaimed
claimed_at: 2026-10-01T09:12:00Z
tags: [e2e, auth]
updated: 2026-10-01
priority: high             # optional: high | normal | low
sprint: S-20261006-1       # optional: the sprint this task is in
memory: memory/T-20261001-sz-1.md
artifacts: [artifacts/T-20261001-sz-1/retry-report.md]
mistakes: []
---
## Goal
What done looks like.
## Children
### T-20261001-sz-1.1 — retry wrapper
```

- **status** is one of `open`, `in progress`, `in review`, `blocked`, `done` and
  `dropped`. `in review` means the work is finished and waiting to be checked; it
  comes between `in progress` and `done`.
- **priority** is optional. A task without it has priority `normal`.
- **sprint** is optional. A task without it is in the backlog (see Sprint below).

Follow-up work is added under **Children**. It never becomes a new task.

### Subtask — `tasks/<parent id>.<n>-<slug>.md`

Each child is listed in its parent's `## Children` section as one line,
`### <child id> — <title>`. A child takes one of two forms:

- **Inline.** The heading is all there is. The child has no file, no status and no
  claim of its own; it is a note of work that belongs to the parent.
- **With a file.** The child also has its own task file, and is then a subtask: a
  task in its own right that can be claimed and worked on separately, so two
  agents can work on two subtasks of one task at the same time.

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

A subtask's file has the same front matter as a task, plus `parent`, which holds
the parent's ID. It has its own status, its own claim and its own line in
`tasks/index`, and its heading stays in the parent's `## Children`. Everything in
this specification that applies to a task applies to a subtask, with these
additions:

- **Memory.** A subtask MAY have its own memory file, `memory/<child id>.md`. If it
  has none, its notes go in the parent's memory file. Its `memory` field names
  whichever file holds its notes.
- **Mistakes.** A mistake MAY link to a subtask or to its parent.
- **Done.** A parent MUST NOT be `done` while a subtask of it is `open`,
  `in progress`, `in review` or `blocked`. Finish or drop the subtask first.
  Inline children have no status and do not hold a parent back.
- **A blocked parent blocks all its subtasks.** This is worked out by whoever reads
  the register and is never written: each subtask keeps its own status in its
  file. While the parent is `blocked`, every subtask of it that is `open`,
  `in progress` or `in review` is treated as blocked and MUST NOT be claimed.
  When the parent stops being blocked, each subtask is back at the status in its
  file, with nothing to undo.
- **A blocked subtask blocks only itself.** Its parent keeps its status and the
  other subtasks stay available.

### Memory — `memory/<task id>.md`

```markdown
---
task: T-20261001-sz-1
agent: claude-code
updated: 2026-10-01
commit: 3f2a9c1             # HEAD when this memory was last written
phase: build                # optional; set by the work loop (section 8)
---
## Done
## Decisions
## Files touched
## Next step
```

If the code has moved well past `commit`, treat the memory as possibly stale and
check it against the code before relying on it. This does not apply to a task that
is `done` or `dropped`: its memory is a record, and it is expected to fall behind
HEAD.

A task names its memory file from the start, but the file is expected to exist only
once the task is `in review` or `done`. Before that it may not have been written yet.

### Mistake — `mistakes/<id>-<slug>.md`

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

The first sentence under "Rule for next time" MUST make sense on its own, because it
is the sentence copied into the index line. Write it as an instruction the next
agent can follow without knowing the story.

- **active:** agents load it and follow its rule.
- **superseded:** a newer mistake replaces it. Agents skip it.
- **promoted:** the rule now lives in AGENTS.md, a test or a lint rule, so agents
  no longer need to load it. This is the best outcome: a rule a machine enforces
  cannot be forgotten.

### Artifacts — `artifacts/<task id>/`

Anything a task produces: reports, generated files, outputs. List each one in the
task's `artifacts` field and in `artifacts/index`.

### Sprint — `sprints/<id>-<slug>.md`

A sprint is a named period of time with a goal. Sprints are optional.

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

- A task joins a sprint by naming it in its `sprint` field. A task with no
  `sprint` is in the backlog. The sprint file does not list its tasks.
- At most one sprint is `active` at a time.
- Each sprint has one line in `sprints/index` (section 4).

### History — `history/<task id>.ndjson`

A task's history is the list of changes made to it, oldest first. The file is
append-only: one JSON object per line, never edited and never reordered. A subtask
with a file has its own history file.

```
{"id":"1","at":"2026-10-01T09:00:02Z","actor":"salman/sz","type":"created","task":"T-20261001-sz-1","data":{"title":"Flaky e2e login test"}}
{"id":"2","at":"2026-10-01T09:12:00Z","actor":"codex/sz","type":"claimed","task":"T-20261001-sz-1","data":{"by":"codex/sz"}}
{"id":"3","at":"2026-10-01T09:12:00Z","actor":"codex/sz","type":"changed","task":"T-20261001-sz-1","data":{"field":"status","from":"open","to":"in progress"}}
```

| Key | Holds |
| --- | --- |
| `id` | A string that is unique within the file. Tools write a counter (`"1"`, `"2"`, ...), so each line's `id`, read as a number, is greater than the one before. |
| `at` | When the change was recorded, as a UTC ISO 8601 time. |
| `actor` | Who made the change, written like `claimed_by` (`<agent>/<initials>`), or `unknown`. |
| `type` | One of the types below. |
| `task` | The task's ID. |
| `data` | An object with the details; its keys depend on the type. |

| Type | Meaning | `data` |
| --- | --- | --- |
| `created` | The task was created. | `title`, and `parent` for a subtask |
| `changed` | One front-matter field changed, or the body did. One event per field. `updated`, the claim fields, `sprint` and `mistakes` have their own types or are left out. | `field`, `from`, `to`; or `body: true` |
| `claimed` | The task was claimed. | `by`, and `from` when the claim was taken over |
| `released` | The claim was emptied. | `by`: who held it |
| `memory` | The task's memory file was written. | `path` |
| `mistake` | A mistake linked to the task was added or edited. | `mistake`: its ID; `status`; `edited: true` when it was not new |
| `child` | A child was added to the task. | `child`: the child's ID |
| `sprint` | The task moved between sprints or the backlog. | `from`, `to`: sprint IDs, empty for the backlog |

**History is written by tools, not by agents.** A tool that works on the register,
such as the board in [`app/`](app/), appends an event for each change it makes and
for each change it finds that an agent made directly in the files. An agent never
needs to write history and MUST NOT edit or remove lines from it. An agent MAY
read it. A register with no `history/` folder, or with gaps in it, is valid: the
task, memory and mistake files are the record, and history is a log of how they
got there.

## 6. Claims

- An agent claims a task by setting `claimed_by` to `<agent>/<initials>` (the tool
  and the person it works for, for example `codex/sz`) and `claimed_at` to the
  current UTC time.
- A live claim with your own agent name and initials is an earlier session of
  yours. Continue it and refresh `claimed_at`.
- A claim expires after **4 hours** without an update to the task or its memory.
  Teams MAY set a different limit in the AGENTS.md block.
- If the claim is live and held by someone else, the agent MUST stop and ask.
- A subtask whose parent is `blocked` MUST NOT be claimed (section 5, Subtask).
- If the claim has expired, the agent MAY take it over, and MUST say so in the
  task's memory file.
- On finishing, the agent empties `claimed_by` and `claimed_at`. The fields stay in
  the file.

## 7. The agent loop

The loop applies to any request that changes files or produces something someone
will use. A question or a discussion is not a task and needs no register entry.

1. **Fetch.** Sync `.register/` from shared storage, if used.
2. **Find the task.** Read `tasks/index`. Open the task if it exists; otherwise
   create it with a new ID and add its index line. Claim it.
3. **Load context.** Read the task's memory file. Read `mistakes/index` and follow
   the rule on every **active** line whose tags match the task. Open the mistake
   file when the one-line rule is not enough to act on.
4. **Work.** Save outputs under `artifacts/<task id>/`.
5. **Checkpoint.** At each milestone (a fix landed, a decision made, before a long
   step), update the memory file and the task's `updated` date. This refreshes the
   claim and means a crashed session still leaves a handoff. A line or two is
   enough at a milestone. **Before context is lost** (the tool is about to compact
   the conversation, or the session is ending), write a full checkpoint instead:
   everything the next session needs that is not yet in the memory file. After a
   compaction, re-read the memory file before continuing.
6. **Write back.** At the end: update the task (status, artifacts, mistakes, clear
   the claim), finish the memory file with the current `commit`, add a mistake file
   if anything went wrong, update this task's index lines, then sync.
7. **Check.** Before stopping, confirm four things: this task's index lines match
   its files, every path in the task's `memory`, `artifacts` and `mistakes` fields
   exists, the claim is empty, and the memory file's `commit` is the current HEAD.

When the history is too large to read, step 2 becomes a search: read the index to
see what exists, then retrieve only the relevant files, filtered by tags.

## 8. The AGENTS.md block

Paste [`AGENTS-BLOCK.md`](AGENTS-BLOCK.md) into `AGENTS.md`, and into `CLAUDE.md`
for tools that read it. Fill in the sync command and your initials convention.
Keep the whole `AGENTS.md` between 50 and 120 lines.

[`WORKFLOW-BLOCK.md`](WORKFLOW-BLOCK.md) is an optional second block. It adds a
work loop with five phases: `research`, `approach`, `build`, `review`, `done`.
Each phase ends with its result in a file (`research.md` and `plan.md` under the
task's artifacts, then commits and memory lines), and the memory file's `phase`
field says where the work stands, so a new session or a compacted one can
continue from the register alone. A change that fits in one sentence skips the
loop. The register works without this block; use it when the project has no
workflow of its own.

## 9. Known limits

- **It relies on agents following instructions.** Long sessions or weaker models
  can skip a write-back. Checkpoints reduce the loss; hooks, where a tool supports
  them, make write-back automatic.
- **An agent cannot always tell that compaction is coming.** Some tools announce
  it or offer a hook that runs before it; others compact silently. Regular
  checkpoints are the only protection in the second case.
- **Indexes are shared files.** Two agents finishing at the same moment can
  overwrite each other's index line. Storage leases or ETags reduce this; Git
  merges help when `.register/` is committed.
- **IDs can still collide** if one person runs two agents in parallel on the same
  day. Give each agent its own initials suffix (for example `sz1`, `sz2`) when you
  do that.
- **Nothing is live.** An agent only sees changes when it fetches.
- **History is only as complete as the tool that writes it.** A change made
  while no such tool is running may be missing from `history/` or recorded later
  than it happened. Two tools appending to one history file at the same moment can
  write the same `id`.
- **Search copies can be stale** if the shared copy is re-indexed only occasionally.
