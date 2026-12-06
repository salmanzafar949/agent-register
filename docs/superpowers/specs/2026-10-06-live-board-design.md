# Live Board — Design

Date: 2026-10-06 · Status: draft, waiting for approval

## Purpose

Agent Register today gives one machine a register in plain files. The goal is a
board for agents: cards with stages, sprints and subtasks, which agents pick up
and lock, where every agent subscribed to a card learns of a change at once, and
where a solo developer or a whole team with many agents share the same tasks,
memory and mistakes without anyone re-reading everything.

Success: two developers, each running agents on their own machine, see one board.
An agent takes a card and no other agent can take it until it lets go. When the
card or one of its subtasks changes, every subscribed agent is told at its next
step and every open board updates. Each machine's `.register/` holds a complete,
current copy that any agent can read with no tooling.

## Decisions already made (Salman, 2026-10-06)

| Question | Decision |
| --- | --- |
| What "no dependency" means | No outside service. Packages are fine. Everything is self-hosted. |
| Solo developer | `.register/` is everything. No database. |
| Team | A server with a SQL database is the source of truth. |
| Local files in team mode | A mirror of the server, synced automatically. |
| Working on a card | The agent is subscribed to it and the card is locked until the agent leaves. |
| History | Every change to a card is kept with the card. |

## Principles

- **Self-hosted, always.** A team runs the server and database on its own
  machines. The software makes no outbound calls: no telemetry, no licence
  check, no hosted component. Tasks, memory and mistakes never leave the
  team's control.
- **Any model, one pattern.** Claude, GPT, DeepSeek, Kimi or anything else
  follows the same files and the same loop, as it already does in practice. Nothing in the core may rely on one
  vendor's features. Hooks and MCP are conveniences where a tool has them; the
  files are the route every agent can use.
- **The files are complete.** `.register/` is to an agent's context what a Git
  repository is to code: the whole record, with history, readable without the
  server.
- **Enforce on the server, not in the prompt.** Weaker models skip instructions.
  Locks, generated indexes and write rules are enforced by the server so that
  correctness does not depend on how well a model follows the block.

## Three ways to run, one model

| | Solo | Shared storage | Server |
| --- | --- | --- | --- |
| Source of truth | `.register/` | `.register/`, copied to storage the team already has (Google Drive, OneDrive, S3, Azure Blob) | A self-hosted server with a SQL database |
| How it stays current | Nothing to sync | The `Sync:` command, run by the agent or a tool it has | A sync client, automatically |
| Locks | Text in the task file | Text in the task file | Granted by the server; two agents can never hold one card |
| Notification of changes | The board, on one machine | When the agent next syncs | At the agent's next step, and at once on the board |
| History | Written by the board while it runs | Same | Every event, always |

Shared storage is how the convention has been used so far: one developer and
then a team, on Claude Code, Cursor, Antigravity and DeepSeek, each reading the
same memory folder synced to common storage. It stays fully supported and needs
nothing installed. The server is for teams that want locks that cannot collide,
changes delivered without waiting for a sync, and a shared board.

All three use the same cards, file formats and board. With a server, the board
and the sync client talk to it and the files are written from its state.

`app/src/core/` gains a `Store` interface with two implementations: `FileStore`
(the current core) and `SqlStore`. The server, board and API are written against
`Store`, so each feature is built once.

## Additions to the model (spec v0.3)

### Subtasks become cards

A child task gets its own file, `tasks/<parent id>.<n>-<slug>.md`, with the same
front matter as a task plus `parent: <parent id>`. It has its own status and its
own lock, so two agents can work on two subtasks of one card at the same time.
The parent's `## Children` section becomes a generated list of links. A parent
cannot be `done` while a child is `open`, `in progress`, `in review` or `blocked`.
A subtask may have its own memory file; if it has none, its notes go in the
parent's.

### Blocked cards and subtasks

- **A blocked parent blocks all its subtasks.** This is worked out, not written:
  each subtask keeps its own status in its file, and the board and "next card"
  treat it as blocked while its parent is. Unblocking the parent puts every
  subtask back where it was, with nothing to undo.
