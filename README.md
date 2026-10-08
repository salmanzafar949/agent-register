# Agent Register

**Shared memory for coding agents, in plain files.** Tasks, artifacts, memory and
mistakes that Claude Code, Codex, Cursor, DeepSeek or any other agent can read,
so context survives between sessions, between tools and between teammates.

## The problem

Every coding agent starts a session with no idea what happened yesterday. You
re-explain the project, the agent re-discovers decisions, and the same mistakes
come back. Switch tools and it gets worse: each vendor's memory lives inside its
own product. In a team, your agent has no idea what a teammate's agent just did.

## Why this is better

| Approach | What goes wrong | Agent Register |
| --- | --- | --- |
| History stuffed into AGENTS.md / CLAUDE.md | Bloats, goes stale, agents follow outdated rules | AGENTS.md stays short and stable; history lives in `.register/` |
| Vendor memory (built into one tool) | Doesn't follow you to another tool or teammate | Plain files any agent can read |
| Paid memory services | Per-call cost, opaque to humans, tied to one stack | No SDK, no account, no subscription |
| Re-reading chat transcripts | Slow, expensive, mostly noise | Read a one-line index, open only what matters |
| Task trackers in markdown | Track work, not what was learned | A dedicated **mistakes** layer: root cause plus a rule the next agent follows |

- **Zero tooling.** Folders, markdown and a short block of instructions. Nothing
  to install, and nothing here ever becomes required.
- **Vendor-neutral.** Used on real work across Claude Code, Codex, Cursor,
  Antigravity and DeepSeek, with each agent picking up where another left off.
- **Mistakes are first-class.** Each failure is recorded with a root cause and a
  rule, linked to its task. The rule sits in the mistakes index, so an agent reads
  every rule that applies to its task from one file.
- **Built for parallel agents.** One ID per task; IDs never come from a shared
  counter; agents edit only their own task's lines.
- **Works solo or as a team.** Local folder alone; sync it to shared storage for a
  team; or, if a team wants locks that are enforced and live news, run the
  optional server in [`app/`](app/README.md) (see "Three ways to run").

## Where this came from

This is a pattern that was proven on real work before it became a project: one
developer, then a team on an enterprise product, each person on a different
coding agent, all reading and writing the same memory folder. The story is in
[`docs/origin.md`](docs/origin.md).

## How it works

```
project/
├── AGENTS.md          # how to work (short, in Git)
└── .register/
    ├── tasks/         # one file per task: goal, status, claim
    ├── artifacts/     # what each task produced
    ├── memory/        # what was done and decided, and the handoff
    ├── mistakes/      # what went wrong, root cause, rule for next time
    ├── sprints/       # optional: which tasks are planned for when
    └── history/       # optional: every change to a task, written by tools
```

A task can have subtasks, each with its own file, status and claim, so several
agents can work on parts of one task. A task moves through `open`,
`in progress`, `in review` and `done`, or is `blocked` or `dropped`, and can carry
a priority and a sprint.

Every agent follows the same loop: **fetch → find the task → load its memory and
matching mistakes → work → checkpoint → write back.**

### Three ways to run

The files are the same in all three. What changes is how they are shared.

| | Solo | Shared storage | Server |
| --- | --- | --- | --- |
| Needs | Folders, markdown and the block | The same, plus a sync command your team already has (`rclone`, `az`, `gsutil`) | The same, plus the app in [`app/`](app/README.md), run by your team |
| Claims | Text in the task file | Text in the task file | Granted by the server: two agents cannot hold one card |
| Staying current | Nothing to do | The agent runs the sync command | `register sync`, or a hook or watcher, keeps each person's `.register/` a copy of the project |
| Changes made by others | Seen when you look | Seen at the next sync | Pushed to the board at once, and told to a watching agent at its next step |

Nothing here becomes required as you move right. A project with only folders,
markdown and the block is a complete, valid register, and shared storage stays a
supported way to share. With a server, an agent still reads and writes the files;
the server turns a `claimed_by` edit into a lock and refuses a write to a card
someone else holds. The details are in [SPEC.md](SPEC.md), section 9.

## Quick start

1. Create the folders:
   ```bash
   mkdir -p .register/{tasks,artifacts,memory,mistakes,sprints}
   for d in tasks artifacts memory mistakes sprints; do
     printf '# id | title | status | last updated | path\n' > .register/$d/index
   done
   ```
2. Paste [`AGENTS-BLOCK.md`](AGENTS-BLOCK.md) into your `AGENTS.md` (and
   `CLAUDE.md`). Fill in your initials and sync command.
   With a team server, `Initials:` is the code the server gave you and `Sync:` is
   `register sync` (see [`docs/self-hosting.md`](docs/self-hosting.md)).
   Optionally paste [`WORKFLOW-BLOCK.md`](WORKFLOW-BLOCK.md) under it: a work loop
   (research, approach, build, review, done) where every phase ends in a file, so
   a new or compacted session can continue from the register.
3. Add `.register/` to `.gitignore`, or commit it (see the spec, section 2).
4. Ask your agent to start a task.

## Skills

The block is enough on its own. The skills in [`skills/`](skills/) teach an agent
the parts the block has no room for. Each is a markdown file the agent reads;
nothing runs.

