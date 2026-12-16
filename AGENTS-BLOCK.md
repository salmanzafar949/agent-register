## Agent Register (required for every task)

A task is any request that changes files or produces something someone will use.
Questions and discussion need no entry. You are reading this file now: do not open it again.
If .register/SYNC-NOTES.md exists, read it, act on it, then delete it.
Small change: the request names no task or board item and resumes no earlier
work; you will finish it in this session; nothing will be left for the next agent
to continue. Otherwise, or in doubt, or if .register/.link.json exists: a full task.
A small change has no task file, claim or memory file and skips the steps below:
- Sync, then read mistakes/index and learnings/index as in step 3. Do the work.
- Then, after your commit, write a mistake (step 6) or none, and a learning (step 7)
  for each project fact you were told or found that the code does not show, or none.
  Both have task: log in place of a task id, and nothing links to them but your log line.
- Last, add this line at the end of .register/log (copy .register/templates/log if missing):
  - <date> | <what was done> | <agent>/<initials> | <short HEAD> | <their ids or none>
  <short HEAD> is - when not in Git. If your tool refuses to commit, add " not committed"
  after it: that does not make it a full task. Then sync back.
- If it stops being small, start at step 1, put what you did in the task's memory
  file, and write no log line.
Full task: load the agent-register skill if you have it; if not, the steps below are
complete on their own. Every register file copies its format from .register/templates/.
An id never includes the slug. An index line is: - <id> | <title> | <status> | <date> | <path>

Before starting:
1. Sync .register/ from shared storage (see Sync below).
2. Read .register/tasks/index. Find this task by ID or title.
   - Found: open it. Not found: create tasks/T-<YYYYMMDD>-<initials>-<n>-<slug>.md
     and add one index line. <n> is the next number for that date and initials.
     If the request names an item on the team's board (Board below), put its id
     in the task's refs and in your commit messages.
   - Claim it: set claimed_by to <agent>/<initials> and claimed_at to now (UTC), then
     sync. If it restores the file and writes SYNC-NOTES.md, pick another task.
   - If someone else holds a claim updated in the last 4 hours, stop and ask.
     If the claim is older, you may take it over; say so in the memory file.
3. Read memory/<task id>.md. Read mistakes/index and follow the rule on every
   active line whose tags match this task; open the file if the rule is unclear.
   Read learnings/index the same way: matching active lines are what is already
   known. Skip a line that another line supersedes.

While working:
- Never edit another task's files or create a second task for the same work:
  follow-ups are children of the existing task. Outputs go in artifacts/<task id>/.
- When a decision is made, a fix lands, or before a long step, update
  memory/<task id>.md and the task's updated date.
- Before your context is compacted or the session ends, write everything the
  next session needs that is not yet in memory. After a compaction, re-read it.

When finished:
4. Update the task file: status, artifacts, mistakes, learnings.
5. Finish memory/<task id>.md: Done, Decisions, Learned, Files touched, Next step,
   and, if the project is in Git, commit: <current HEAD>. Under Learned, list
   each fact about the project, not only about this task, that the next agent
   working here would need, or write none. If you cannot commit (your tool refuses),
   write "not committed" under Files touched and finish all the same: not a mistake.
6. If anything went wrong that mistakes/index does not already cover, add
   mistakes/M-<YYYYMMDD>-<initials>-<n>-<slug>.md with status: active, linked to
   this task. Its index line carries the rule in one sentence and its tags:
   - <id> | <rule> | active [tags] | <date> | <path>.
7. For each fact under Learned that learnings/index does not already say, add
   learnings/L-<YYYYMMDD>-<initials>-<n>-<slug>.md linked to this task, and link
   it from the memory file. Its index line carries the fact in one sentence:
   - <id> | <learning> | active [tags] | <date> | <path>. Never edit a learning with
   other initials: write a new one with supersedes: [<its id>], and put "supersedes
   <its id>" after its tags on the index line. If its first tag is new, add it under
   Topics in .register/index.
8. Update only this task's lines in each index.
9. Empty claimed_by and claimed_at, last. Check: index lines match the files,
   every linked path exists, the claim is empty, and in Git the commit is the
   current HEAD. Then sync back.

Initials: <your initials, e.g. sz; with a team server, the code it gave you>
Sync: <command for your storage, e.g. rclone sync .register remote:project/.register, or register sync with a team server>
Board: <your team's board and what its ids look like, e.g. Jira, SHOP-123; or none>
Project: <code, or what this folder holds if it is not code; then: in Git, or not in Git>
