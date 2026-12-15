---
name: register-init
description: Use when asked to set up, add, install or adopt Agent Register in a project, when a project has no .register/ folder and the user wants tasks, memory and mistakes kept in files for coding agents, or when AGENTS.md is missing the Agent Register block.
---

# Setting up Agent Register

If `.register/` already exists, stop: do not overwrite it. Add only what is
missing below, and offer to run the register-check skill. A register made before
learnings existed lacks `.register/learnings` and `.register/index`: add those
two, and tell the user the block in `AGENTS.md` needs replacing with
[block.md](block.md) before agents will use them.

Someone with Node can do all of this with one command, `npx agent-register init`.
It is a shortcut for the steps below and is never required. It also copies these
skills into `.claude/skills/` and `.agents/skills/`.

## Ask first, if not already told

1. **Initials** of the person the agents work for (lowercase, for example `sz`).
2. **Storage:** keep `.register/` local and git-ignored (the default), sync it to
   shared storage with a command the team already uses, or commit it to Git. Do
   not commit it if it may hold secrets or personal data. Only if the user says
   their team runs an Agent Register server, there is a fourth choice: the team
   path below.

3. **Board:** whether the team tracks work on a board (Jira, Linear, Azure DevOps,
   GitHub issues), and what its ids look like. The default is none.
4. **Product documentation:** whether to add `docs/product/`, pages in plain
   English that agents keep up to date. Ask if they have not said; the default is
   no.

## Steps

1. Create the six folders, each with an `index` file holding exactly these two
   lines:

   ```
   # One line per entry, never details. Edit only your own task's lines.
   # - id | title | status | last updated | path
   ```

   The folders are `.register/tasks`, `.register/artifacts`, `.register/memory`,
   `.register/mistakes`, `.register/learnings` and `.register/sprints`. Do not
   create `.register/history`: tools create it when they first write to it.

   Then create `.register/templates/` holding `task.md`, `memory.md`,
   `mistake.md`, `learning.md` and `sprint.md`: each is the format shown for it in
   [formats.md](../agent-register/formats.md), with the example values left
   empty. An agent that has only the block copies its files from there. Skip this
   if you cannot read that file.

   Then create `.register/log` and `.register/templates/log`, each holding
   exactly these two lines. A small change adds one line to the first:

   ```
   # One line per small change, newest last. Add yours at the end; change no other line.
   # - date | what was done | who | commit | entries
   ```

   Then create the contents page `.register/index` with exactly this text:

   ```markdown
   # Register contents

   - [Tasks](tasks/index): what is being done, and by whom
   - [Learnings](learnings/index): what is known about this project
   - [Mistakes](mistakes/index): what went wrong, and the rule that prevents it
   - [Memory](memory/index): what happened on each task
   - [Artifacts](artifacts/index): what each task produced
   - [Sprints](sprints/index): which tasks are planned for when

   ## Topics
   ```

2. Add the block in [block.md](block.md) to the end of `AGENTS.md`, word for word.
   Create `AGENTS.md` if there is none. Replace the last four lines with the real
   values:

   ```
   Initials: sz
   Sync: none. The register is local to this machine and git-ignored.
   Board: none
   Project: code, in Git
   ```

   For shared storage, `Sync:` holds the command to run, for example
   `rclone sync .register remote:project/.register`. For a committed register,
   `Sync: none. The register is committed to Git.`

   `Project:` says what the folder holds and whether it is in Git. Look: build
   files or source files mean `code`; otherwise say what it is in a few words
   (`research notes`, `contracts and letters`). A `.git` in the folder or above
   it means `in Git`. For example `Project: research notes, not in Git`. The
   register is not only for code.

   `Board:` holds the board and what its ids look like, for example
   `Board: Jira, ids like SHOP-123`, or `none`.

   If the user wants the work loop as well, add [workflow.md](workflow.md) under
   the block, word for word. Ask if they have not said; the default is no.

3. `CLAUDE.md`: if it exists and does not already import `AGENTS.md`, add the line
   `@AGENTS.md` to it. If it does not exist, create it with that one line.

4. Unless the register is committed, add `.register/` to `.gitignore`.

