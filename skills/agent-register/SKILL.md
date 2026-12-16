---
name: agent-register
description: Use when starting, resuming or finishing a full task in a project that has a .register/ folder or an "Agent Register" section in AGENTS.md or CLAUDE.md, before changing any file. A full task is one with a task file, or one that needs one. A small change, as the Agent Register block in AGENTS.md defines it, follows that block alone and does not need this skill. Also use when something went wrong during a task, when handing work to another agent or session, or when a task's claim, memory or index lines need updating.
---

# Agent Register

The register is the only thing the next agent gets from you. What you learned and
did not write there is gone when this session ends.

A task is any request that changes files or produces something someone will use.
A question or a discussion needs no entry.

The register is not only for code. The `Project:` line at the end of the block in
AGENTS.md says what this folder holds. When it says the project is not code
(research, documents, data, plans), everything below still applies, read this
way: "files touched" are the documents you changed; there may be no tests to
run and no build; a learning is a fact about the subject or about how the work
is done here; a mistake is something that cost a redo. When it says "not in
Git", skip every step that names a commit.

## Small change?

Check this first. A change is small when all three are true:

1. The request names no task or board item and resumes no earlier work.
2. You will finish it in this session.
3. Nothing will be left for the next agent to continue. (A fact the next agent
   needs about the project is a learning. Writing one does not make it a task.)

If any is false, or you are in doubt, or `.register/.link.json` exists, it is a
full task: go to Start.

For a small change, do only this, and skip everything under Start: no task
file, no claim, no memory file.

- Run the Sync command, if there is one. Read `mistakes/index` and
  `learnings/index` and follow the matching active lines (steps 3 and 4 under
  Start say how). Do the work.
- At the end, give all three:
  1. A mistake or none: if something went wrong that `mistakes/index` does not
     cover, write it ([mistakes.md](mistakes.md)) with `task: log`.
  2. A learning or none: for each fact about the project you were told or found
     that the code does not show and `learnings/index` does not say, write it
     ([learnings.md](learnings.md)) with `task: log`. A decision the user gave
     you is such a fact. What anyone can read in the code is not.
  3. One line at the end of `.register/log`, written after your last commit,
     with the dash, all five fields and your agent name before your initials:

     ```
     - <date> | <what was done> | <agent>/<initials> | <short HEAD> | <their ids or none>
     ```

     `<agent>` is the name of the tool you are, for example `codex/sz` or
     `claude-code/sz`. `<short HEAD>` is `git rev-parse --short HEAD`; `-` when the
     project is not in Git; the HEAD you worked on followed by ` not committed`
     when your tool refuses to commit. A refused commit does not make it a full
     task. The last field holds only the IDs of the mistakes and learnings you
     wrote, separated by a space, or the single word `none`
     ([formats.md](formats.md)). If the file is missing, create it with the two
     header lines from `.register/templates/log` first.
- Sync back. Do not create a task file or a memory file, and do not claim
  anything.

If it stops being small (you will not finish, your context is about to be
compacted, a second request builds on it), open a full task now: go to Start,
and write what you have done so far in its memory file. Write no log line.

## Start: four reads and two writes, before you open any source file

A user in a hurry does not change this. It takes a minute, and a rule you did not
read can make the whole task wrong.

Run the Sync command from AGENTS.md first, if it has one. Then, if
`.register/SYNC-NOTES.md` exists, read it and do what it says before anything
else; delete it when you have.

If `.register/.link.json` exists, this project is linked to a team server: read
[team.md](team.md) as well. Nothing below changes; team.md adds to it.

**Read**

1. `.register/tasks/index`. Open the matching task. If there is none, create it
   ([formats.md](formats.md); the same formats are files in
   `.register/templates/` when the project has that folder). Work that follows on from an existing task goes
   under that task's `## Children`, never in a new task.
2. `memory/<task id>.md`, to the end.
3. `.register/mistakes/index`. Every line marked `active` that shares a tag with
   your task is a rule you must follow. Lines marked `superseded` or `promoted`
   are not; skip them even when their tags match. If a line has no rule in it,
   open the file and read "Rule for next time".
4. `.register/learnings/index`, if the folder exists. Every `active` line that
   shares a tag with your task is something already known about the project: use
   it. Skip a line whose ID another line names after `supersedes`. Open the file
   when the line is not enough.

**Write**

