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
- **Size:** three chains per arm in each run. 102 sessions in all, on 2026-12-07.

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
3. **Both arms passed every task in every run.** The house rules of this project
   are easy for the model to find from the checks. The benchmark does not show
   the register helping an agent rediscover what is already in the code.

## What it does not show

- Only one tool and one model. The register's claim is that other tools read the
  same files. The author has used it that way across Claude Code, Codex, Cursor,
  Antigravity and DeepSeek; this benchmark did not run another tool. Run 3 stands
  in for it: a second tool, like a second machine, cannot read the first tool's
  private memory.
- A small project. A codebase too large to read each session may give a different
  answer for run 1; that was not tested.
- In run 3 the plain arm was not told to write the decisions into the repository.
  A person who tells the agent to keep such things in `CLAUDE.md` or a notes file
  would do better than 0 of 12. The run measures what happens when nobody does.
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
```

Each call runs five sessions and costs about $0.60 to $1.00. It needs Claude Code
installed and logged in. The output folder must not hold a chain of the same
name. Each session leaves a folder under `~/.claude/projects/`.

Raw numbers per session are in `results/`. The tasks are in `tasks/` and
`tasks-knowledge/`, the hidden tests in `hidden/`.
