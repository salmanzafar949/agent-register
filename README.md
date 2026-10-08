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
  team.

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
| [`agent-register`](skills/agent-register/SKILL.md) | Work a task: claim it, load its memory and matching rules, checkpoint, record a mistake, hand off. |
| [`register-init`](skills/register-init/SKILL.md) | Set up the register in a project. |
| [`register-check`](skills/register-check/SKILL.md) | Audit a register: index drift, broken links, expired claims, malformed files. |

To install, copy the folders into the place your agent reads skills from:

```bash
mkdir -p .agents/skills && cp -R path/to/agent-register/skills/* .agents/skills/
```

Claude Code reads `.claude/skills/`; Codex, Copilot CLI and Gemini CLI read
`.agents/skills/`. Use `~/.claude/skills/` or `~/.agents/skills/` to have them in
every project.

## Viewer

[`app/`](app/README.md) is a local web app for browsing, searching and editing a
project's register. It reads and writes the same files and flags expired claims,
broken links and index lines that are out of date. It is optional: the
convention never needs it.

## Contents

- [`SPEC.md`](SPEC.md): the full specification
- [`AGENTS-BLOCK.md`](AGENTS-BLOCK.md): the block to paste into AGENTS.md
- [`WORKFLOW-BLOCK.md`](WORKFLOW-BLOCK.md): an optional work loop to paste under it
- [`skills/`](skills/): skills that teach agents the convention
- [`templates/`](templates/): task, memory, mistake, sprint and index templates
- [`examples/AGENTS.md`](examples/AGENTS.md): a real, trimmed AGENTS.md

## Roadmap

1. **Open spec** (this repo).
2. **Skills** (this repo): the agent itself sets up, follows and checks the
   register, with no tool to install.
3. **Optional companions:** a local viewer for browsing and editing a register
   (in [`app/`](app/README.md)), and later a live tracker with claims and
   notifications. They read and write the same files and are never needed for
   the convention to work.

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