5. The claim, in the task file. Look at `claimed_by` first:

   | `claimed_by` is | Do |
   | --- | --- |
   | empty | Set it to `<agent>/<initials>` and `claimed_at` to now (UTC). |
   | your own agent and initials | Continue. Set `claimed_at` to now. |
   | someone else, and the task or its memory changed in the last 4 hours | Stop and ask the user. |
   | someone else, older than that | Take it over: set both fields to yours. |

   Then run the Sync command, if there is one. With a server this grants or
   refuses your claim before you have done any work. If the sync restores the file
   and writes `SYNC-NOTES.md`, someone else holds the card: pick another task.

6. A start line, added at the end of the memory file's `## Done` section:

   ```
   - 2026-10-05 claude-code/sz started. Took over from codex/sz, whose claim of 2026-10-02 had expired. Rules loaded: M-20260926-ak-1. Learnings read: L-20261120-ak-1.
   ```

   It always has the date, who you are, `Rules loaded:` with the ID of every
   rule from step 3, and `Learnings read:` with the ID of every learning from
   step 4, each or `none`. The "Took over" sentence is there only when you
   took a claim over.

Now open the source files.

## While working

- **Checkpoint** when a decision is made, a fix lands, or before a long step: add
  to the memory file and set the task's `updated` date.
- **Before context is lost** (your tool says it is about to compact the
  conversation, or the session is ending), write a full checkpoint
  ([handoff.md](handoff.md)). After a compaction, re-read the task's memory file
  before doing anything else.
- **If AGENTS.md has a Work loop,** follow it. `phase:` goes in the memory file's
  front matter. `research.md` and `plan.md` are artifacts: list them in the task
  file and in `artifacts/index`.
- **Add to the memory file; do not replace it.** Keep what earlier agents wrote.
  If an earlier entry turned out wrong, correct it where it stands and say what
  was wrong with it.
- Save outputs under `artifacts/<task id>/`.
- **If AGENTS.md has a `Board:` that is not `none`** and the request names an
  item on it (a task, a bug or a sprint id), put the id in the task's `refs` and
  in your commit messages.
- **If AGENTS.md has a "Product documentation" section** and the task changes
  what a feature does, its page changes in the same commit: load the register-docs
  skill.
- Touch only this task's files and this task's index lines.
- **When something goes wrong, record it then,** not at the end. If you had to
  undo or redo an edit because of something the repository did not tell you, that
  is a mistake entry: [mistakes.md](mistakes.md).
- **A learning you read that turns out wrong is not yours to edit.** Write a new
  one that supersedes it: [learnings.md](learnings.md).

## Finish

1. Task file: set `status`, list `artifacts`, `mistakes` and `learnings` (each a
   path, such as `learnings/L-20261206-sz-1-codes-from-csv.md`). Do not empty the
   claim yet.
2. Memory file: write it for a reader with no chat history
   ([handoff.md](handoff.md)). If the project is in Git, set `commit` to
   `git rev-parse --short HEAD`, read after your last commit. If it is not in Git
   (the `Project:` line in AGENTS.md says so), leave `commit` empty and skip
   everything here that names a commit. If your tool refuses to commit (a sandbox that will
   not let you write to `.git`, for example), that is not your failure and not a
   mistake entry: set `commit` to the HEAD you worked on, write "not committed"
   with the list of changed files under "Files touched", tell the user, and carry
   on with every step below. The task still ends `in review` or `done`; it is
   not left `in progress` or `blocked` because of the commit.
3. Learnings: if this task taught something about the project that the next
   agent would have to rediscover, and `learnings/index` does not already say it,
   add a learning ([learnings.md](learnings.md)). Read what you wrote under
   "Decisions" and "Done" and ask of each fact: would the next agent working on
   this code need it, even on a different task? If yes, it is a learning. The
   memory file is read only by whoever continues this task; a learning is read
   by everyone who works on that part of the project. Then fill the memory
   file's `## Learned` section: a link to each learning you wrote, or `none`. It
   is never left empty.
4. Index lines: update this task's line in `tasks/index` **and** `memory/index`,
   and add a line in `artifacts/index`, `mistakes/index` and `learnings/index` for
   each thing you added. Change no other line.
5. Empty `claimed_by` and `claimed_at` in the task file, last (keep the two field
   names in the file). In a project with a server, a card cannot be written to
   once you have let go of it.
6. Check, and fix anything that fails:
   - Each of this task's index lines matches its file (title, status, date).
   - Every path in the task's `memory`, `artifacts`, `mistakes` and `learnings`
     fields exists.
   - `claimed_by` and `claimed_at` are empty.
   - In Git: the memory file's `commit` is the current HEAD.
7. Run the Sync command, if there is one.