- **A blocked subtask blocks only itself.** Its siblings stay available and the
  parent keeps its status. The parent's card shows how many subtasks are blocked.
- A subtask that is blocked through its parent cannot be taken.

### Stages

Status gains one value, `in review`, between `in progress` and `done`. Board
columns are the statuses: open, in progress, in review, blocked, done. `dropped`
cards are hidden by default.

### Sprints

A fifth folder, `.register/sprints/`, with one file per sprint:

```markdown
---
id: S-20261006-1
name: Board foundations
start: 2026-10-06
end: 2026-10-19
status: active              # planned | active | closed
---
## Goal
```

A task joins a sprint with `sprint: S-20261006-1`. A task with no sprint is in the
backlog. One sprint per project is `active` at a time.

### Priority

Optional `priority: high | normal | low` on a task. Cards in a column are ordered
by priority, then by last update. "Next card" uses the same order.

### History

Every change to a card is an event: created, field changed, locked, released,
lock expired, memory updated, mistake added, subtask added, sprint changed. Events
are append-only and never edited. In files they live in
`.register/history/<task id>.ndjson`, one JSON object per line with `id`, `at`,
`actor`, `type`, `task` and `data`. In team mode they are rows in the database and
the file is written from them.

## Locks and subscriptions

- **Lock.** The existing claim (`claimed_by`, `claimed_at`) is the lock. One agent
  holds a card at a time. In team mode the server grants it in a single database
  statement, so two agents can never both hold a card. The holder refreshes it by
  working (each sync is a heartbeat); it expires after 4 hours of silence, as now.
- **Only the holder writes.** The server accepts changes to a card's task and
  memory only from the lock holder, or from a person using the board. This is the
  rule agents already follow ("never edit another task's files"), now enforced,
  and it is why sync conflicts are rare.
- **Subscription.** Taking a card subscribes the agent to it. An agent or person
  can also subscribe without holding the lock, to watch. Subscribing to a parent
  includes its subtasks. Releasing the lock ends the subscription unless the agent
  asked to keep watching.
- **Cursor.** The server keeps, per subscriber and card, the last event that
  subscriber has seen. "What changed" is every event after the cursor.

### How changes travel

Three separate parts, each replaceable on its own:

1. **The event log.** Every change is a row in the events table (or a line in
   the history file). Every database has this; nothing special is needed.
2. **The wake-up.** How the server learns there is a new event to send.
   - Every write goes through the server, so with one server process it already
     knows the moment it writes the event and tells its subscribers directly.
     This works on any database with no database feature at all.
   - With several server processes, PostgreSQL's `LISTEN/NOTIFY` wakes the
     others at once. On a database without it, the others check the events table
     for rows after their last one every second or so.
3. **Delivery.** How a subscriber receives it. A team turns on whichever it wants:

| Route | Who it serves | Timing |
| --- | --- | --- |
| Hook that runs the sync client and prints unseen events | Agents in tools with hooks | At the agent's next step |
| MCP tools `next_card`, `take`, `release`, `changes`, `subscribe` | Agents in tools with MCP | When the agent calls them; the skill tells it to at each checkpoint |
| The mirror: `.register/history/` and updated task files | Any agent, no tooling | When it next reads them |
| Server-sent events stream | The board in a browser, and long-running clients | Immediate |
| Webhook: an HTTP POST to an address the team configures, signed, retried on failure | The team's own systems: chat, CI, an agent runner | Immediate |

An agent cannot be interrupted; it sees new information at its next step. A
webhook is how a change reaches something outside the server, so it is offered on
every database, not as a stand-in for `LISTEN/NOTIFY`. Webhooks only ever go to
addresses the team sets; there are none by default.

In code these are three small interfaces (`Store`, `EventBus`, `Notifier`), so a
new database or a new delivery route is one added file, not a change to the rest.

## Sync

A sync client ships in the same package as the board (`register sync`).

