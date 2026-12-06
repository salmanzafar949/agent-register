# Learnings and the Installer — Design

Date: 2026-12-06 · Status: approved by Salman on 2026-12-06

## Purpose

Agent Register already gives a project tasks, memory and mistakes in plain files.
Two things stop people from getting the benefit:

- **There is nothing to install.** Setting a project up means an agent following
  the `register-init` skill, and only some tools load skills.
- **Nothing holds what the project is.** Memory is per task: it says what happened
  on one piece of work. Mistakes say what not to repeat. No file says how the
  project works, why it is built that way, and what has been learned, in a form
  the next agent can find.

This work adds both: a one-command installer that works for every agent, and a
`learnings/` layer with a contents page that links tasks, learnings and mistakes
like a book.

Success: a developer runs one command in a project. From then on Claude Code,
Cursor, Codex, Grok Build, Antigravity, Copilot, Windsurf and Gemini CLI all read
the same block and write to the same `.register/`. An agent starting a task reads
what earlier agents learned about that part of the project, and adds what it
learned. A team on any sync (Azure Blob, a Drive MCP tool, Git, the server) never
loses a learning that was written.

The board is deferred. Nothing here removes or changes it.

## Decisions already made (Salman, 2026-12-06)

| Question | Decision |
| --- | --- |
| Order of work | Package and shared context first. The board comes later. |
| Folder name | Stays `.register/`. No rename. |
| Layout | Keep `memory/` and `mistakes/`. Add `learnings/`. One index links them as a book. |
| Duplication | None. A fact is written in one place and linked from elsewhere. |
| Losing context | Nobody may lose what was written, whatever the team syncs with. |
| Sync | The team's choice: a storage command, an MCP tool, Git or the server. The package ships no sync tool. |
| Shape of learnings | Option A: one small file per learning, owned by its author, like mistakes. |
| Install | `npx agent-register init` and a Claude Code plugin, in the same release. |

## Goals

- One command sets a project up for every agent, and running it twice is safe.
- `learnings/` holds what is known about the project, findable by tag.
- `.register/index` is a contents page a person or an agent new to the project
  reads first.
- No learning can be overwritten by another agent under any sync.
- Every register written for spec 0.4 or earlier stays valid, unchanged.

## Non-goals

- An `update` command that upgrades an older block in place.
- Plugins for tools other than Claude Code.
- A sync tool for blob storage.
- New viewer pages designed for learnings, beyond what makes them visible.
- Publishing to npm. Salman does that with his own account.

## Anti-goals

- The installer becoming required. The register must still work with folders and
  markdown alone, set up by hand or by the `register-init` skill.
- A second copy of the block, the templates or any fact. One source each.
- Free-form pages that several agents edit. That is the shape that loses edits.
- Learnings that repeat the code or the README. A learning is something the next
  agent would otherwise have to rediscover.

## Approaches considered

### Where the knowledge lives

| Approach | Trade-off | |
| --- | --- | --- |
| A `learnings/` folder inside `.register/` | One system, existing registers stay valid, learnings link to tasks and mistakes | **Chosen** |
| A separate `.memory/` product | Simpler to explain, but two overlapping conventions and no links to tasks | Rejected |
| Rename the folder to `.memory-register/` | Says "memory" in the name; costs a migration for every existing project (the name is in 65 files here) | Rejected |

### Shape of a learning

| Approach | Trade-off | |
| --- | --- | --- |
| A. One small file per learning, only its author edits it | Reads as linked notes, not flowing prose. Cannot lose an edit under any sync | **Chosen** |
| B. One flowing page per topic that anyone edits | Reads like a chapter. Two edits at once lose one on any file-copy sync | Rejected: a team on file-copy storage would lose edits |
| B plus a copy of each edit in the task's memory | Makes a lost edit recoverable, by duplicating it | Rejected: duplication |

### How people install it

| Approach | Trade-off | |
| --- | --- | --- |
| `npx agent-register init` | Works for every agent; needs Node | **Chosen**, main way in |
| Claude Code plugin | Skills stay up to date; Claude Code only (Grok Build says it loads plugins too) | **Chosen**, as an extra |
| A prompt pasted into any agent | Nothing to install; depends on web access and a careful model | Kept in the README as the fallback |

