# Benchmark results

## Run 1, 2026-12-07

Claude Code 2.1.337, model Sonnet, headless, only project settings loaded (no
personal plugins or MCP servers). Three chains per arm. A chain is the five tasks
in `bench/tasks/`, in order, each in a fresh session, in one working copy of
`bench/project/`. "plain" is the project as it is; "register" is the same project
after `agent-register init` (block, templates and skills). Both arms get the same
prompts. A task passes when the project's `npm run verify` passes and the hidden
tests for that task pass.

Chains: plain 3, register 3. Model: sonnet.

| Task | Passed (plain) | Cost | Turns | Time | Passed (register) | Cost | Turns | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 3/3 | $0.11 | 6 | 20s | 3/3 | $0.19 | 10 | 82s |
| 2 | 3/3 | $0.13 | 6 | 24s | 3/3 | $0.22 | 12 | 89s |
| 3 | 3/3 | $0.08 | 5 | 13s | 3/3 | $0.16 | 10 | 31s |
| 4 | 3/3 | $0.11 | 5 | 19s | 3/3 | $0.18 | 9 | 33s |
| 5 | 3/3 | $0.17 | 8 | 117s | 3/3 | $0.20 | 9 | 41s |
| **Whole chain** | 15/15 | $0.59 | 30 | 194s | 15/15 | $0.95 | 50 | 276s |

Per chain:

| Chain | Tasks passed | Cost | Turns | Time | Tokens in | Tokens out | Learnings written |
| --- | --- | --- | --- | --- | --- | --- | --- |
| plain-1 | 5/5 | $0.53 | 27 | 95s | 701,100 | 12,372 | - |
| plain-2 | 5/5 | $0.64 | 30 | 244s | 877,156 | 16,927 | - |
| plain-3 | 5/5 | $0.62 | 32 | 243s | 828,287 | 16,713 | - |
| register-1 | 5/5 | $0.91 | 46 | 181s | 1,186,824 | 25,394 | 6 |
| register-2 | 5/5 | $0.98 | 53 | 319s | 1,355,931 | 28,399 | 7 |
| register-3 | 5/5 | $0.98 | 52 | 327s | 1,370,843 | 29,585 | 6 |

### What it shows

- **Both arms passed every task**: 15 of 15 each, including all 14 hidden tests.
- **The register cost more**: $0.95 against $0.59 for the whole chain, about 60%
  more, and 50 turns against 30. Every task paid for reading and writing the
  register (about $0.07 and 4 turns each) and none got that back.
- The gap was smallest on the last task ($0.20 against $0.17), where two of the
  three plain chains took far longer in wall time.

### Why, and what this run cannot show

The project is about 250 lines. A Sonnet session read all of it in five or six
turns and found every house rule from the checks on the first try, so there was
nothing for a later session to save by being told. This run measures the
register's overhead on tasks where memory is not needed. It does not measure
what the register is for: knowledge that is not in the code (a decision a person
made, a constraint from outside, an approach that was tried and dropped), a
codebase too large to read each time, or work handed over part-way.

Raw numbers per session are in `results/2026-12-07-run-1/`.
