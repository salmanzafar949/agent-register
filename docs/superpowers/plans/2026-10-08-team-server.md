# Team Server — Plan (step 2 and 3 of the live board design)

Design: `docs/superpowers/specs/2026-10-06-live-board-design.md`. Read its
Principles first. This plan is the order of work and what "done" means for each
part; the people or agents doing a part read the code and choose the details.

## The idea in one paragraph

Everything in `app/src/core/` works on a register folder through Node's `fs`. Put
one small interface between core and the disk (`RegisterFiles`: list, read, stat,
write whole file, append line, exists). Give it two implementations: the disk
(today's behaviour) and a SQL database that stores the same files as rows. Then
the board, health, search, history and every write rule run unchanged against
either. The server adds what files alone cannot do: people and tokens, locks that
cannot collide, an event log with subscriptions, and delivery. A sync client keeps
each machine's `.register/` an exact mirror.

## Rules for every part

- Test first. `npm test` and `npm run typecheck` in `app/` pass before each commit.
- Commits are plain one-line messages by the repo owner, with no attribution lines.
- No outside service, no telemetry, no outbound call except a webhook a team
  configured. Dependencies stay few: SQLite through Node's built-in `node:sqlite`,
  PostgreSQL through `pg`.
- Solo use must keep working exactly as it does now, with no database.
- `app/src/core/` imports no web code and no database driver; the drivers live
  outside core behind the interfaces.
- Anything a weak model could get wrong is enforced by the server, not left to
  instructions.

## Parts

### 1. `RegisterFiles` in core
Introduce the interface and a disk implementation; thread it through load, write,
history, snapshot, health and search in place of direct `fs` calls. Path
confinement moves into the disk implementation.
**Done when:** the full test suite passes unchanged in meaning, and a second,
in-memory implementation used only in tests passes the same core tests (run the
core suites against both).

### 2. SQL files
`SqlFiles`: the interface over a `files` table (`project, path, content, rev,
changed_at, changed_by`), with a per-project revision counter so "everything
changed since revision N" is one query. SQLite and PostgreSQL behind one thin
query module; schema created by numbered migrations run at start.
**Done when:** the core suites from part 1 pass against SQLite in every run and
against PostgreSQL when `TEST_POSTGRES_URL` is set; two writers saving the same
file with the same expected revision cannot both succeed.

### 3. Server mode
A second entry point, `register-server`, with projects in the database.
- **People and tokens:** `register-server user add <name>` prints a token once;
  only its hash is stored. Each person gets a unique short code, which replaces
  derived initials in IDs and claims. An agent sends the token and names itself;
  its identity is `<agent>/<code>`.
- **API (JSON, token required):** list projects; files changed since a revision;
  read a file; write a file with the revision it was based on; take, release and
  refresh a lock; next card; events since a cursor; subscribe and unsubscribe.
- **Locks:** taking a card is one statement that succeeds only if the card is free
  or its lock has expired. A blocked-by-parent card cannot be taken. Only the
  holder may write the card's task, memory and history-relevant files; anyone with
  a token may add a mistake or an artifact; a person using the board may override
  with the same confirmation the board has today. Every refusal says why.
- **Events:** every accepted write is diffed with the snapshot code that exists
  and stored as events with one increasing ID per project. Subscriptions keep a
  cursor per person, agent and card. Taking a card subscribes; subscribing to a
  parent covers its subtasks.
- **Board:** the same pages, served by the server over `SqlFiles`, signed in with a
  token exchanged for a session cookie. The folder picker and the `.memory`
  import are left out in this mode.
**Done when:** twenty parallel requests to take one card produce exactly one
holder; a write from a non-holder is refused with a clear message and changes
nothing; the board works in a browser against SQLite and PostgreSQL; all of it is
covered by tests that start the real server.

### 4. Getting changes out
- `EventBus` implementations: in-process (exists), PostgreSQL `LISTEN/NOTIFY`,
  and polling for several server processes on a database without notify.
- Server-sent events for the board and long-running clients, resumable from a
  cursor.
- Webhooks: per project, an address and a secret; each event is POSTed signed
  (HMAC), retried with backoff, and failures are visible on a page. None exist by
  default and the server calls nothing else.
**Done when:** a change made through the API reaches an open board and a test
webhook receiver within a second on both databases, in one process and in two.

### 5. Sync client
`register sync` in the same package: pull changed files into `.register/`, push
local changes to files the agent holds, restore and report a refused change,
`--watch` to do both continuously, an offline queue. Generated index files, so
two machines never fight over one. The `Sync:` line in the AGENTS.md block
becomes `register sync`. A hook snippet that prints unseen events for subscribed
cards, and MCP tools `next_card`, `take`, `release`, `changes`, `subscribe`.
**Done when:** two folders synced to one server converge after edits on both
sides; an edit to a card held by someone else is refused, restored and reported;
after `sync`, a folder passes the register-check skill's checks with no warnings.

### 6. Agents in team mode
Update the block, the `agent-register` skill and `register-init` for team mode,
tested the way the skills were: runs without and with the change.
**Done when:** two agents told to take the next card never take the same one; an
agent is told at its next step that a card it subscribed to changed; and at
least one model that is not Claude completes the handoff test.

### 7. Running it
A `Dockerfile` and a compose file with PostgreSQL for self-hosting, a single
command for the SQLite case, backup and restore (which is also "export a complete
`.register/`"), and a self-hosting guide.
**Done when:** a fresh machine goes from clone to a working shared board by
following the guide, and a restore brings every file and event back.

## Order and size

Parts 1 and 2 are refactoring with the existing tests as the safety net. Part 3 is
the largest. Parts 4 and 5 can run side by side once 3's API exists. Each part is
a few commits and leaves the app working.

## Not in this plan

Hosted service, sign-up and passwords, permissions finer than "has a token for
this project", MySQL and SQL Server, custom stages, estimates, reports.