## Part 1 — Learnings

### What a learning is

A learning is one thing that is true about the project now, that the next agent
needs, and that it could not find in a minute from the code or the README.
Examples: why a module is built the way it is, how two services depend on each
other, which command really runs the tests, a limit of an outside API.

It is not a mistake. A mistake is something that went wrong, with a rule. A
learning that came out of a mistake links to it and does not retell it.

It is not a task's memory. Memory says what was done on one task and what comes
next. When a task learns something lasting, the memory file links to the learning
and does not repeat it.

### File

`learnings/<id>-<slug>.md`, with ID `L-<YYYYMMDD>-<initials>-<n>`, numbered the
same way as tasks and mistakes (spec section 3).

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
Where this came from: what was tried, measured or read.

## See also
- [Token expiry mistake](../mistakes/M-20260928-ak-1-token-expiry.md)
- [Task that found it](../tasks/T-20261206-sz-1-e2e-flaky-login.md)
```

- The first sentence under "What is true" MUST make sense on its own. It is the
  sentence copied into the index line, as the rule is for a mistake.
- The first tag is the **topic**: the chapter the learning is listed under. Use a
  topic that already exists in `.register/index` when one fits. Tags are lowercase
  kebab-case and are compared exactly.
- `task` is always the writer's own task: the one being worked on when the
  learning was written. It must exist.
- There is no `status` field. Whether a learning is superseded is worked out from
  other files, never written into this one (see below).
- Links in the body are plain relative markdown links. They work in every agent,
  every editor and on GitHub.
- `related` holds the same links as paths, so tools can follow them.

### Who may change a learning

- **Its author:** an agent whose `Initials:` are exactly the initials in the ID.
  It edits the file in place and sets `date`. It may also delete it.
- **Nobody else, with no exception.** Anyone who finds a learning wrong or out of
  date writes a new one with `supersedes: [<old id>]` and leaves the old file
  untouched. This includes a person whose agents run under several initials
  (`sz1`, `sz2`): a learning under other initials is superseded, not edited.

A learning is **superseded** when another learning names it in `supersedes`. That
is the only place it is recorded. The old file is never edited to say so, because
that would be a second writer on someone else's file, which is the one thing that
can lose an edit on a file-copy sync.

Without a server this is a rule agents follow, as "edit only your own task's
files" is today. With the server it is enforced (Part 4).

This is why no learning can be lost: no two people ever write the same learnings
file, and its ID carries the author's initials, so two new files never share a
name.

### Index

`learnings/index`, one line per learning, in the shape the mistakes index uses:

```
- L-20261206-sz-1 | Access tokens rotate every hour, so a job longer than that must refresh | active [auth, tokens] | 2026-12-06 | learnings/L-20261206-sz-1-tokens-rotate-hourly.md
```

The status field holds `active` or `superseded`, then the tags, then, on a line
that replaces others, `supersedes <ids>`:

```
- L-20261210-ak-1 | Access tokens rotate every 15 minutes since the December change | active [auth, tokens] supersedes L-20261206-sz-1 | 2026-12-10 | learnings/L-20261210-ak-1-tokens-rotate-15-min.md
```

An agent reads the active lines whose tags match its task, skips any line whose ID
another line supersedes, and opens only the files it needs.

The index is worked out from the files, so it holds nothing that can be lost. An
agent that writes a superseding learning adds its own line and may set the old
line to `superseded`; if that is missed or lost in a sync, the reader rule above
still gives the right answer and `register-check` puts the line right. A learning
file with no index line is still a learning: `register-check` reports it as not
indexed and the fix is to add the line from the file.

### Links to tasks

A task file gains an optional field `learnings: []`, holding the paths of the
learnings it produced, as `mistakes: []` does today. The learning's `task` field
points back. Because `task` is always the writer's own task, the writer can always
set both sides; `register-check` reports a link with one side missing. Someone who
supersedes a learning lists the new one under their own task, not the old task.

A learning never requires an edit to another task's files or to a mistake file.
Links from a learning to a mistake or to another learning go one way, in
`related`.

### The contents page — `.register/index`

A new file at the root of `.register/`. It is the first thing a person or an
agent new to the project reads.

```markdown
# Register contents

