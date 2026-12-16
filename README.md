# Agent Register

**Shared memory for AI agents, in plain files.** Tasks, learnings, mistakes,
memory and artifacts that Claude Code, Codex, Cursor, Grok Build, DeepSeek or any
other agent can read, so context survives between sessions, between tools and
between teammates.

```bash
npx agent-register init
```

Built for coding agents first, and not only for code: a folder of research,
documents or data can have a register too. The installer looks at the folder,
says whether it found a code project and whether it is in Git, and the steps that
name a commit are skipped where there is no Git.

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

- **Zero tooling.** Folders, markdown and a short block of instructions. The
  installer only saves typing: you can set everything up by hand, and nothing
  here ever becomes required.
- **Vendor-neutral.** Used on real work across Claude Code, Codex, Cursor,
  Antigravity and DeepSeek, with each agent picking up where another left off.
- **Learnings build up.** What an agent finds out about the project (why a module
  is built the way it is, which command really runs the tests) is written once,
  in one small file, and the next agent on that part of the project reads it.
- **Mistakes are first-class.** Each failure is recorded with a root cause and a
  rule, linked to its task. The rule sits in the mistakes index, so an agent reads
  every rule that applies to its task from one file.
- **Built for parallel agents.** One ID per task; IDs never come from a shared
  counter; agents edit only their own task's lines.
- **Works solo or as a team.** Local folder alone; sync it to shared storage for a
  team; or, if a team wants locks that are enforced and live news, run the
  optional server in [`app/`](app/README.md) (see "Three ways to run").

## Does it help? A benchmark

The real Claude Code and Codex, five chained tasks, a fresh session per task,
with the register and without it, three chains each. Details and limits are in
[`bench/RESULTS.md`](bench/RESULTS.md); anyone can run it again.

| | Without | With the register |
| --- | --- | --- |
| Same machine: tasks passed | 15 of 15 | 15 of 15 |
| Same machine: client decisions told once and needed later, kept | 11 of 12 | 12 of 12 |
| Same machine: cost per chain | $0.58 | $0.90 |
| **Each task on a different machine: decisions kept** | **0 of 12** | **12 of 12** |
| **Claude Code starts, Codex takes over: decisions Codex kept** | **0 of 9** | **9 of 9** |
| Codex starts, Claude Code takes over: decisions Claude Code kept | 8 of 9 | 9 of 9 |

If you only ever use one tool on one machine, that tool's own memory does nearly
as well, and with the 0.5 block the register cost 55 to 66 percent more. Since
0.6 a small change leaves one line in a log in place of a task: in run 7 the
register cost 15 percent more than no register in a folder Claude Code trusts,
and 22 percent in one it does not, where the agent has to open the instruction
file itself. The costs in the table above are from the earlier runs. The register earns its
cost when work moves: to a teammate, to another machine, or to another tool,
including one person who switches between Claude Code, Codex, Cursor and others.
A tool's own memory stays inside that tool, on that machine. The register is
files in the project, so whichever agent opens the project next reads the same
thing.

When Claude Code was told the client's decisions and Codex took over, Codex kept
every one with the register and none without: they were in Claude Code's private
memory. The other way round the gap nearly closed, because Codex, with no
register, wrote the decisions into the project's instructions file, where Claude
Code read them. So without the register it depends on the habits of whichever
tool went first. With it, every tool writes to the same place and reads from it.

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
    ├── index          # the contents page: links to everything below
    ├── log            # one line per small change
    ├── tasks/         # one file per task: goal, status, claim
    ├── artifacts/     # what each task produced
    ├── memory/        # what was done and decided on each task, and the handoff
    ├── mistakes/      # what went wrong, root cause, rule for next time
    ├── learnings/     # what is known about the project, one fact per file
    ├── sprints/       # optional: which tasks are planned for when
    └── history/       # optional: every change to a task, written by tools
