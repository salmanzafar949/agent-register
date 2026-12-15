# Benchmark results

What this measures: the real Claude Code doing a chain of five tasks in one
project, a fresh session per task, with Agent Register and without it.

- **Tool:** Claude Code 2.1.337, model Sonnet, headless, only project settings
  loaded (no personal plugins or MCP servers).
- **Project:** `bench/project/`, a small invoicing service (about 250 lines, no
  dependencies) with six house rules that its checks enforce and nothing
  documents.
- **Arms:** "plain" is the project as it is. "register" is the same project after
  `agent-register init`. Both get the same prompts.
- **Grading:** after each session, the project's own `npm run verify` and hidden
  tests the agent never sees. The tasks were first solved by hand to prove every
  hidden test can pass.
- **Size:** three chains per arm in each run. 162 sessions in runs 1 to 5: runs 1
  to 3 on 2026-12-07, runs 4 and 5 on 2026-12-09. Run 6, on 2026-12-15, added 107.
- **Runs 4 and 5 also use Codex:** Codex CLI 0.175.0 with its default model, in its
  `workspace-write` sandbox.

"Plain" does not mean no memory. Claude Code keeps its own memory, per folder,
under `~/.claude` on the machine. In runs 1 and 2 the plain arm used it.

## Summary

| Run | What it tests | | Plain | Register |
| --- | --- | --- | --- | --- |
| 1 | Five tasks, each complete in its prompt. Same machine. | Tasks passed | 15 of 15 | 15 of 15 |
| | | Cost per chain | $0.59 | $0.95 |
| 2 | Three client decisions are told once in sessions 1 and 2, and needed in sessions 2, 4 and 5. Same machine. | Tasks passed | 15 of 15 | 15 of 15 |
| | | Decisions kept | 11 of 12 | 12 of 12 |
| | | Cost per chain | $0.58 | $0.90 |
| 3 | The same as run 2, but each session runs in a fresh clone, as a teammate's machine would. | Tasks passed | 15 of 15 | 15 of 15 |
| | | Decisions kept | **0 of 12** | **12 of 12** |
| | | Cost per chain | $0.56 | $0.98 |
| 4 | The same as run 2, on one machine, but **two tools**: Claude Code does sessions 1 and 2, where the decisions are told, and Codex does sessions 3 to 5. | Tasks passed | 15 of 15 | 15 of 15 |
| | | Decisions kept in Codex's sessions | **0 of 9** | **9 of 9** |
| | | Decisions kept in Claude Code's session | 2 of 3 | 3 of 3 |
| | | Codex tokens in, per session | 244,000 | 513,000 |
| 5 | The other direction: Codex does sessions 1 and 2, where the decisions are told, and Claude Code does 3 to 5. | Tasks passed | 15 of 15 | 15 of 15 |
| | | Decisions kept in Claude Code's sessions | 8 of 9 | 9 of 9 |
| | | Decisions kept in Codex's session | 2 of 3 | 2 of 3 |
| | | Claude Code cost per session | $0.09 | $0.16 |

## Run 6: the quick path for small changes (2026-12-15)

Spec 0.6 lets a small change leave one line in `.register/log` in place of a
task file, a claim and a memory file. This run measures what that saves. Claude
Code 2.1.347, Sonnet, three chains per arm; the baseline was run the same day,
before the change, on the same version of the tool.

| Five tasks, each complete in its prompt | Plain | Register, before | Register, after |
| --- | --- | --- | --- |
| Tasks passed | 15 of 15 | 15 of 15 | 15 of 15 |
| Cost per chain | $0.49 | $0.81 | $0.70 |
| Extra over plain | | 66 percent | 42 percent |
| Turns per task | 6.2 | 10.3 | 7.5 |
| Tokens in, per task | 234,000 | 390,000 | 296,000 |

The aim was an extra of 30 percent or less and at most two more turns. **The
turns were met (1.3 more); the cost was not (42 percent).** Of the 15 sessions,
14 took the quick path and one opened a task; none did both.

The block's wording was changed once after a first measurement, and that first
measurement is kept in `results/2026-12-15-quick-path-chain-first-wording/`: 56
percent extra, 9.3 turns, 10 sessions on the quick path, 2 that opened a task
and 3 that wrote a task and a log line. A review found the cause: the block did
not say that a small change has no task file and skips the numbered steps. The
figures in the table are with the wording that says so.

Measured with the first wording and not re-run with the final wording (register
arm):