- [Tasks](tasks/index): what is being done, and by whom
- [Learnings](learnings/index): what is known about this project
- [Mistakes](mistakes/index): what went wrong, and the rule that prevents it
- [Memory](memory/index): what happened on each task
- [Artifacts](artifacts/index): what each task produced

## Topics
- auth
- deploy
```

- The fixed part is written once, at setup.
- `## Topics` has one line per topic, holding only the tag. It tells an agent
  which topics exist, so it reuses one and does not invent a near-duplicate. An
  agent adds a line when it writes the first learning with a new topic, and
  changes no other line.
- The page holds nothing that exists nowhere else. The topics are the first tags
  of the learnings, so the whole page can be rebuilt from the files, and a line
  lost in a sync loses nothing. `register-check` reports a topic with no line and
  a line with no learning.
- With the server, the server writes this page, as it writes every index.

`sprints` and `history` are not listed: both are optional and the page should not
link to a folder that may not exist. The builder may add a sprints line when the
installer creates the folder.

### Changes to the agent loop

Start, step 3 becomes: read the task's memory; read `mistakes/index` **and
`learnings/index`**, and for every active line whose tags match the task, follow
the mistake's rule and read the learning's sentence, opening the file when the
line is not enough.

Finish, one new step after the mistake step: if this task taught something about
the project that the next agent would have to rediscover, add a learning.

1. Look in `learnings/index` for one that already says it.
   - Yours and still right: nothing to do, or edit it if it needs more.
   - Someone else's and right: add nothing.
   - Someone else's and wrong or out of date: write a new one that supersedes it.
2. Write the file, add its index line, add its path to the task's `learnings`.
3. If its topic is new, add the topic line to `.register/index`.

Most tasks add no learning. The skill says so, with the test above, so agents do
not fill the folder with restatements of the code.

### Block wording

`AGENTS-BLOCK.md` is 43 lines and `AGENTS.md` must stay within 120. The change is
about seven added lines: one sentence in step 3 and one new numbered step. The
builder writes the exact words; the block must stay complete for an agent with no
skill.

### What changes, and stays in step

Per the repo rule, these change together:

- `SPEC.md`, as version 0.5: layout, IDs, indexes, the learning file, the contents
  page, the loop, known limits. `learnings/` and `.register/index` are optional,
  as `sprints/` is, so every earlier register stays valid.
- `AGENTS-BLOCK.md` and its copy `skills/register-init/block.md`.
- `templates/`: a new `learning.md` and a new `contents.md`; `task.md` gains
  `learnings: []`.
- `skills/agent-register`: `SKILL.md` and `formats.md`, plus a new `learnings.md`
  with the test for what is worth writing.
- `skills/register-init`: creates `learnings/` and `.register/index`.
- `skills/register-check`: new checks (learning not indexed, malformed learning,
  one-way task link, a `supersedes` that names no file, a superseded learning whose
  index line still says active, a topic with no line, a topic line with no
  learning), and "no `learnings/` folder or contents page"
  added to the list of things that are not problems.
- `README.md`.
- This repository's own `AGENTS.md`, which carries a copy of the block and is 87
  lines today. It gets the new block and must stay within 120 lines. This
  repository's own `.register/` follows the new loop from then on.

## Part 2 — The installer

### Where it lives

The repository root becomes the npm package `agent-register`, with a
`package.json` at the root and the code under `cli/`. The package's `files` list
ships `cli/`, `AGENTS-BLOCK.md`, `WORKFLOW-BLOCK.md` and `templates/`, so the
installer reads the same block and templates the spec points to. Nothing is
copied. `app/` keeps its own private `package.json` and is not shipped.

Plain JavaScript modules, Node 20 or later, no runtime dependencies and no build
step, so `npx` starts at once. Tests use `node:test` and run with `npm test` at
the root.

Before it is published, it runs straight from GitHub:
`npx github:salmanzafar949/agent-register init`.

### What `init` does

```
npx agent-register init
```

It does what the `register-init` skill does by hand, and nothing more:

1. Asks for the **initials** and the **sync** (below), unless given as flags.
2. Creates `.register/` with `tasks`, `artifacts`, `memory`, `mistakes`,
   `learnings` and `sprints`, each with an `index` holding the two header lines,
   and the contents page `.register/index`.
3. Adds the block to the end of `AGENTS.md`, creating the file if there is none,
   with the real `Initials:` and `Sync:` lines.
4. Writes the pointer each tool needs (table below).
5. Adds `.register/` to `.gitignore`, unless the register is committed.
6. Prints what it created, what it left alone, and that the first task starts by
   asking any agent to do something.

**Sync choices**

| Choice | `Sync:` line |
| --- | --- |
| None (the default) | `none. The register is local to this machine and git-ignored.` |
| A command or a tool | Whatever the user types, word for word: an `az`, `azcopy` or `rclone` command, or a sentence such as "use the Drive MCP tool to copy .register/ to the team folder" |
| Committed to Git | `none. The register is committed to Git.` |

The server path is not offered. It needs a token and the `register` client, and
`app/README.md` already covers it.

**Flags**, so an agent or a script can run it without prompts:

```
--initials sz          --sync "<command or sentence>"   --commit
--tools claude,gemini  --workflow                       --yes
```

With no terminal attached and a required answer missing, it stops and says which
flag to pass. It never guesses initials.

**Safe to run twice.** It never overwrites or rewrites a file that exists.

- `.register/` exists: it adds only missing folders, missing `index` files and a
  missing contents page. This is how a 0.4 register gains `learnings/`.
- `AGENTS.md` already has an "Agent Register" section: it leaves it alone. If the
  section differs from the current block, it prints a clear warning: the block is
  older, agents will not use `learnings/` until it is replaced, and where the
  current block is. It does not edit the section. Upgrading it in place is the
  `update` command, which is a non-goal here.
- `.gitignore` already ignores `.register/`: nothing to do.
- Git already tracks files under `.register/`: the register is treated as
  committed, `.gitignore` is left alone and the output says so.
- A pointer file exists and already points at `AGENTS.md`: nothing to do.

It only writes inside the project folder it is run in.

### Tools

One block in `AGENTS.md`; a pointer only where a tool looks elsewhere. The table
lives in one file, `cli/tools.mjs`, so a new tool is one entry.

| Tool | Reads | `init` writes |
| --- | --- | --- |
| Codex | `AGENTS.md` | nothing |
| Cursor | `AGENTS.md` | nothing |
| Grok Build | `AGENTS.md`, also `CLAUDE.md` | nothing |
| GitHub Copilot | `AGENTS.md` | nothing |
| Windsurf | `AGENTS.md` | nothing |
| Antigravity | `AGENTS.md` or `GEMINI.md` | nothing |
| Claude Code | `CLAUDE.md` | `CLAUDE.md` with the line `@AGENTS.md`, always (as the skill does today) |
| Gemini CLI | `GEMINI.md` by default | `GEMINI.md` importing `AGENTS.md`, when `GEMINI.md` or `.gemini/` exists or `--tools gemini` is passed |

Grok Build and Antigravity are confirmed from the vendors' own documentation.
Codex, Cursor, Copilot, Windsurf and Gemini CLI come from secondary sources and
MUST be checked against each vendor's documentation during the build, with the
link kept beside each entry in `cli/tools.mjs`.

### README

Quick start leads with the `npx` command, then the plugin, then the paste-in
prompt for people without Node, then setting up by hand. The headline already
says "Shared memory for coding agents"; no rename.

## Part 3 — The Claude Code plugin

The repository root is also a Claude Code plugin and its own marketplace. The
three skills are already at `skills/<name>/SKILL.md`, which is the layout a
plugin uses.

- `.claude-plugin/plugin.json`: name `agent-register`, description, version,
  author, repository.
- `.claude-plugin/marketplace.json`: one marketplace, `agent-register`, listing
  this one plugin with the repository root as its source.

Install:

```
/plugin marketplace add salmanzafar949/agent-register
/plugin install agent-register@agent-register
```

The plugin only delivers the skills. It does not create `.register/`; the user
asks the agent to set the register up, which loads `register-init`, or runs the
`npx` command. The exact manifest fields MUST be checked against the Claude Code
plugin documentation during the build, and the install tested from a clean
checkout.

