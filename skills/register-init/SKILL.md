---
name: register-init
description: Use when asked to set up, add, install or adopt Agent Register in a project, when a project has no .register/ folder and the user wants tasks, memory and mistakes kept in files for coding agents, or when AGENTS.md is missing the Agent Register block.
---

# Setting up Agent Register

If `.register/` already exists, stop: do not overwrite it. Add only what is
missing below, and offer to run the register-check skill.

## Ask first, if not already told

1. **Initials** of the person the agents work for (lowercase, for example `sz`).
2. **Storage:** keep `.register/` local and git-ignored (the default), sync it to
   shared storage with a command the team already uses, or commit it to Git. Do
   not commit it if it may hold secrets or personal data.

## Steps

1. Create the five folders, each with an `index` file holding exactly these two
   lines:

   ```
   # One line per entry, never details. Edit only your own task's lines.
   # id | title | status | last updated | path
   ```

   The folders are `.register/tasks`, `.register/artifacts`, `.register/memory`,
   `.register/mistakes` and `.register/sprints`. Do not create
   `.register/history`: tools create it when they first write to it.

2. Add the block in [block.md](block.md) to the end of `AGENTS.md`, word for word.
   Create `AGENTS.md` if there is none. Replace the last two lines with the real
   values:

   ```
   Initials: sz
   Sync: none. The register is local to this machine and git-ignored.
   ```

   For shared storage, `Sync:` holds the command to run, for example
   `rclone sync .register remote:project/.register`. For a committed register,
   `Sync: none. The register is committed to Git.`

   If the user wants the work loop as well, add [workflow.md](workflow.md) under
   the block, word for word. Ask if they have not said; the default is no.

3. `CLAUDE.md`: if it exists and does not already import `AGENTS.md`, add the line
   `@AGENTS.md` to it. If it does not exist, create it with that one line.

4. Unless the register is committed, add `.register/` to `.gitignore`.

5. Check `AGENTS.md` is between 50 and 120 lines. If it is longer, tell the user
   which parts read like history and belong in `.register/`; do not cut them
   yourself.

## Check before you report

Open each of these and confirm it, one at a time:

- `.register/` has five folders, each with an `index` holding the two header lines.
- `AGENTS.md` ends with the block, with real `Initials:` and `Sync:` lines.
- `CLAUDE.md` exists and contains the line `@AGENTS.md`.
- `.gitignore` contains `.register/` (unless the register is committed).
- `AGENTS.md` is 50 to 120 lines long.

## Do not

- Create example tasks, memory, mistakes or sprints. The register starts empty.
- Reword the block. Agents on other tools rely on the same text.
- Add any tool, package or script. The register is folders and markdown.

## Tell the user

What was created, the storage choice in effect, and that the first task starts by
asking any agent to do something: the block makes it create the task.
