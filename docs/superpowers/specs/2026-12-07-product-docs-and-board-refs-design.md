# Product documentation and board references — Design

Date: 2026-12-07 · Status: approved by Salman on 2026-12-07, in conversation

## Purpose

Two additions to Agent Register.

**Product documentation.** Tasks, memory, mistakes and learnings say what was
done and what was found out. Nothing explains a whole feature to a person who
does not write code. This adds that, as an optional layer.

**Board references.** A team that tracks work on a board (Jira, Linear, Azure
DevOps, GitHub issues) wants a register task tied to the board's own ids.

## Decisions (Salman, 2026-12-07)

| Question | Decision |
| --- | --- |
| Style | Simplified Technical English, as in aircraft manuals: plain, short, one meaning per word. |
| Readers | Both: a non-technical person and a developer or agent. One page serves both. |
| What a page covers | How each feature works, and the product itself. |
| Links | Each explanation is tied to the tasks that built or changed it. Features link to each other, and that is drawn as a graph. |
| Board | If the team uses a board, the block says so and a task carries the board's ids (task, bug, sprint). |

## Design

- **Where:** `docs/product/` in the repository, committed with the code:
  `index.md` (the product, the feature list, the feature graph), `glossary.md`,
  `features/<feature>.md`. Not in `.register/`: documentation changes in the same
  commit as the code and is merged by Git, so an edit by two people is not lost.
- **A feature page:** front matter `feature`, `title`, `status` (planned, built,
  removed), `depends_on`, `tasks`; sections "What it does", "How to use it",
  "Rules", "How it works (for developers)", "Changes".
- **The graph:** a mermaid block in `index.md`, rebuilt from every page's
  `depends_on`. Never edited by hand.
- **Writing rules:** in a new skill, `register-docs`: sentence length, active
  voice, one instruction per sentence, one word for one meaning, the glossary.
  The claim is "written to STE rules", not "STE100 compliant".
- **Ties to tasks:** a task gains `docs: []`; a page lists its tasks. The memory
  file gains a `## Docs` section that must hold the pages changed, or "none".
- **Optional:** `agent-register init --docs` creates the folder and adds
  `DOCS-BLOCK.md` under the main block, as `--workflow` does for the work loop.
- **Board:** the block gains a `Board:` line beside `Initials:` and `Sync:`
  (`--board "<text>"`, default none) and one sentence telling the agent to put a
  board id named in the request into the task's `refs` and its commit messages.
  A task gains `refs: []`.
- **Check:** `register-check` reports a page and a task that do not list each
  other, a `depends_on` that names no page, and a graph that does not match the
  pages. Only when `docs/product/` exists.

## Not in this work

- The app does not show or check documentation pages.
- No checker for the writing rules. The skill states them; a person reviews.
- No link from a board back to the register, and nothing calls a board's API.

## Calls made by Claude

- With `--docs`, the memory template in `.register/templates/` gets the Docs
  section, so an agent that copies the template fills it in.
- A block without the `Board:` line counts as older, and `init` says so.
