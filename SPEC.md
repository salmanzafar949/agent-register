# Agent Register — Specification

Version 0.6 · 2026-12-15

Agent Register gives every project a register in plain files that any agent can read:
**tasks** (what to do), **artifacts** (what was produced), **memory** (what happened)
and **mistakes** (what not to repeat). Three more folders are optional:
**learnings** (what is known about the project), **sprints** (which tasks are
planned for when) and **history** (every change to a task, written by tools). An
optional contents page, `.register/index`, links them all, and an optional
`.register/log` holds one line for each change too small to need a task.
`AGENTS.md` says how to work; `.register/` holds everything else.

The words MUST, SHOULD and MAY are used as in RFC 2119.

## 1. Layout

```
project/
├── AGENTS.md              # how to work (in Git, 50–120 lines)
├── CLAUDE.md              # same block, or a line importing AGENTS.md
└── .register/
    ├── index                                       # optional: the contents page
    ├── log                                         # optional: one line per small change
    ├── templates/                                  # optional: the file formats, to copy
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
    ├── learnings/                                  # optional
    │   ├── index
    │   └── L-20261206-sz-1-tokens-rotate-hourly.md
    ├── sprints/                                    # optional
    │   ├── index
    │   └── S-20261006-1-board-foundations.md
    └── history/                                    # optional, written by tools
        └── T-20261001-sz-1.ndjson
```

`AGENTS.md` changes rarely and holds no history. Everything that changes lives in
`.register/`.

A register without `learnings/`, `sprints/`, `history/`, the contents page or the
log is complete and valid. Every register
written for an earlier version of this specification is still valid.

In a project that uses a sync client with a server (section 9), `.register/` can
also hold names that start with a dot and a file called `SYNC-NOTES.md`. They
are not register content.

## 2. Storage

- **Default:** `.register/` is git-ignored and lives on the developer's machine.
  Teams sync it to shared storage (Azure Blob, Google Drive, OneDrive, S3) with a
  CLI they already use, such as `az`, `rclone` or `gsutil`.
- **Alternative:** commit `.register/` to Git. You get history, diffs and merge
  conflict resolution, at the cost of register changes appearing in pull requests.
  Do not commit it if it may hold secrets or personal data.

Whichever you choose, write the sync command into the AGENTS.md block (section 8).

A third way, for teams that want locks the server enforces, is to run a server
that holds the register (section 9). It is optional and the two ways above stay
supported.

## 3. IDs

IDs MUST NOT depend on reading a shared counter, so parallel agents do not collide.

| Kind | Format | Example |
| --- | --- | --- |
| Task | `T-<YYYYMMDD>-<initials>-<n>` | `T-20261001-sz-1` |
| Child task | `<parent id>.<n>` | `T-20261001-sz-1.1` |
| Mistake | `M-<YYYYMMDD>-<initials>-<n>` | `M-20260928-ak-1` |
| Learning | `L-<YYYYMMDD>-<initials>-<n>` | `L-20261206-sz-1` |
| Sprint | `S-<YYYYMMDD>-<n>` | `S-20261006-1` |

- `<initials>` identifies the person the agent works for, lowercase. With a server
  it is the code the server gave that person (section 9).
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

`tasks/`, `artifacts/`, `memory/`, `mistakes/`, `learnings/` and `sprints/` each
have one `index` file: one line per entry, never details. `history/` has no index.
The contents page `.register/index` is a different file (section 5).

```
- T-20260928-ak-1 | auth token refresh | done | 2026-09-28 | tasks/T-20260928-ak-1-auth-refresh.md
- T-20261001-sz-1 | flaky e2e login test | in progress (codex/sz) | 2026-10-01 | tasks/T-20261001-sz-1-e2e-flaky-login.md
```

Every line starts with `- `, then the fields: `id | title | status | last updated | path`. A field never contains `|` or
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

The learnings index has the same shape as the mistakes index. Its title field
holds the learning in one sentence, and its status field holds `active` or
`superseded`, then the tags, then, on a line that replaces others, the word
`supersedes` and their IDs:

```
- L-20261206-sz-1 | Access tokens rotate every hour, so a job longer than that must refresh | active [auth, tokens] | 2026-12-06 | learnings/L-20261206-sz-1-tokens-rotate-hourly.md
- L-20261210-ak-1 | Access tokens rotate every 15 minutes since the December change | active [auth, tokens] supersedes L-20261206-sz-1 | 2026-12-10 | learnings/L-20261210-ak-1-tokens-rotate-15-min.md
```

An agent reads the `active` lines whose tags match its task and MUST skip a line
whose ID another line names after `supersedes`, whatever that line's own status
says. In the example the first line is skipped.

An agent MUST edit only the lines of its own task and MUST NOT rewrite or reorder
other lines. One exception: an agent that adds a superseding learning MAY change
the status of the line it supersedes from `active` to `superseded`. The task index is the first file an agent reads. With a server, the
server writes the index files and replaces a hand edit to one (section 9).

## 5. Files

Templates are in [`templates/`](templates/).

A register MAY hold copies of them in `.register/templates/`, so that an agent
with nothing but the block has the exact format to copy: a new register has no
file to learn the shape from. That folder is **not register content**. A tool
that reads a register MUST ignore it: its files get no index line and are not
checked.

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
learnings: []              # optional: paths of the learnings this task produced
refs: [SHOP-123]           # optional: ids of this work on the team's board (task, bug, sprint)
docs: []                   # optional: product documentation pages this task changed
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
## Learned
## Files touched
## Next step
```

"Learned" lists each fact about the project, not only about this task, that the
next agent working on this code would need, or says `none`. Each such fact is
written as a learning (below) and linked from here, because a memory file is read
only by whoever continues this task. A memory file without this section is valid.

In a project that is not in Git, `commit` is left empty.

An agent that cannot commit (some tools run in a sandbox that refuses it) sets
`commit` to the HEAD it worked on, says "not committed" under "Files touched", and
finishes the loop all the same. A refused commit is not a mistake entry, and the
task is not left unfinished because of it.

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

`task` is the ID of the task the mistake happened on. A mistake written by a
small change (section 7), which has no task, has `task: log`.

### Learning — `learnings/<id>-<slug>.md`

Optional. A learning is one thing that is true about the project now, that the
next agent needs, and that it could not find in a minute from the code or the
README: why a module is built the way it is, how two services depend on each
other, which command really runs the tests, a limit of an outside API.

It is not a mistake (something that went wrong, with a rule) and it is not a
task's memory (what was done on one task). A fact is written once: a memory file
or a mistake that needs a learning links to it and does not repeat it.

```markdown
---
id: L-20261206-sz-1
task: T-20261206-sz-1        # the task that taught it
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

- The first sentence under "What is true" MUST make sense on its own, because it
  is the sentence copied into the index line.
- The first tag is the **topic**. Tags are lowercase kebab-case and are compared
  exactly. Use a topic the contents page already lists when one fits.
- `task` is the writer's own task: the one being worked on when the learning was
  written. The writer adds the learning's path to that task's `learnings` field,
  so the link goes both ways. A learning written by a small change (section 7),
  which has no task, has `task: log`, and the log line names it.
- Links in the body are relative markdown links. `related` holds the same links
  as paths. Neither requires an edit to another task's files.
- There is no `status` field.

**Who may change a learning.** Only its author: an agent whose initials are
exactly the initials in the ID. The author edits it in place and sets `date`, and
MAY delete it. Anyone else who finds it wrong or out of date MUST NOT edit it, and
writes a new learning with `supersedes: [<old id>]`.

A learning is **superseded** when another learning names it in `supersedes`. That
is the only place it is recorded. The old file is never edited to say so: a
second writer on someone else's file is what loses an edit when a register is
copied to shared storage. Because no two people write the same learning file,
and every ID carries its author's initials, a learning file that was written
cannot be overwritten by someone else under any way of syncing. This holds only
if two people do not use the same initials.

`learnings/index` and the contents page are shared files, as every index is
(section 10): a line in them can be lost when two agents write at the same
moment. Nothing that was learned is lost with it, because both are rebuilt from
the learning files.

### Contents page — `.register/index`

Optional. The first file a person or an agent new to the project reads.