5. Check `AGENTS.md` is between 50 and 120 lines. If it is longer, tell the user
   which parts read like history and belong in `.register/`; do not cut them
   yourself.

## An older memory folder

If the project root has a `.memory/` or `memory/` folder that agents wrote their
notes into, ask the user whether to move it into the register. Name the folder
and how many files it holds. Do not move anything without a yes: a folder called
`memory/` may be code that has nothing to do with agents. If you cannot ask, leave
it where it is and say so.

On a yes:

1. Move every file into `.register/artifacts/imported-memory/`, keeping its
   subfolders.
2. Never overwrite. If a name is taken, add ` (2)` before the extension.
3. Leave links and anything that is not an ordinary file where they are, and tell
   the user which.
4. Add one line per moved file to `.register/artifacts/index`:
   `- imported-memory | <file name> | <type, e.g. md> | <today> | artifacts/imported-memory/<path>`
5. Remove the old folder only when nothing is left in it.
6. If Git tracked the old folder, tell the user: Git now shows those files as
   deleted, and committing that removes them from the repository for everyone.

## Optional: product documentation

Only when the user wants it.

1. Add [docs.md](docs.md) to `AGENTS.md` under the block (and under the work loop,
   if that is there), word for word.
2. Create `docs/product/index.md` and `docs/product/glossary.md` with the headings
   the register-docs skill shows, and an empty `docs/product/features/` folder.
3. Add `feature.md` to `.register/templates/`, with the page format from the
   register-docs skill and empty values.
4. In `.register/templates/memory.md`, add a section `## Docs` before
   `## Files touched`.

These pages are committed with the code. Do not add `docs/` to `.gitignore`.

## Optional: the team path

Only when the user says their team runs a server. Without that, skip this section;
the default stays solo, with nothing installed. Everything here uses the `register`
command that comes with the app in this repository, installed by the user (see
`app/README.md`, "Working with a team"). Do not install it yourself.

1. The user gets a token from whoever runs the server. Never ask for it in chat and
   never write it into a file: the user runs `register login <server address>`
   themselves, and the command reads the token from their terminal.
2. If `.register/` already holds files, ask the user whether the server already has
   this project. If the operator has not imported them, they should (`project
   import`); do not link a populated folder to a project whose files differ.
3. Run `register link <project id>` in the project folder. It prints the user's
   code on the server.
4. Put that code in the block: `Initials: <the printed code>`. It is not the
   initials the user would choose.
5. Put `Sync: register sync` in the block.
6. Run `register sync` once. If it reports anything, read `.register/SYNC-NOTES.md`.
7. Offer, and do only if the user agrees, the hook that tells the agent what
   others changed: `app/hooks/claude-code-settings.json` for Claude Code,
   `app/hooks/other-tools.md` for other tools.

The block is the same text in every mode. The skill
[agent-register](../agent-register/SKILL.md) has a `team.md` that tells an agent
what changes in a linked project.

## Check before you report

Open each of these and confirm it, one at a time:

- `.register/` has six folders, each with an `index` holding the two header lines,
  the contents page `.register/index`, `.register/log` with its two header lines,
  and `.register/templates/` with six files.
- `AGENTS.md` ends with the block, with real `Initials:` and `Sync:` lines.
- `CLAUDE.md` exists and contains the line `@AGENTS.md`.
- `.gitignore` contains `.register/` (unless the register is committed).
- On the team path: `.register/.link.json` exists, `Initials:` is the code
  `register link` printed, and `Sync:` is `register sync`.
- `AGENTS.md` is 50 to 120 lines long.
- If a memory folder was moved: every moved file is under
  `.register/artifacts/imported-memory/` with a line in `artifacts/index`, and
  nothing was overwritten. If it was not moved, it is exactly as it was.

## Do not

- Create example tasks, memory, mistakes, learnings or sprints. The register
  starts empty.
- Reword the block. Agents on other tools rely on the same text.
- Add any tool, package or script. The register is folders and markdown. On the
  team path the user installs `register`; you only run it.

## Tell the user

What was created, the storage choice in effect, and that the first task starts by
asking any agent to do something: the block makes it create the task.