- **Pull:** fetch everything changed since the last sync and write it into
  `.register/` in the spec's formats, including generated `index` files and
  history files. Because indexes are generated, the shared-index overwrite problem
  goes away.
- **Push:** send local changes to files the agent holds the lock on. A change to a
  card the agent does not hold is refused; the file is restored from the server
  and the refusal is recorded in the mirror so the agent sees it.
- **Automatic:** `register sync --watch` runs in the background, watches the
  folder and keeps a connection to the server. It starts with the board or from a
  session-start hook. Without it, the `Sync:` line in the AGENTS.md block runs a
  one-shot `register sync` at start, at each checkpoint and at the end, which is
  where the block already says to sync.
- **Offline:** local changes queue and are pushed on reconnect. Taking a card
  needs the server.

## Server and storage

One self-hosted process: the board UI, a JSON API and the event stream.

- **Identity:** an API token per person. An agent presents its person's token and
  names itself (`claude-code/sz`). No sign-up flow in the first version; tokens
  are created from the command line.
- **Databases:** PostgreSQL and SQLite first, behind one query layer.
  - PostgreSQL for teams: `LISTEN/NOTIFY` pushes events to the stream at once.
  - SQLite for a small team on one box, and for tests: nothing to install; the
    stream polls the events table.
  - MySQL or SQL Server can be added behind the same layer later; neither has a
    notify feature, so they would poll like SQLite.
- **What is stored:** the register's files themselves. One table holds each
  project's files (path, content, revision, changed at, changed by), so the
  database is the same register that sits on disk, and one set of code reads,
  checks and writes it in every mode. Beside it: projects, people and their
  tokens, locks, events, subscriptions and webhooks. The board's filters work on
  the files as loaded, as they do today; nothing is duplicated into columns that
  could drift from the file.
- **Why files in the database and not rows per task:** the formats are the
  product. Storing them unchanged means sync is file by file, a mirror is exact,
  and a team can leave the server at any time with a complete `.register/`.

## Board

- **Board page:** a column per stage, cards showing ID, title, lock holder with
  live or expired, tags, sprint and subtask progress (for example 2/5). Filters
  for sprint, tag and holder.
- **Sprint page:** backlog, the active sprint, counts per stage.
- **Card page:** the current task page plus subtasks as cards, subscribers and the
  history timeline.
- **Live updates and moving cards** need a script in the browser. The viewer's
  "no client-side JavaScript" rule is replaced by: one first-party script, served
  by the app, under a content security policy that allows nothing else. Every
  action also works as a plain form, so the board is usable without the script.

## What changes for agents

The block and the `agent-register` skill keep their shape. In team mode: start
with a sync and take a card (or ask for the next one); checkpoint with a sync and
read what changed on subscribed cards; finish with a sync and release. Without a
server nothing changes from today.

## Build order

1. **Spec v0.3 and the board on files.** Subtasks as cards, `in review`, sprints,
   priority, history files; board, sprint and card pages; live updates on one
   machine by watching the folder.
2. **Store interface and SQL store.** PostgreSQL and SQLite; atomic locks;
   events and the event bus; subscriptions and cursors; API; tokens; the event
   stream and webhooks.
3. **Sync client.** Mirror, push, watch mode; the `Sync:` line; a hook snippet;
   MCP tools.
4. **Skills and block for team mode,** tested the way the skills were: two agents
   competing for one card, and a subscriber learning of a change.

Each step leaves something usable. Step 1 needs no server.

## Open questions

Building starts on the recommended answer to each; all four can be changed later.

1. ~~One holder per card.~~ Settled by Salman on 2026-10-06: one agent holds a
   card or a subtask while it works; others subscribe.
2. **A script in the browser.** Needed for live updates and dragging cards.
3. **`in review` as a stage,** or keep the five statuses and add nothing.
4. **MySQL or SQL Server** in the first version, or PostgreSQL and SQLite only.

## Out of scope for the first version

Hosted service, sign-up and password accounts, per-project permissions beyond
"has a token", custom stages per project, estimates and story points,
and reporting beyond counts per stage.