```

A task can have subtasks, each with its own file, status and claim, so several
agents can work on parts of one task. A task moves through `open`,
`in progress`, `in review` and `done`, or is `blocked` or `dropped`, and can carry
a priority and a sprint.

Every agent follows the same loop: **fetch → find the task → load its memory,
matching mistakes and learnings → work → checkpoint → write back.**

### Small changes

Not every change needs a task. When a request names no existing task or board
item, the agent expects to finish it in the session, and nothing will be left
for the next agent to continue, the agent reads the mistakes and learnings
indexes, does the work, and adds one line to `.register/log`:

```
# - date | what was done | who | commit | entries
- 2026-12-15 | Norway (NO) is charged 25% tax | claude-code/sz | 3f2a91c | none
```

There is no task file, no claim and no memory file. A mistake or a learning is
still written when there is one. In doubt, the change is a task, and work that
grows part-way becomes one. A project linked to a team server does not use this
yet.

### Learnings

A learning is one thing that is true about the project and that the next agent
could not find in a minute from the code. Each is a small file with its author's
initials in the name, listed in one line in `learnings/index` and grouped by topic
on the contents page. Files link to each other with plain markdown links.

Only its author edits a learning. Anyone else who finds one wrong writes a new one
that says which it replaces. Because no two people ever write the same learning
file, one person's learning cannot be overwritten by another's, whatever a team
syncs with. Two people must not use the same initials for this to hold.
`learnings/index` and the contents page are shared files, like every index: a line
can be lost when two agents write at once, and it is rebuilt from the learning
files, so nothing that was learned goes with it.
A fact is written in one place: a task's memory links to a learning and does not
repeat it.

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

In your project folder:

```bash
npx agent-register init
```

It asks for your initials and how the register is shared, then creates
`.register/` (with the file formats in `.register/templates/`, for agents to
copy), adds the block to `AGENTS.md`, writes the pointer file a tool needs when it
does not read `AGENTS.md` itself, and copies the skills into `.claude/skills/` and
`.agents/skills/` (`--no-skills` leaves them out). It never replaces a file that
exists, so it is safe to run again; on an older register it adds what is missing.
If the project has a `.memory/` or `memory/` folder from before, it asks whether
to move it into `.register/artifacts/imported-memory/`, and moves nothing without
a yes (with no terminal, pass `--import-memory .memory`).
The package is [`agent-register` on npm](https://www.npmjs.com/package/agent-register).
To try what is on the `dev` branch before it is released, run it straight from
GitHub: `npx github:salmanzafar949/agent-register#dev init`. An agent or a script
can pass everything as flags: `npx agent-register init --initials sz --sync none`
(`--help` lists them).

Then ask your agent to start a task.

**Claude Code** users can also install the skills as a plugin:

```bash
claude plugin marketplace add salmanzafar949/agent-register
claude plugin install agent-register@agent-register
```

or, inside Claude Code 2.1.275 or later,
`/plugin install agent-register --marketplace salmanzafar949/agent-register`.

**No Node?** Paste this into any agent: *Read
https://github.com/salmanzafar949/agent-register/blob/main/skills/register-init/SKILL.md
and set up Agent Register in this project.*

**By hand:**

1. Create the folders:
   ```bash
   mkdir -p .register/{tasks,artifacts,memory,mistakes,learnings,sprints}
   for d in tasks artifacts memory mistakes learnings sprints; do
     printf '# - id | title | status | last updated | path\n' > .register/$d/index
   done
   ```
   Copy [`templates/contents.md`](templates/contents.md) to `.register/index`,
   [`templates/log`](templates/log) to `.register/log`, and the format files
   (`task.md`, `memory.md`, `mistake.md`, `learning.md`, `sprint.md`, `log`) from
   [`templates/`](templates/) into `.register/templates/`.
2. Paste [`AGENTS-BLOCK.md`](AGENTS-BLOCK.md) into your `AGENTS.md`. Fill in your
   initials and sync command. For Claude Code, create `CLAUDE.md` with the one
   line `@AGENTS.md`.
   With a team server, `Initials:` is the code the server gave you and `Sync:` is
   `register sync` (see [`docs/self-hosting.md`](docs/self-hosting.md)).
   Optionally paste [`WORKFLOW-BLOCK.md`](WORKFLOW-BLOCK.md) under it: a work loop
   (research, approach, build, review, done) where every phase ends in a file, so
   a new or compacted session can continue from the register.
3. Add `.register/` to `.gitignore`, or commit it (see the spec, section 2).
4. Ask your agent to start a task.

### Which file each tool reads

The block lives once, in `AGENTS.md`. Most tools read that file themselves.

