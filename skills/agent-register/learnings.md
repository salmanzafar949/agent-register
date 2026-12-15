# Writing a learning

A learning is one thing that is true about the project now, that the next agent
needs. A task that only changes code the obvious way adds none; a task where you
had to find something out usually adds one.

## When to write one

On a small change, which has no task, the learning's front matter has
`task: log` and its ID goes in your line in `.register/log`.

Write a learning when both are true:

1. It is true beyond this task: the next agent working in this part of the
   project would need it.
2. That agent could not find it in a minute from the code or the README.

The usual place to find one is your own memory file. A line under "Decisions"
like "edited the CSV, not the JSON, because the JSON is rebuilt by `npm test`" is
a fact about the project, not about your task: the next agent to add a row needs
it and will never open your memory file. Write it as a learning, and leave a link
in the memory file.

Do not write one that restates the code, or for what you did on this task (that
is the memory file), or for something that went wrong (that is a mistake entry,
[mistakes.md](mistakes.md); a learning may link to it).

## What makes it useful

Most agents will read only the first sentence under "What is true", because that
sentence is the index line. It states the fact and names the file, command or
service, with no knowledge of the story.

| | First sentence | Why |
| --- | --- | --- |
| Bad | The codes file is tricky. | States nothing. |
| Bad | I found out the JSON gets rebuilt. | A story, and it names no file. |
| Good | Discount codes live in `data/codes.csv`; `data/codes.json` is rebuilt from it by `npm test`. | Names the files and says what is true. |

## Before writing: look in `learnings/index`

| The index already has | Do |
| --- | --- |
| nothing on this | Write a new learning. |
| your own learning, and it is right | Nothing, or edit it if it needs more. |
| someone else's learning, and it is right | Nothing. Do not add a second one. |
| a learning that is wrong or out of date, with other initials | Supersede it (below). |

"Yours" means the initials in its ID are exactly your `Initials:` in AGENTS.md.

## Steps

1. Create `learnings/L-<YYYYMMDD>-<initials>-<n>-<slug>.md`
   ([formats.md](formats.md)) with `task` set to your task (`task: log` on a small change). The first tag is the
   topic: use one already under `## Topics` in `.register/index` when it fits.
2. Fill "What is true" and "How we know". Under "See also", link the mistakes and
   learnings it relates to with relative links, and put the same paths in
   `related`.
3. Add its path to your task's `learnings` list. On a small change, skip this step:
   there is no task file, and the ID goes in your log line.
4. Add the index line:
   `- <id> | <first sentence> | active [tag, tag] | <date> | <path>`
   If it supersedes another learning, the line must say so after the tags (see
   below). An agent that reads only the index would otherwise follow both.
5. If the topic is new, add the line `- <topic>` under `## Topics` in
   `.register/index`. Change no other line there.

## Superseding someone else's learning

**Never open another person's learning to change it, not even to mark it
superseded.** Two people writing one file is what loses an edit when the register
is copied to shared storage. The old file stays exactly as it is.

1. Write your new learning with `supersedes: [<old id>]`.
2. End the status field of your index line with `supersedes <old id>`:
   `- <id> | <first sentence> | active [tag] supersedes <old id> | <date> | <path>`
3. You may change the word `active` to `superseded` on the old learning's index
   line. Change nothing else on that line.

When reading the index, skip any line whose ID another line names after
`supersedes`, whatever its own status says.

## In the memory file

Link to the learning; do not repeat it.
`- Learned how codes are generated: [L-20261206-sz-1](../learnings/L-20261206-sz-1-codes-from-csv.md).`