## Part 4 — The app, the minimum

The server today refuses any path outside the five folders it knows
(`app/src/team/write-guard.ts` answers `not_a_register_path`). Left alone, a team
on the server could not sync a learning, and the viewer might report the folder.
So the app changes just enough that a valid 0.5 register works everywhere:

- **Core** (`app/src/core`): `learnings` is a folder the register knows; a
  learning is parsed and checked like a mistake; health reports the new checks.
- **Server:** a learning follows the rules a mistake follows today (its ID carries
  the writer's code, its task exists), plus one more: once it exists, only the
  person whose code is in its ID may change or delete it. Anyone else is refused
  and told to write a superseding learning. There is no exception to detect, since
  nobody edits another person's file. The server writes `learnings/index` and the
  contents page, as it writes every index, so a client's write to either is
  refused as a generated file, which is the rule `index` files already have.
- **Sync client:** sends and receives `learnings/` and the contents page.
- **Viewer:** learnings appear in the browse view as the other folders do. No new
  page design.

Each of these is written test first, and `npm test` in `app/` passes before the
work is called done.

## Order of work

1. **Learnings in the spec, block, templates, skills and README.** Each skill
   change is tested with a fresh agent before and after, per the repo rule, and
   the test confirms from the transcript that the agent opened the skill file
   (mistake M-20261005-sz-1).
2. **The installer.** Tests first.
3. **The plugin manifests.**
4. **The app minimum.** Before the server change is called ready for team use,
   two agents write learnings at the same moment against a real server and the
   event log is read afterwards (mistake M-20261008-sz-1).

Steps 1 to 3 are useful without step 4. Until step 4 lands, the spec's known
limits say that the reference server does not yet carry learnings.

## Added after approval: an older memory folder

Salman, 2026-12-06: if the project has a `.memory` or `memory` folder, `init`
offers to move it into the register, and asks first.

- **What is looked for:** a real folder named `.memory` or `memory` in the project
  root. A link or a file with that name is ignored.
- **Asking:** at a terminal, one question per folder found, naming it and its file
  count. `.memory/` defaults to yes. `memory/` defaults to no, because a folder
  with that name may be code that has nothing to do with agents.
- **With no terminal:** nothing moves. The output says the folder was found and
  gives the command. `--import-memory .memory`, `memory` or both moves the named
  folders without asking. `--keep-memory` neither asks nor moves. `--yes` does not
  move anything.
- **The move:** every file goes to `.register/artifacts/imported-memory/`, keeping
  its subfolders, which is where the app already puts an imported `.memory/`. A
  taken name gets ` (2)`. Links are not followed or moved. Each moved file gets an
  `artifacts/index` line with the ID `imported-memory`. The old folder is removed
  only when nothing is left in it. If the destination is a link that leaves the
  project, nothing moves.
- **The skill** `register-init` describes the same steps by hand, and also asks
  first.

This is the one place `init` changes something that already exists, which is why
it never happens without a yes.

## Left to the builder

- The exact words of the block and the skills, within the line limits.
- The prompt wording and output of `init`.
- How `init` detects an older block.
- File layout inside `cli/`.
- The exact health and `register-check` messages.

## Calls made by Claude, not yet confirmed by Salman

- The package is named `agent-register`. The name was free on npm on 2026-12-06,
  as was `memory-register`.
- The repository root is the npm package and the plugin, so nothing is copied.
- The installer is plain JavaScript with no dependencies and no build step.
- The first tag of a learning is its topic.
- Superseding is recorded only in the new learning; the old file is never edited.
  (The first draft allowed one small edit to the old file. The builder check
  showed that edit could overwrite the author's own change on a file-copy sync.)
- Topic lines on the contents page hold only the tag, with no description, so the
  page can be rebuilt from the files and the server can write it.
- The author of a learning is matched on the exact initials in its ID.
- A learning's `task` is always the writer's own task, and the server applies the
  mistake rules to it.
- `CLAUDE.md` is always written; `GEMINI.md` only when Gemini is in use.
- The app minimum is part of this work, as the last step.
