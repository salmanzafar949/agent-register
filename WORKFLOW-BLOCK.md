## Work loop

If you can describe the change in one sentence, make it, run the tests and stop.
Otherwise work in these phases, and set `phase:` in the memory file's front matter
as you enter each one.

1. research: read the code. Write the facts that bear on the task to
   artifacts/<task id>/research.md. Facts, not opinions.
2. approach: write artifacts/<task id>/plan.md, under one page: what changes, in
   which slices, and the command that proves each slice works. Then stop and get
   the user's agreement. Do not edit source files before they agree.
3. build: one slice at a time. Make the change, run its check, commit under this
   project's commit rules, and add a line to memory with the command and result.
4. review: compare the whole diff with plan.md, in a fresh subagent if you have
   one. Fix what is wrong or missing, not style.
5. done: every check passes and the evidence is in memory.

A failed check sends you back to build; a wrong approach sends you back to 2. Two
failed attempts at the same thing: write a mistake entry, then stop and ask.
Every phase ends with its result in a file, so a compaction or a new session can
continue from the register alone.