```markdown
# Register contents

- [Tasks](tasks/index): what is being done, and by whom
- [Learnings](learnings/index): what is known about this project
- [Mistakes](mistakes/index): what went wrong, and the rule that prevents it
- [Memory](memory/index): what happened on each task
- [Artifacts](artifacts/index): what each task produced
- [Sprints](sprints/index): which tasks are planned for when

## Topics
- auth
- deploy
```

The part above `## Topics` is written once, at setup; leave out the line of a
folder the register does not have. Under `## Topics` there is one line per topic,
holding only the tag. It tells an agent which topics exist, so it reuses one and
does not invent a near-duplicate. An agent adds a line when it writes the first
learning with a new topic, and changes no other line.

The page holds nothing that exists nowhere else: the topics are the first tags of
the learnings, so the page can be rebuilt from the files.

### Log — `.register/log`

Optional. One line for each small change (section 7): a change that has no task
file, no claim and no memory file. The file starts with two header lines that
give the format, and a tool that creates a register SHOULD create it with them.

```
# One line per small change, newest last. Add yours at the end; change no other line.
# - date | what was done | who | commit | entries
- 2026-12-15 | Norway (NO) is charged 25% tax | claude-code/sz | 3f2a91c | none
- 2026-12-15 | Fixed the typo in the invoice footer | codex/ak | 8be01d4 | L-20261215-ak-1
```

- **date:** the day, in UTC.
- **what was done:** one sentence. Like every field, it never contains `|` or a
  line break.
- **who:** `<agent>/<initials>`, as in a claim (section 6).
- **commit:** what the memory file's `commit` holds for a task: HEAD, read after
  the agent's last commit. The line is written after that commit; in a project
  that commits `.register/` to Git it goes in with the next commit, and no commit
  is made for it alone. In a project that is not in Git the field is `-`. When
  the tool refuses to commit, it is the HEAD worked on, followed by
  ` not committed`.
- **entries:** the IDs of the mistakes and learnings this change wrote, separated
  by a space, or `none`.

An agent adds its line at the end and MUST NOT edit or reorder any other line. If
the file is missing, the agent creates it with the two header lines.

The log is not an index: no line points at a file, and nothing is claimed through
it. A change that needs to be found, continued or claimed is a task.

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

**History is written by tools, not by agents.** With a server, the server writes
it, for every change it accepts. A tool that works on the register,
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
- After claiming, the agent syncs at once, if there is a sync command. With a
  server this grants or refuses the claim before any work is done; a refusal puts
  the file back and writes `SYNC-NOTES.md`, and the agent picks another task. With
  no sync command, this does nothing.
- If the claim is live and held by someone else, the agent MUST stop and ask. With
  a server, the server refuses anyone else's write to the card.
- A subtask whose parent is `blocked` MUST NOT be claimed (section 5, Subtask).
- If the claim has expired, the agent MAY take it over, and MUST say so in the
  task's memory file.
- On finishing, the agent empties `claimed_by` and `claimed_at`, after it has
  written everything else (with a server, a card cannot be written once its claim
  is empty). The fields stay in the file.
- With a server, a claim is a lock that only the server grants, and its age is
  judged from the server's times (section 9).

## 7. The agent loop

The loop applies to any request that changes files or produces something someone
will use. A question or a discussion is not a task and needs no register entry.

**Small changes.** A change is small when all three of these are true:

- the request names no existing task or board item, and does not ask to resume or
  finish something started before;
- the agent expects to finish it in this session;
- when it is finished, nothing is left for the next agent to continue. A fact the
  next agent needs about the project is a learning, and writing one does not make
  the change a task.

If any of them is false, or the agent is in doubt, the change is a task and the
numbered loop below applies. A new request in a project that has had other
requests is not a continuation of them.

For a small change the agent syncs, if there is a sync command, then reads
`mistakes/index` and `learnings/index` and follows the matching active lines
(step 3). It does the work. At the end it writes a mistake file if anything went
wrong that the index does not cover, a learning for each fact about the project
it was told or found that the code does not show and the index does not say, and
one line in the log (section 5), then syncs. It does not read `tasks/index`, create a task or a
memory file, claim anything, or run the checks of step 7.

If the work stops being small (it will not be finished, context is about to be
lost, a second request builds on it), the agent opens a task at that moment and
follows the loop from step 1, writing what it has done so far in the memory
file. No log line is written for work that became a task.

