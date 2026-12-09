# Writing the memory file

Write for an agent that has the repository and this file, and nothing else: no
chat history, and no way to ask you.

| Section | Holds | Test |
| --- | --- | --- |
| Done | What works now, and how you know (the command you ran and its result). | Could the reader tell what they do not need to redo? |
| Decisions | What was chosen, why, who chose it, and what was turned down. | Would the reader reopen this question? If so, the reason is missing. |
| Learned | Each fact about the project, not only this task, that the next agent on this code needs, as a link to the learning you wrote for it ([learnings.md](learnings.md)). `none` if there are none. | Would someone on a different task in this code need it? Then it is here and in `learnings/`, not only under Decisions. |
| Files touched | Paths, and whether the changes are committed. | Could the reader find your work with `git`? |
| Next step | The first concrete action, naming the file or command. `None` if finished, plus anything left that is outside this task. | Could the reader start in one minute? |

## Example

Bad:

```markdown
## Done
- Worked on discounts.
## Next step
- Finish it.
```

Good:

```markdown
## Done
- `applyDiscount` implemented in src/price.js. `npm test`: 6 pass.
- BLACKFRIDAY (40) added to data/codes.csv.
## Decisions
- The discount is rounded down to whole cents and subtracted (rule from
  M-20260926-ak-1). Rounding the final price was turned down: it can give away
  more than the code says.
- Salman: an unknown code is not an error; the amount is returned unchanged.
## Learned
- Codes are edited in the CSV, never the JSON: [L-20261005-sz-1](../learnings/L-20261005-sz-1-codes-from-csv.md).
## Files touched
- src/price.js, test/price.test.js, data/codes.csv. Committed in 100e490.
## Next step
None. Turning the code on in the shop admin is outside this repo.
```

## Full checkpoint, before context is lost

A line or two per milestone is right most of the time. When your tool is about to
compact the conversation, or the session is ending part-way, write everything the
next session needs that is not yet in the file:

- What you were doing, and the exact next action.
- What you found out that the repository does not say (a generated file, a
  command that must be run first, a test that is known to be flaky).
- Every decision, with who made it and why.
- Which changes are uncommitted, and whether they work.
- What you tried that failed, and why, so it is not tried again.
- Anything you are waiting on the user for.

Then set "Next step" (and `phase:`, if the project uses the work loop) so the
reader knows where to start.

## Rules

- Record who made each decision. A decision by the user outranks one you made.
- Keep earlier entries. Add yours below them, or correct a wrong one in place and
  say what was wrong.
- If you are stopping part-way, "Next step" is the most important section. Say
  what you were about to do and what you had just found out.
- Set `agent` to your tool's name, `updated` to today, and `commit` to the current
  HEAD after your last commit.