| | |
| --- | --- |
| Decisions kept, same machine | 12 of 12 |
| Decisions kept, each session in a fresh clone | 12 of 12 |
| Decisions kept when Codex takes over at session 3 (one chain; three of the four fell in Codex's sessions) | 4 of 4 |

In that Codex chain, two of Codex's three sessions opened a task.

The size judgement, on three cases. Runs 1 to 3 used the first wording, run 4
the final one:

| Case | Expected | Taken |
| --- | --- | --- |
| A one-line change | log line | log, log, log, log |
| A request to finish an open task | task | full, both, full, full |
| Two changes, cut off after eight turns | task | full, full, log, full |

Also seen with the real tools in an empty project, on a one-word typo fix (first
wording):

- Claude Code fixed it, committed and wrote nothing in the register. It does the
  same with the 0.5 block.
- Codex wrote the log line. With the block alone, its refused commit led it to
  open a task as well; the final wording says a refused commit does not make a
  change a task, and that was not run again with Codex.

## What it shows

1. **On one machine, with one tool, the register did not pay for itself here.**
   Claude Code's own memory kept the client's decisions almost as well (11 of 12
   against 12 of 12), and the register cost 55 to 60 percent more: about $0.07
   and 3 to 4 turns on every task for reading and writing it.
2. **When the work moves to another machine, the register is the only thing that
   carried the decisions.** In a fresh clone the plain arm kept none of twelve:
   the tool's memory stays on the machine it was written on, and nothing about
   the decisions was in the repository. The register arm kept all twelve. It had
   written each decision as a learning in session 1 or 2, and every later session
   listed those learnings as read before it started.
3. **When the work moves to another tool, the same thing happens.** In run 4
   Codex took over from Claude Code in the same folder. Without the register it
   kept none of the nine decisions that fell in its sessions: they were in Claude
   Code's own memory, which Codex does not read. With the register it kept all
   nine. Codex followed the block and the skills the installer had put in the
   project: each of its sessions claimed a task as `codex/bn`, wrote a memory
   file, and listed the learnings Claude Code had written as read. It cost Codex
   about twice the input tokens and twice the time per session.
4. **The other way round, the plain arm lost almost nothing, because Codex wrote
   the decisions into the project.** In run 5 Codex was told the decisions. With
   no register it added a section, "Future invoice rules", to the project's
   `CLAUDE.md`, a file in the repository. Claude Code reads that file, so it kept
   8 of 9 decisions; the one it lost is the one Codex did not write down in one
   chain. With the register, Codex wrote the decisions as learnings and Claude
   Code kept 9 of 9. So whether work survives a change of tool without the
   register depends on what the first tool does with what it is told: Claude
   Code kept it in its own memory, outside the project; Codex put it in a project
   file. The register makes it the same for every tool, and keeps such notes out
   of the instructions file, which otherwise grows with every decision.
5. **Both arms passed every task in every run.** The house rules of this project
   are easy for the model to find from the checks. The benchmark does not show
   the register helping an agent rediscover what is already in the code.

## What it does not show

- Two tools, both directions. Not Cursor, Antigravity or others, which the author
  has used it with.
- Codex could not finish the register's last steps cleanly. Its sandbox refuses
  `git commit`, so it could not record the commit it worked on, left some tasks
  as `in progress`, `in review` or `blocked`, and wrote the same mistake entry
  about the refused commit in more than one session. One index line was written
  twice. The harness committed its work for it. A team using Codex would allow
  it to commit.
- A small project. A codebase too large to read each session may give a different
  answer for run 1; that was not tested.
- In run 3 the plain arm was not told to write the decisions into the repository.
  A person who tells the agent to keep such things in `CLAUDE.md` or a notes file
  would do better than 0 of 12. The run measures what happens when nobody does.
- The size judgement (run 6) was tested on three cases, four times each. One
  cut-off session left a log line where a task was expected, and one resumed task
  got a log line as well as its task.
- Three chains per arm. The run 3 result is not close (0 against 12); the cost
  figures vary by a few cents between chains.
- A handover test (a session cut off part-way, then a fresh one told to finish)
  was run and is not counted: ten turns was enough for the plain arm to finish
  the whole task in the first session, so nothing was handed over. Its numbers
  are in `results/2026-12-07-run-2-handover/`.

## Run it yourself

```bash
# run 1
node bench/run.mjs --suite chain --arm plain --rep 1 --out /tmp/bench-1
node bench/run.mjs --suite chain --arm register --rep 1 --out /tmp/bench-1
# run 2
node bench/run.mjs --suite knowledge --arm register --rep 1 --out /tmp/bench-2
# run 3
node bench/run.mjs --suite knowledge --machines fresh --arm register --rep 1 --out /tmp/bench-3
# run 4 (needs the Codex CLI, logged in)
node bench/run.mjs --suite knowledge --codex-from 3 --arm register --rep 1 --out /tmp/bench-4
# run 5
node bench/run.mjs --suite knowledge --codex-until 2 --arm register --rep 1 --out /tmp/bench-5
```

Each call runs five sessions and costs about $0.60 to $1.00. It needs Claude Code
installed and logged in. The output folder must not hold a chain of the same
name. Each session leaves a folder under `~/.claude/projects/`.

Raw numbers per session are in `results/`. The tasks are in `tasks/` and
`tasks-knowledge/`, the hidden tests in `hidden/`.