A project linked to a server (section 9) has no small changes: every change is a
task.

1. **Fetch.** Sync `.register/` from shared storage, if used. With a server,
   `SYNC-NOTES.md` is read and acted on first if it exists (section 9).
2. **Find the task.** Read `tasks/index`. Open the task if it exists; otherwise
   create it with a new ID and add its index line. Claim it, then sync (section 6).
   If the sync refuses the claim, pick another task.
3. **Load context.** Read the task's memory file. Read `mistakes/index` and follow
   the rule on every **active** line whose tags match the task. Open the mistake
   file when the one-line rule is not enough to act on. If the register has
   `learnings/`, read `learnings/index` the same way: the matching active lines
   that no other line supersedes are what is already known.
4. **Work.** Save outputs under `artifacts/<task id>/`.
5. **Checkpoint.** At each milestone (a fix landed, a decision made, before a long
   step), update the memory file and the task's `updated` date. This refreshes the
   claim and means a crashed session still leaves a handoff. A line or two is
   enough at a milestone. **Before context is lost** (the tool is about to compact
   the conversation, or the session is ending), write a full checkpoint instead:
   everything the next session needs that is not yet in the memory file. After a
   compaction, re-read the memory file before continuing.
6. **Write back.** At the end: update the task (status, artifacts, mistakes), finish
   the memory file with the current `commit`, add a mistake file if anything went
   wrong, add a learning if the task taught something the next agent would have
   to rediscover and `learnings/index` does not already say it, update this
   task's index lines, empty the claim, then sync.
7. **Check.** Before stopping, confirm four things: this task's index lines match
   its files, every path in the task's `memory`, `artifacts` and `mistakes` fields
   exists, the claim is empty, and the memory file's `commit` is the current HEAD.

When the history is too large to read, step 2 becomes a search: read the index to
see what exists, then retrieve only the relevant files, filtered by tags.

## 8. The AGENTS.md block

Paste [`AGENTS-BLOCK.md`](AGENTS-BLOCK.md) into `AGENTS.md`, and into `CLAUDE.md`
for tools that read it. Fill in the sync command and your initials convention. With a server, the sync
command is the sync client's, for example `register sync` (section 9). Keep the
whole `AGENTS.md` between 50 and 120 lines.

The block carries the whole path for a small change (section 7), so an agent
needs nothing else for one. It tells an agent that has the agent-register skill
to load it for a task, not for a small change.

