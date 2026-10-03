# AGENTS.md — agent-register

## What this repo is

Agent Register is an open convention that gives every project a register in plain
files any coding agent can read: tasks, artifacts, memory and mistakes. This repo
holds the spec and, under `app/`, a local viewer for registers.

- `SPEC.md`: the specification. It is the source of truth for file formats, IDs,
  claims and the agent loop. Read it before changing anything that reads or
  writes `.register/`.
- `AGENTS-BLOCK.md`: the block projects paste into their own AGENTS.md.
- `templates/`: task, memory, mistake and index templates.
- `examples/AGENTS.md`: a trimmed real-world AGENTS.md.
- `docs/superpowers/specs/`: design specs for work in this repo.
- `app/`: the register viewer (TypeScript, Hono on Node, server-rendered JSX).

## Rules

- Keep this file between 50 and 120 lines. History never goes here; it goes in
  `.register/`.
- If `SPEC.md`, `AGENTS-BLOCK.md`, `templates/` and `README.md` describe the same
  thing, change them together so they never disagree.
- Commits are authored by the repo owner. Do not add co-author, session or
  "generated with" lines to commit messages or pull requests.
- Remote branches are `main` and `dev`. Do work on a feature branch; never
  force-push without being asked.
- Write in plain English. No marketing language in the spec.

## Working on the app

- Write the failing test first, then the code.
- Run `npm test` in `app/` before saying work is done, and report the result.
- `app/src/core/` must not import web code; the future CLI reuses it.
- The app only ever reads and writes inside a project's `.register/`.

## Agent Register (required for every task)

Before starting:
1. Sync .register/ from shared storage (see Sync below).
2. Read .register/tasks/index. Find this task by ID or title.
   - Found: open it. Not found: create tasks/T-<YYYYMMDD>-<initials>-<n>-<slug>.md
     and add one index line. <n> is the next number for that date and initials.
   - Claim it: set claimed_by to yourself and claimed_at to now (UTC).
   - If someone else holds a claim updated in the last 4 hours, stop and ask.
     If the claim is older, you may take it over; say so in the memory file.
3. Read memory/<task id>.md and every mistakes/ entry with status: active whose
   tags match this task. Follow their "Rule for next time".

While working:
- Never edit another task's files. Never create a second task for the same work;
  add follow-ups as children of the existing task.
- Save outputs under artifacts/<task id>/.
- At each milestone, update memory/<task id>.md and the task's updated date.

When finished:
4. Update the task file: status, artifacts, mistakes. Clear claimed_by and claimed_at.
5. Finish memory/<task id>.md: what was done, decisions, files touched, next step,
   and commit: <current HEAD>.
6. If anything went wrong, add mistakes/M-<YYYYMMDD>-<initials>-<n>-<slug>.md
   with status: active, linked to this task.
7. Update only this task's lines in each index, then sync back.

Initials: sz
Sync: none. The register is local to this machine and git-ignored.