| Tool | Reads | What `init` writes |
| --- | --- | --- |
| [Codex](https://developers.openai.com/codex/guides/agents-md) | `AGENTS.md` | nothing |
| [Cursor](https://cursor.com/docs) | `AGENTS.md` (not confirmed from Cursor's own documentation; it has worked in real use) | nothing |
| [Grok Build](https://docs.x.ai/build/features/project-rules) | `AGENTS.md`, also `CLAUDE.md` | nothing |
| [GitHub Copilot](https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions) | `AGENTS.md` | nothing |
| [Windsurf](https://docs.windsurf.com/windsurf/cascade/agents-md) | `AGENTS.md` | nothing |
| [Antigravity](https://antigravity.google/docs/rules) | `AGENTS.md` or `GEMINI.md` | nothing |
| [Claude Code](https://code.claude.com/docs/en/memory) | `CLAUDE.md` | `CLAUDE.md` with the line `@AGENTS.md` |
| [Gemini CLI](https://geminicli.com/docs/cli/gemini-md/) | `GEMINI.md` | `GEMINI.md` with the line `@./AGENTS.md`, when the project uses Gemini or you pass `--tools gemini` |

Checked on 2026-12-06. The list is one file, [`cli/tools.mjs`](cli/tools.mjs).

## Product documentation (optional)

```bash
npx agent-register init --docs
```

adds `docs/product/` to the repository: one page per feature, a product page with
a graph of how the features depend on each other, and a glossary. Agents keep it
up to date: a task that changes what a feature does changes its page in the same
commit, and each page lists the tasks that built or changed it.

The pages are for a person who does not write code. They follow the main rules
of Simplified Technical English, the controlled English of aircraft manuals:
short sentences, the active voice, one instruction per sentence, one meaning for
each word. They are written to those rules; they do not claim ASD-STE100
compliance, which also needs its approved dictionary. The format is in
[SPEC.md](SPEC.md), section 11.

## Working with a board

If your team tracks work on Jira, Linear, Azure DevOps or GitHub issues, say so
when you set up:

```bash
npx agent-register init --board "Jira, ids like SHOP-123"
```

The block then carries a `Board:` line. When you ask an agent to work on
`SHOP-123`, it puts that id in the register task's `refs` and in its commit
messages, so a task, a bug or a sprint on the board can be followed to the
register and back. Nothing calls the board: the ids are text.

## Skills

The block is enough on its own. The skills in [`skills/`](skills/) teach an agent
the parts the block has no room for. Each is a markdown file the agent reads;
nothing runs.

| Skill | Use it to |
| --- | --- |
| [`agent-register`](skills/agent-register/SKILL.md) | Work a task: claim it, load its memory, matching rules and learnings, checkpoint, record a mistake or a learning, hand off. Has a short guide for projects linked to a server. |
| [`register-init`](skills/register-init/SKILL.md) | Set up the register in a project, solo by default, or linked to a team server if you have one. |
| [`register-check`](skills/register-check/SKILL.md) | Audit a register: index drift, broken links, expired claims, malformed files. |
| [`register-docs`](skills/register-docs/SKILL.md) | Write and update product documentation: a page per feature in plain English, a feature graph and a glossary. Only for projects that turn it on. |

`npx agent-register init` copies them into the project. In Claude Code, the plugin
above installs them for every project. To do it by hand, copy the folders into
the place your agent reads skills from:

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
- [`DOCS-BLOCK.md`](DOCS-BLOCK.md): optional product documentation, to paste under it
- [`skills/`](skills/): skills that teach agents the convention
- [`cli/`](cli/): the installer behind `npx agent-register init`
- [`.claude-plugin/`](.claude-plugin/): the Claude Code plugin and its marketplace
- [`app/`](app/README.md): the optional board, server and `register` sync client
- [`docs/self-hosting.md`](docs/self-hosting.md): run the server for a team
- [`docs/origin.md`](docs/origin.md): where the pattern came from
- [`templates/`](templates/): task, memory, mistake, learning, sprint, index and
  contents page templates
- [`examples/AGENTS.md`](examples/AGENTS.md): a real, trimmed AGENTS.md

## Releasing

Work happens on `dev`. Every push to `dev` runs the checks
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): the convention and
installer tests on Node 20, 22 and 24, and the app's tests.

A merge into `main` that changes anything the package ships publishes it to npm
([`.github/workflows/publish.yml`](.github/workflows/publish.yml)). The checks are
not run a second time when they passed on `dev` for the same files. The version
is set by the workflow: one patch step above the newest on npm, written back to
`main` and `dev` and tagged. For a minor or major release, set the version in
`package.json` on `dev` to the one you want, or start the workflow by hand and
choose the step.

## Roadmap

1. **Open spec** (this repo). Done: version 0.6, which adds a quick path for small
   changes to 0.5's learnings and contents page.
2. **Skills** (this repo): the agent itself sets up, follows and checks the
   register, with no tool to install. Done, including a section for team mode.
3. **Optional app** (in [`app/`](app/README.md)): a local board, then a
   self-hosted server with locks, events and webhooks, a sync client, and
   container files with backup and restore. Built. The server carries learnings
   and lets only a learning's author change it.
4. **Installer and plugin**: `npx agent-register init` and a Claude Code plugin.
   Built and published to npm.
5. **Next:** test the team-mode block and skills with fresh agents on different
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