[`WORKFLOW-BLOCK.md`](WORKFLOW-BLOCK.md) is an optional second block. It adds a
work loop with five phases: `research`, `approach`, `build`, `review`, `done`.
Each phase ends with its result in a file (`research.md` and `plan.md` under the
task's artifacts, then commits and memory lines), and the memory file's `phase`
field says where the work stands, so a new session or a compacted one can
continue from the register alone. A change that fits in one sentence skips the
loop. The register works without this block; use it when the project has no
workflow of its own.

[`DOCS-BLOCK.md`](DOCS-BLOCK.md) is another optional block: product documentation
(section 11).

The block ends with four lines a project fills in:

```
Initials: sz
Sync: none. The register is local to this machine and git-ignored.
Board: Jira, ids like SHOP-123
Project: code, in Git
```

`Project:` says what the folder holds and whether it is in Git, for example
`code, in Git` or `research notes, not in Git`. A register is not only for code:
any folder an agent works in can have one. In a project that is not code, a task
is still a request that changes files or produces something, and "files touched"
are documents. In a project that is not in Git, every step that names a commit is
skipped: the memory file's `commit` stays empty, and the last check of the loop
(section 7) leaves it out.

`Board:` names the board the team tracks work on (Jira, Linear, Azure DevOps,
GitHub issues) and what its ids look like, or says `none`. When a request names
an item on that board, the agent puts its id in the task's `refs` and in its
commit messages, so a task, a bug or a sprint on the board can be followed to the
register and back. `refs` holds the board's ids as the board writes them; a
register sprint (section 5) is separate, and a board's sprint id goes in `refs`.
Nothing in the register calls a board.

## 9. Running with a server (optional)

Everything above works with folders and markdown alone, and nothing in this
section is required. A team that wants more can run a server that holds the
register. The files stay the way agents read and write content.

A server does not carry `.register/log` yet. In a project linked to one, every
change is a task (section 7).

### Three ways to run

| | Solo | Shared storage | Server |
| --- | --- | --- | --- |
| Where the register lives | `.register/` on one machine | `.register/`, copied to storage the team already has | A database on a server the team runs; each person's `.register/` is a mirror |
| How it stays current | Nothing to do | The sync command in the block | A sync client (`register sync` in the reference app) |
| Claims | Text in the task file | Text in the task file | Granted by the server |

The reference implementation is the app in [`app/`](app/README.md), which you run
yourself. This specification does not depend on it: another server that keeps to
this section is as good.

### What the server guarantees

- **One holder per card, enforced.** A claim is granted by the server, and two
  agents cannot both hold a card. The claim is still the `claimed_by` and
  `claimed_at` fields in the task file, so every mirror shows it.
- **Only the holder changes a card.** A card's task file and its memory file can
  be changed only by the holder. A card nobody holds is taken first.
- **Only its author changes a learning.** A learning is accepted from the person
  whose code is in its ID. Anyone else's change or delete is refused, and the
  refusal says to write a new learning that supersedes it.
- **Index files, the contents page and `history/` are generated by the server.**
  The server brings index lines up to date after each change it accepts, writes
  `learnings/index` and the topics on the contents page from the learning files,
  and writes the history. A hand edit to any of them is replaced at the next
  sync, without a message. On the contents page only the topic list is
  replaced: what a person wrote above `## Topics` or after the list is kept. A
  contents page made in a folder before the server has one (it has none until
  the first learning) stays as it is until the server's arrives, and is then
  replaced by it; import the project to carry a hand-written page to the server.
- **Claim age comes from the server's times.** A claim expires after the same 4
  hours (section 6), counted from the latest of `claimed_at` and the last change
  the server recorded to the task or its memory file, so the clocks of the
  agents' machines do not matter.
- **A refused change changes nothing on the server.** The sync client puts the
  server's version of the file back and says what happened (see `SYNC-NOTES.md`).

### Mirror

A mirror is a `.register/` folder that a sync client keeps equal to a project on
the server. Agents read and write its files as they do in any register. The
client sends what changed, and reads a change to `claimed_by` as an attempt to
take or release the card, so an agent that only follows the block works without
knowing about the server. A mirror is a complete register: it holds every file of
the project, so it can be used without the server.

An agent that does not sync right after claiming, and only empties the claim and
syncs at the end, has changed a card the server never saw it take. A sync client
SHOULD then do what the agent meant, when the card is free (unheld, or its lock
expired), is not `done`, `dropped` or blocked through its parent, and the task
file's claim is empty: take the card, send the task and memory files, and release
the card with the status the file has. If the card cannot be taken, nothing is
sent and the refusal is explained. A card that someone else holds is never taken.

The server keys a lock on the exact `<agent>/<initials>`. A sync client SHOULD
remember, for each card it took, the agent name it used, and keep using that name
for the card from that folder, so an agent that changes its name in one folder does
not lock itself out. A refusal because the holder is the person's own code under
another agent name SHOULD say so.

### Names reserved for a sync client

Inside `.register/`, these belong to the sync client and are **not register
content**:

- every file and folder whose name starts with a dot, at any depth, for example
  `.link.json` (which server and project this folder mirrors) and `.conflicts/`
  (what the server refused, as the agent wrote it);
- the root file `SYNC-NOTES.md`.

A tool that reads a register MUST ignore them: they get no index line, are not
checked, and are not reported as malformed or unindexed. Do not name a register
file after them.

### SYNC-NOTES.md

The sync client writes `.register/SYNC-NOTES.md` when it could not do what an
agent's edit asked, for example when a card was held by someone else, a file did
not parse, or a new card was named with the wrong initials. It says in plain words
which file, why, where the agent's own version was saved, and what to do. It
exists only while there is something to say.

An agent MUST read it before anything else, act on it, and then delete it; deleting
it says it has been read. An agent that carries on without reading it may repeat a
refused change or work on a card it does not hold.

### Initials with a server

With a server, `Initials:` in the AGENTS.md block is the code the server gave the
person, not a choice. The server refuses a new card or mistake whose ID carries
anyone else's code. The client prints the code when the folder is linked.

### Leaving

The server can write a project out as a complete `.register/` folder, with every
file, so a team can go back to shared storage or to Git at any time.

## 10. Known limits

- **It relies on agents following instructions.** Long sessions or weaker models
  can skip a write-back. Checkpoints reduce the loss; hooks, where a tool supports
  them, make write-back automatic.
- **An agent cannot always tell that compaction is coming.** Some tools announce
  it or offer a hook that runs before it; others compact silently. Regular
  checkpoints are the only protection in the second case.
- **The agent judges whether a change is small, and can be wrong.** A change
  recorded as one line leaves nothing to continue from. The rule says to treat a
  change as a task when in doubt, and nothing enforces it.
- **A small change that is cut off part-way leaves nothing in the register.** Its
  one line is written at the end. A task leaves its file and claim from the
  start. When a session may be stopped before it finishes, treat the change as a
  task.
- **The log is a shared file.** In a register committed to Git, two branches that
  both add a line meet as a merge conflict at the end of the file; keep both lines.
- **Indexes are shared files.** Two agents finishing at the same moment can
  overwrite each other's index line. Storage leases or ETags reduce this; Git
  merges help when `.register/` is committed. A server writes the indexes itself
  and does not have this problem.
- **Author-only editing of a learning is a rule agents follow.** Without a server
  nothing enforces it. A server does (section 9).
- **IDs can still collide** if one person runs two agents in parallel on the same
  day. Give each agent its own initials suffix (for example `sz1`, `sz2`) when you
  do that.
- **Nothing is live.** An agent only sees changes when it fetches. A server and
  its sync client make fetching cheap and can tell an agent what changed on a
  card it watches, but an agent still has to sync.
- **A server does not merge.** If a file changed on both sides, the server's
  version wins and the agent's is saved aside.
- **History is only as complete as the tool that writes it.** A change made
  while no such tool is running may be missing from `history/` or recorded later
  than it happened. Two tools appending to one history file at the same moment can
  write the same `id`.
- **Search copies can be stale** if the shared copy is re-indexed only occasionally.

## 11. Product documentation (optional)

A register records work. It does not explain the product. A project MAY keep
product documentation that agents keep up to date, in `docs/product/` in the
repository. It is committed with the code, not kept in `.register/`: a page
changes in the same commit as the code it describes, and Git merges two people's
edits to one page.

```
docs/product/
├── index.md       # the product in one page, the feature list, the feature graph
├── glossary.md    # one meaning for each term
└── features/
    └── late-fees.md
```

A feature page:

```markdown
---
feature: late-fees             # the file name without .md
title: Late fees
status: built                  # planned | built | removed
depends_on: [invoices, tax]    # other features this one needs
tasks: [T-20261207-sz-1]       # every task that built or changed it
---
## What it does
## How to use it
## Rules
## How it works (for developers)
## Changes
- 2026-12-07: Added. Task T-20261207-sz-1.
```

- **Readers.** A page is written for a person who does not write code. The
  section "How it works (for developers)" is for a developer or an agent.
- **Language.** Pages follow the main rules of Simplified Technical English: a
  sentence of 20 words or fewer for an instruction and 25 for a description, the
  active voice, one instruction per sentence, and one meaning for each word, as
  `glossary.md` defines it. This is "written to STE rules"; it does not claim
  compliance with ASD-STE100, which also has an approved dictionary.
- **Now, not history.** A page says what the product does now. What changed, and
  in which task, is one line each under "Changes".
- **Links to tasks.** A page lists every task that built or changed it in
  `tasks`. A task lists the pages it changed in `docs`. The memory file of such a
  project has a `## Docs` section that names the pages changed, or says `none`.
- **The graph.** `index.md` holds the feature list and a mermaid graph with one
  arrow per `depends_on` entry. Both are rebuilt from the feature pages and are
  never edited to say anything the pages do not.
- A feature that is taken away keeps its page, with `status: removed`.

A project turns this on by pasting `DOCS-BLOCK.md` under the main block.
