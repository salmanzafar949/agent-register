# Recording a mistake

## When to write one

On a small change, which has no task, the mistake's front matter has
`task: log` and its ID goes in your line in `.register/log`.

Write a mistake entry when both are true:

1. Something cost a retry, or would have shipped wrong if it had not been caught.
2. Another agent starting this kind of work tomorrow could do the same thing.

This includes being misled by the register itself: a memory file that pointed at
the wrong file, or a rule that turned out to be wrong.

Do not write one for a typo you caught at once, or for a test that failed while
you were still writing the code it tests.

Do not write one for something your tool will not let you do: a refused commit, no
network, a folder you may not write to. Nothing went wrong in the work. Say it in
the memory file and to the user.

Before writing one, look in `mistakes/index`. If it already has a rule for what
happened, follow that rule and add nothing: one mistake, one entry, however many
times it is met.

## What makes it useful

The only part most agents will ever read is the first sentence under "Rule for
next time", because that sentence is the index line. Write it as an instruction
that works with no knowledge of the story: it names the file, command or
situation, and says what to do.

| | Rule | Why |
| --- | --- | --- |
| Bad | Be careful when editing data files. | Names nothing. Nobody can follow it. |
| Bad | The JSON was generated so my edit was lost. | A story, not an instruction. |
| Good | Edit `data/codes.csv`, never `data/codes.json`; the JSON is rebuilt from the CSV by `npm test`. | Names the files, says what to do, gives the reason in a clause. |

"Root cause" is the reason it could happen, not what you did. "I edited the wrong
file" is what happened. "Nothing in the repo says `codes.json` is generated" is
the root cause, and it points to the best fix: make the mistake impossible.

## Steps

1. Create `mistakes/M-<YYYYMMDD>-<initials>-<n>-<slug>.md`
   ([formats.md](formats.md)) with `task` set to your task (`task: log` on a small change) and tags that the next
   task of this kind would carry.
2. Fill all five sections. Keep each to a few lines.
3. Add its path to your task's `mistakes` list. On a small change, skip this step:
   there is no task file, and the ID goes in your log line.
4. Add the index line, with the rule sentence and the tags:
   `- <id> | <rule sentence> | active [tag, tag] | <date> | <path>`

## When the rule already lives somewhere stronger

If you fixed it so it cannot happen again (a test, a lint rule, a line in
AGENTS.md), still write the entry, with `status: promoted` and `promoted_to`
naming where the rule lives. Agents skip promoted entries, and the history stays.

## When an existing rule is wrong

Do not edit another task's mistake file beyond these two fields: set its `status`
to `superseded` and `superseded_by` to your new mistake's ID, and change the
status in its index line. Then write the new entry with the corrected rule.