| Skill | Use it to |
| --- | --- |
| [`agent-register`](skills/agent-register/SKILL.md) | Work a task: claim it, load its memory and matching rules, checkpoint, record a mistake, hand off. Has a short guide for projects linked to a server. |
| [`register-init`](skills/register-init/SKILL.md) | Set up the register in a project, solo by default, or linked to a team server if you have one. |
| [`register-check`](skills/register-check/SKILL.md) | Audit a register: index drift, broken links, expired claims, malformed files. |

To install, copy the folders into the place your agent reads skills from:

```bash
mkdir -p .agents/skills && cp -R path/to/agent-register/skills/* .agents/skills/
```

Claude Code reads `.claude/skills/`; Codex, Copilot CLI and Gemini CLI read
`.agents/skills/`. Use `~/.claude/skills/` or `~/.agents/skills/` to have them in
every project.

## The app (optional)

[`app/`](app/README.md) is a TypeScript program you run yourself. The convention
never needs it. What is built:

- **A local board.** Point it at a project folder and it reads and writes the same
  files: a board with drag and drop, sprints, a timeline of every change to a card,
  memory, mistakes, artifacts, search, and a health page that flags expired
  claims, broken links and index lines that are out of date. No account, one
  machine.
- **A team server.** The same board over a database (SQLite or PostgreSQL), for
  several people. It adds people with tokens and project membership, locks that
  are granted atomically (twenty agents asking for one card get one yes), a rule
  that only the holder writes a card, an event log, per-card subscriptions with
  an inbox, a JSON API, live updates, and webhooks that post a project's events
  to an address you choose. It makes no other outbound call and has no telemetry.
- **`register`, a sync client.** `register login`, `link` and `sync` keep a
  project's `.register/` equal to the server's. It reads an agent's edit to
  `claimed_by` as a request to take or release the card, so an agent that only
  follows the block works unchanged, even when it claims, works and releases before
  its first sync. It also has `next` and `take` (the best free
  card, with the mistake rules that match it), `inbox`, a `hook` that tells an agent
  what changed, and an MCP server.
- **Running it.** A `Dockerfile`, a compose file with PostgreSQL, `register-server
  backup` and `restore` (one file that works between SQLite and PostgreSQL), and
  `project export`, which writes a complete `.register/` folder so a team can leave
  with all its files. [`docs/self-hosting.md`](docs/self-hosting.md) goes from
  nothing to a shared board.

### Not yet

- **Windows is untested.** The file watcher, the lock file and file modes are
  written for macOS and Linux.
- **No automatic merge.** If a file changed on both sides, the server's version
  wins and the agent's is saved aside with a note.
- **No sign-up, passwords or fine-grained permissions.** A person has a token an
  operator made, and can use every project they are a member of. There are no
  roles.
- **No TLS in the server.** Put a reverse proxy in front for HTTPS.
- **No hosted service.** You run it.
- **Webhooks are added on the command line** by whoever runs the server, not from
  the board.
- **The team-mode block and skills are written but have not yet been tested with
  fresh agents**, the way the earlier skills were.
- **Not run on a real team yet.** The server has been tested with its own test
  suite, on SQLite and on PostgreSQL 16, and by following the self-hosting guide on
  one machine.

## Contents

- [`SPEC.md`](SPEC.md): the full specification
- [`AGENTS-BLOCK.md`](AGENTS-BLOCK.md): the block to paste into AGENTS.md
- [`WORKFLOW-BLOCK.md`](WORKFLOW-BLOCK.md): an optional work loop to paste under it
- [`skills/`](skills/): skills that teach agents the convention
- [`app/`](app/README.md): the optional board, server and `register` sync client
- [`docs/self-hosting.md`](docs/self-hosting.md): run the server for a team
- [`docs/origin.md`](docs/origin.md): where the pattern came from
- [`templates/`](templates/): task, memory, mistake, sprint and index templates
- [`examples/AGENTS.md`](examples/AGENTS.md): a real, trimmed AGENTS.md

## Roadmap

1. **Open spec** (this repo). Done: version 0.4.
2. **Skills** (this repo): the agent itself sets up, follows and checks the
   register, with no tool to install. Done, including a section for team mode.
3. **Optional app** (in [`app/`](app/README.md)): a local board, then a
   self-hosted server with locks, events and webhooks, a sync client, and
   container files with backup and restore. Built.
4. **Next:** test the team-mode block and skills with fresh agents on different
   models; try it with a real team and fix what that shows; the items under "Not
   yet" above.

None of the app is needed for the convention to work.

## Related work

- [AGENTS.md](https://agents.md): the instruction file this extends.
- [Cline Memory Bank](https://docs.cline.bot/best-practices/memory-bank.md):
  single-tool memory files, no mistakes layer.
- [Backlog.md](https://github.com/MrLesk/Backlog.md): tasks as markdown; tracking,
  not memory or lessons.
- [beads](https://github.com/steveyegge/beads): a Git-backed issue tracker for
  agents; needs its own binary.
- Mem0, Letta, Zep: API memory for apps, not files shared between coding agents.

## License

[MIT](LICENSE)
