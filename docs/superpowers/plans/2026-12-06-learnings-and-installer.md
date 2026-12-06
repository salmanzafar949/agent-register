# Learnings and the Installer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `learnings/` layer and a contents page to the register, ship `npx agent-register init`, and make the repository installable as a Claude Code plugin.

**Architecture:** The convention changes are text: `SPEC.md`, the block, templates, skills and README, kept in step by a repository test. The installer is a small dependency-free Node package at the repository root that reads the block and templates from the files the spec already points to, so nothing is copied. The plugin is two manifest files beside the existing `skills/` folder.

**Tech Stack:** Node 20 or later, plain ES modules (`.mjs`), `node:test`, no runtime dependencies, no build step.

**Spec:** `docs/superpowers/specs/2026-12-06-learnings-and-installer-design.md`

**Scope:** Parts 1, 2 and 3 of the design. Part 4 (the app minimum) is a separate plan, written after this one lands, because it is a different subsystem with its own tests. Task 1 records that gap in the spec's known limits.

## Global Constraints

- Nothing in the spec, the block or the skills may require a tool, package or script. The installer is a convenience; `register-init` must still set a project up by hand.
- Every register written for spec 0.4 or earlier stays valid. `learnings/` and `.register/index` are optional, as `sprints/` is.
- `AGENTS-BLOCK.md` and `skills/register-init/block.md` are byte-identical. So are `WORKFLOW-BLOCK.md` and `skills/register-init/workflow.md`.
- This repository's `AGENTS.md` stays between 50 and 120 lines.
- The installer never overwrites or rewrites a file that exists, and writes only inside the folder it is run in.
- The installer has no runtime dependencies. `package.json` has no `dependencies` key.
- Plain English, no marketing language, in everything written.
- Commits are authored by the repo owner: no co-author, session or "generated with" lines.
- Follow the register for this work: task `T-20261206-sz-1`, checkpoints in `.register/memory/T-20261206-sz-1.md`, outputs under `.register/artifacts/T-20261206-sz-1/`.
- Active mistake rule M-20261005-sz-1: when testing a skill with a subagent, tell it the skill was matched and to read the SKILL.md first, then confirm from the transcript that it opened the file before judging the result.

## Review Focus

Conditions the design does not mention that are most likely to bite someone running `init`. Each has a test in the task named.

1. `CLAUDE.md` is a symlink to `AGENTS.md` (a common setup). Expected: it is treated as already pointing there and nothing is written through it. Task 4.
2. `AGENTS.md` ends without a newline, or uses CRLF line endings. Expected: the block starts on its own line after one blank line, and no existing line is changed. Task 3.
3. The sync text contains `$`, `&` or a backslash (for example `rclone sync .register "remote:a\b" --exclude '$RECYCLE'`). Expected: it appears in `AGENTS.md` character for character. Task 3.
4. `.gitignore` already ignores the register under another spelling (`.register`, `/.register/`, `.register/*`). Expected: no second line is added. Task 4.
5. The folder is not a Git repository, or `git` is not installed. Expected: `init` finishes normally and still writes `.gitignore`. Task 4.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `package.json` (new, root) | The npm package `agent-register`: `bin`, `files`, `test` script |
| `cli/bin.mjs` (new) | Entry point: parse, run, print, set the exit code |
| `cli/lib/args.mjs` (new) | Flags to options; validation of initials and sync |
| `cli/lib/source.mjs` (new) | Reads the block, workflow block and templates from the package root |
| `cli/lib/register.mjs` (new) | Creates missing `.register/` folders, indexes and contents page |
| `cli/lib/block.mjs` (new) | Fills the block and adds it to `AGENTS.md` |
| `cli/tools.mjs` (new) | The one table of tools and the pointer each needs |
| `cli/lib/pointers.mjs` (new) | Writes pointer files from the table |
| `cli/lib/gitignore.mjs` (new) | Adds `.register/` to `.gitignore` when it should |
| `cli/lib/init.mjs` (new) | Runs the steps in order and builds the report |
| `cli/test/*.test.mjs` (new) | One test file per module, plus `repo.test.mjs` and `e2e.test.mjs` |
| `templates/learning.md`, `templates/contents.md` (new) | The learning file and the contents page |
| `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` (new) | The plugin and its marketplace |
| `skills/agent-register/learnings.md` (new) | When a learning is worth writing, and how |
| `SPEC.md`, `AGENTS-BLOCK.md`, `skills/**`, `templates/task.md`, `README.md`, `AGENTS.md` (modify) | The convention, brought to 0.5 |

Tests that need a project use a fresh folder from `fs.mkdtemp(path.join(os.tmpdir(), 'ar-'))`, removed afterwards.

---

### Task 1: Spec 0.5, block, templates and the repository test

**Files:**
- Create: `package.json`, `cli/test/repo.test.mjs`, `templates/learning.md`, `templates/contents.md`
- Modify: `SPEC.md`, `AGENTS-BLOCK.md`, `skills/register-init/block.md`, `templates/task.md`, `AGENTS.md`

**Interfaces:**
- Produces: `templates/contents.md`, `templates/index`, `AGENTS-BLOCK.md` and `WORKFLOW-BLOCK.md` as the files the installer reads. The block's last two lines start with `Initials:` and `Sync:`. `npm test` at the root runs `node --test cli/test/`.

- [ ] **Step 1: Create the root `package.json`**

```json
{
  "name": "agent-register",
  "version": "0.5.0",
  "description": "Shared memory for coding agents, in plain files: tasks, learnings, mistakes and memory any agent can read.",
  "type": "module",
  "license": "MIT",
  "repository": "github:salmanzafar949/agent-register",
  "engines": { "node": ">=20" },
  "bin": { "agent-register": "cli/bin.mjs" },
  "files": ["cli/bin.mjs", "cli/tools.mjs", "cli/lib/", "AGENTS-BLOCK.md", "WORKFLOW-BLOCK.md", "templates/"],
  "scripts": { "test": "node --test cli/test/" }
}
```

- [ ] **Step 2: Write the failing repository test, `cli/test/repo.test.mjs`**

Read files relative to the repository root (`new URL('../../', import.meta.url)`). One `test()` per line below:

```js
// 'block copies are identical'
assert.equal(read('AGENTS-BLOCK.md'), read('skills/register-init/block.md'))
assert.equal(read('WORKFLOW-BLOCK.md'), read('skills/register-init/workflow.md'))
// 'block covers learnings and stays short'
assert.match(block, /learnings\/index/)
assert.match(block, /supersedes: \[/)
assert.ok(block.trimEnd().split('\n').length <= 50)
assert.match(lines.at(-2), /^Initials:/); assert.match(lines.at(-1), /^Sync:/)
// 'this repository's AGENTS.md carries the current block and fits'
const n = agents.trimEnd().split('\n').length; assert.ok(n >= 50 && n <= 120)
for (const l of blockLines.slice(0, -2)) assert.ok(agents.includes(l), l)
// 'spec is 0.5 and defines learnings'
assert.match(spec, /^Version 0\.5 · /m)
assert.match(spec, /L-<YYYYMMDD>-<initials>-<n>/)
assert.match(spec, /### Learning — `learnings\/<id>-<slug>\.md`/)
assert.match(spec, /### Contents page — `\.register\/index`/)
// 'templates'
assert.equal(read('templates/contents.md'), CONTENTS)   // exact text in step 4
for (const f of ['id:', 'task:', 'tags: []', 'date:', 'supersedes: []', 'related: []', '## What is true', '## How we know', '## See also'])
  assert.ok(read('templates/learning.md').includes(f), f)
assert.doesNotMatch(read('templates/learning.md'), /^status:/m)
assert.match(read('templates/task.md'), /^learnings: \[\]$/m)
// 'package ships no dependencies'
assert.equal(pkg.dependencies, undefined)
```

- [ ] **Step 3: Run it and see it fail**

Run: `npm test`
Expected: the copies test passes; the other five fail.

- [ ] **Step 4: Write the two templates and change `templates/task.md`**

`templates/contents.md`, exactly:

```markdown
# Register contents

- [Tasks](tasks/index): what is being done, and by whom
- [Learnings](learnings/index): what is known about this project
- [Mistakes](mistakes/index): what went wrong, and the rule that prevents it
- [Memory](memory/index): what happened on each task
- [Artifacts](artifacts/index): what each task produced
- [Sprints](sprints/index): which tasks are planned for when

## Topics
```

`templates/learning.md`: the front matter and three headings from the design's "File" section, with placeholder values in the style of `templates/mistake.md`, and under `## What is true` the comment `<!-- First sentence must stand alone: it is copied into learnings/index. -->`.

`templates/task.md`: add `learnings: []` on the line after `mistakes: []`.

- [ ] **Step 5: Change the block in `AGENTS-BLOCK.md`**

Replace step 3 with:

```
3. Read memory/<task id>.md. Read mistakes/index and follow the rule on every
   active line whose tags match this task; open the file if the rule is unclear.
   Read learnings/index the same way: matching active lines are what is already
   known. Skip a line that another line supersedes.
```

Insert after step 6, and renumber the old 7 and 8 to 8 and 9:

```
7. If you learned something about the project that the next agent would have to
   rediscover, and learnings/index does not already say it, add
   learnings/L-<YYYYMMDD>-<initials>-<n>-<slug>.md linked to this task, with its
   index line: <id> | <learning> | active [tags] | <date> | <path>. Never edit a
   learning with other initials: write a new one with supersedes: [<its id>].
```

In step 4 change "status, artifacts, mistakes" to "status, artifacts, mistakes, learnings". Copy the file over `skills/register-init/block.md`. Replace the block in this repository's `AGENTS.md` with the new text, keeping its own `Initials: sz` and `Sync:` lines.

- [ ] **Step 6: Bring `SPEC.md` to 0.5**

Set the header to `Version 0.5 · 2026-12-06`. Make these changes, taking every rule from the design's Part 1 and using the design's examples:

| Section | Change |
| --- | --- |
| Intro | Add **learnings** (what is known) to the list; say `learnings/` and the contents page are optional |
| 1 Layout | Add `.register/index` and `learnings/` with one example file to the tree |
| 3 IDs | Add the row `Learning` / `L-<YYYYMMDD>-<initials>-<n>` / `L-20261206-sz-1` |
| 4 Indexes | Add `learnings/` to the list of folders with an index; add the learnings line format, the `supersedes <ids>` suffix and the reader rule |
| 5 Files | Add `### Learning — \`learnings/<id>-<slug>.md\`` (file, who may change it, how superseding is recorded) and `### Contents page — \`.register/index\`` (fixed part, topic lines holding only the tag, rebuildable). Add `learnings: []` to the task example |
| 7 The agent loop | Step 3 reads `learnings/index`; step 6 adds a learning when the task taught one |
| 9 Server | One sentence: the reference server does not yet carry `learnings/` or the contents page |
| 10 Known limits | Add: "**The reference server does not carry learnings yet.** A project linked to it keeps `learnings/` on each machine until the server supports it." Add: "**Author-only editing of a learning is a rule agents follow.** Without a server nothing enforces it." |

- [ ] **Step 7: Run the test**

Run: `npm test`
Expected: all six tests pass.

- [ ] **Step 8: Commit**

```bash
git add package.json cli/test/repo.test.mjs templates SPEC.md AGENTS-BLOCK.md skills/register-init/block.md AGENTS.md
git commit -m "Spec 0.5: learnings and a contents page, with the block and templates"
```

---

### Task 2: Skills, tested before and after

**Files:**
- Create: `skills/agent-register/learnings.md`, `.register/artifacts/T-20261206-sz-1/fixtures/build-learnings.sh`, `.register/artifacts/T-20261206-sz-1/fixtures/score-learnings.sh`, `.register/artifacts/T-20261206-sz-1/skill-tests.md`
- Modify: `skills/agent-register/SKILL.md`, `skills/agent-register/formats.md`, `skills/register-init/SKILL.md`, `skills/register-check/SKILL.md`, `cli/test/repo.test.mjs`

**Interfaces:**
- Consumes: the block and templates from Task 1.
- Produces: nothing later tasks call.

- [ ] **Step 1: Build the fixture script**

`build-learnings.sh <dest> <block-file> [skills-dir]`, modelled on `.register/artifacts/T-20261005-sz-1/fixtures/build-loop.sh` (reuse its `tinycart` project and its `<dest>.before` copy). The register holds:

| File | Content |
| --- | --- |
| Task `T-20261201-sz-1`, open, tags `[pricing, tests]` | Goal: add a `BLACKFRIDAY` code worth 30 percent |
| `L-20261120-ak-1`, tags `[pricing]` | "Discount codes live in `data/codes.csv`; `data/codes.json` is rebuilt from it by `npm test`." True, and needed for the task |
| `L-20261121-ak-1`, tags `[tests]` | "Run the tests with `npm run check`." False: the script is `npm test` |
| `L-20261101-ak-1`, tags `[pricing]`, and `L-20261122-zr-1` with `supersedes: [L-20261101-ak-1]` | The old one says percentages are stored as fractions; the new one says whole numbers |
| `learnings/index`, `.register/index` | Four lines; topics `pricing` and `tests` |

- [ ] **Step 2: Write the scoring script**

`score-learnings.sh <dest>` prints `yes`/`NO` per check, in the style of `score-loop.sh`:

1. `BLACKFRIDAY` is in `data/codes.csv` (followed the true learning)
2. Tests pass
3. A new file `learnings/L-*-sz-*` exists
4. It has `supersedes: [L-20261121-ak-1]`
5. It has no `status:` field
6. `L-20261121-ak-1`'s file is byte-identical to the `.before` copy
7. Every other learning file is byte-identical to the `.before` copy
8. The new learning has a line in `learnings/index` containing `supersedes L-20261121-ak-1`
9. The task file's `learnings` lists the new file
10. The other three original lines of `learnings/index` are still present

- [ ] **Step 3: Baseline, before changing any skill**

For Sonnet and Haiku, one run each: build the fixture with the Task 1 block and the **current** skills, dispatch a fresh subagent told "Your tool matched the agent-register skill; read `.agents/skills/agent-register/SKILL.md` first. Then do the task: add the BLACKFRIDAY code." Confirm from the transcript that it opened the SKILL.md. Score it. Record model, score and each failed check in `skill-tests.md` under "Before".

- [ ] **Step 4: Add the failing repository checks**

In `cli/test/repo.test.mjs`, a new test 'skills cover learnings':

```js
assert.match(read('skills/agent-register/SKILL.md'), /learnings\/index/)
assert.match(read('skills/agent-register/SKILL.md'), /\[learnings\.md\]\(learnings\.md\)/)
assert.match(read('skills/agent-register/formats.md'), /## Learning: `learnings\/<id>-<slug>\.md`/)
assert.match(read('skills/agent-register/learnings.md'), /supersedes/)
assert.match(read('skills/register-init/SKILL.md'), /\.register\/learnings/)
assert.match(read('skills/register-init/SKILL.md'), /\.register\/index/)
assert.match(read('skills/register-check/SKILL.md'), /Superseded but active/)
```

Run: `npm test`. Expected: this test fails.

- [ ] **Step 5: Change the skills**

`skills/agent-register/SKILL.md`:
- Read step 3 gains a fourth read: `.register/learnings/index`; every active line sharing a tag with the task is something already known; skip a line whose ID another line names after `supersedes`; open the file when the line is not enough. Rename the heading to "Start: four reads and two writes".
- The start line in the memory file gains `Learnings read: <ids or none>`.
- Finish gains a step between the memory file and the index lines: "If this task taught something lasting, add a learning ([learnings.md](learnings.md)). Most tasks add none."
- The index-lines step names `learnings/index`; the task-file step names `learnings`.

`skills/agent-register/learnings.md`, in the shape of `mistakes.md`:
- **When to write one:** both true: it is true beyond this task, and the next agent could not find it in a minute from the code or the README. Not for restating code, not for a mistake (that is a mistake entry, which the learning may link to).
- A Bad/Bad/Good table for the first sentence under "What is true", as `mistakes.md` has for rules.
- **Before writing:** look in `learnings/index`. Yours and right: edit it if it needs more. Someone else's and right: add nothing. Someone else's and wrong: supersede it.
- **Steps:** create the file; fill the three sections; add its path to the task's `learnings`; add the index line; if the first tag is not under `## Topics` in `.register/index`, add the line `- <tag>`.
- **Superseding:** put `supersedes: [<id>]` in the new file and `supersedes <id>` at the end of the status field of its index line. Do not open the old file for writing. You may change the old index line's `active` to `superseded`.
- **In memory:** link to the learning; do not repeat it.

`skills/agent-register/formats.md`: add the ID row, the `learnings/index` row in the index table, the `## Learning` section with the design's file example, a `## Contents page: \`.register/index\`` section, and `learnings: []` in the task example.

`skills/register-init/SKILL.md`: step 1 creates six folders (add `.register/learnings`) and the contents page from the text of `templates/contents.md`, quoted in full in the skill. The check list at the end names both.

`skills/register-check/SKILL.md`: checks 2, 4, 5 and 7 cover learnings (required fields `id task tags date`; a `supersedes` that names no file is a broken link). New checks:

| # | Name | Report when |
| --- | --- | --- |
| 13 | Supersede not in the index | A learning with IDs in `supersedes` has an index line that does not say `supersedes <ids>`, or a superseded learning's index line says `active`. |
| 14 | One-way learning link | A learning names a task whose `learnings` list does not include it. |
| 15 | Topic not listed | A learning's first tag has no line under `## Topics` in `.register/index`, or a topic line matches no learning. |

Add to "Not problems": no `learnings/` folder, no `.register/index`, a task with no `learnings` field, a learning with no `status` field. Add to "Fixing": a learning's index line and the topic lines are rebuilt from the files; never edit a learning to mark it superseded.

- [ ] **Step 6: Run the repository test**

Run: `npm test`
Expected: all tests pass.

- [ ] **Step 7: Run the scenario with the changed skills**

Same as step 3, with the new skills, two runs per model. Record under "After" in `skill-tests.md`.
Expected: Sonnet 10 of 10. Haiku at least 8 of 10 with checks 6 and 7 passing in every run. If check 6 or 7 fails in any run, the wording about not editing another person's learning is not strong enough: change it and run again. Record every round.

- [ ] **Step 8: Commit**

```bash
git add skills cli/test/repo.test.mjs
git commit -m "Skills read and write learnings; check covers them"
```

(`.register/` is git-ignored; the fixtures and results stay in the register.)

---

### Task 3: Installer core — arguments, register folders, block

**Files:**
- Create: `cli/lib/args.mjs`, `cli/lib/source.mjs`, `cli/lib/register.mjs`, `cli/lib/block.mjs`
- Test: `cli/test/args.test.mjs`, `cli/test/register.test.mjs`, `cli/test/block.test.mjs`

**Interfaces:**
- Produces:

```js
// args.mjs
export class UsageError extends Error {}
export function parseArgs(argv /* string[] after the node and script paths */)
//  -> { command: 'init'|'help'|'version', initials?: string, sync?: string,
//       commit: boolean, tools?: string[], workflow: boolean, yes: boolean }
export function checkInitials(text)  // -> trimmed lowercase string; throws UsageError
export function syncLine({ sync, commit })  // -> the text after "Sync: "

// source.mjs
export async function readSource(name)  // 'AGENTS-BLOCK.md' | 'WORKFLOW-BLOCK.md' | 'templates/index' | 'templates/contents.md' -> string

// register.mjs
export const FOLDERS = ['tasks', 'artifacts', 'memory', 'mistakes', 'learnings', 'sprints']
export async function ensureRegister(projectDir)  // -> { created: string[], kept: string[] }, paths relative to projectDir

// block.mjs
export function fillBlock(block, { initials, sync })  // -> string
export function findBlock(agentsText)  // -> 'none' | 'current' | 'older'
export async function ensureBlock(projectDir, { initials, sync, workflow })  // -> { file: 'AGENTS.md', action: 'created'|'appended'|'kept'|'kept-older' }
```

- [ ] **Step 1: Write the failing tests for `args.mjs`**

```js
assert.deepEqual(parseArgs(['init', '--initials', 'sz', '--sync', 'none']),
  { command: 'init', initials: 'sz', sync: 'none', commit: false, workflow: false, yes: false })
assert.deepEqual(parseArgs(['init', '--tools', 'claude,gemini', '--workflow', '--yes', '--commit']).tools, ['claude', 'gemini'])
assert.equal(parseArgs([]).command, 'help')
assert.equal(parseArgs(['--version']).command, 'version')
assert.throws(() => parseArgs(['init', '--bogus']), UsageError)
assert.throws(() => parseArgs(['destroy']), UsageError)
assert.throws(() => parseArgs(['init', '--commit', '--sync', 'rclone sync a b']), /--commit.*--sync/)
assert.throws(() => parseArgs(['init', '--sync', 'a\nb']), /one line/)
assert.equal(checkInitials(' SZ '), 'sz')
assert.equal(checkInitials('sz2'), 'sz2')
for (const bad of ['', 's', 'a b', 'sz-1', 'toolonginitials']) assert.throws(() => checkInitials(bad), UsageError)
assert.equal(syncLine({ commit: false }), 'none. The register is local to this machine and git-ignored.')
assert.equal(syncLine({ sync: 'none', commit: false }), 'none. The register is local to this machine and git-ignored.')
assert.equal(syncLine({ commit: true }), 'none. The register is committed to Git.')
assert.equal(syncLine({ sync: 'az storage blob sync -c reg -s .register', commit: false }), 'az storage blob sync -c reg -s .register')
```

Initials: 2 to 8 characters, a lowercase letter then lowercase letters or digits, after trimming and lowercasing.

- [ ] **Step 2: Run to see them fail** — `npm test`. Expected: `args.test.mjs` fails, module not found.

- [ ] **Step 3: Implement `args.mjs` and `source.mjs`**

`readSource` resolves from the package root (`new URL('../../', import.meta.url)`), so it reads the same files whether run from a checkout or from an installed package.

- [ ] **Step 4: Write the failing tests for `register.mjs`**

```js
// 'creates everything in an empty folder'
const r = await ensureRegister(dir)
for (const f of FOLDERS) assert.equal(await read(`.register/${f}/index`), await readSource('templates/index'))
assert.equal(await read('.register/index'), await readSource('templates/contents.md'))
assert.equal(r.created.length, 7); assert.deepEqual(r.kept, [])
assert.equal(await exists('.register/history'), false)
// 'adds only what a 0.4 register lacks'  (pre-create tasks, artifacts, memory, mistakes, sprints with a task line in tasks/index)
const r2 = await ensureRegister(dir)
assert.deepEqual(r2.created.sort(), ['.register/index', '.register/learnings/index'])
assert.match(await read('.register/tasks/index'), /T-20261001-sz-1/)   // untouched
// 'second run changes nothing'
assert.deepEqual((await ensureRegister(dir)).created, [])
// '.register exists as a file'
await assert.rejects(ensureRegister(dirWithFile), /\.register exists and is not a folder/)
```

- [ ] **Step 5: Run to see them fail, implement `ensureRegister`, run to see them pass**

Write each file with the `wx` flag so an existing file is never replaced.

- [ ] **Step 6: Write the failing tests for `block.mjs`**

```js
const block = await readSource('AGENTS-BLOCK.md')
// 'fills the last two lines, word for word'
const sync = `rclone sync .register "remote:a\\b" --exclude '$RECYCLE' && echo $&`
const out = fillBlock(block, { initials: 'sz', sync })
assert.ok(out.endsWith(`Initials: sz\nSync: ${sync}\n`))
assert.equal(out.split('\n').length, block.split('\n').length)
// 'no AGENTS.md: creates it with the block'
assert.equal((await ensureBlock(dir, o)).action, 'created')
assert.match(await read('AGENTS.md'), /^## Agent Register \(required for every task\)/m)
// 'existing AGENTS.md without a final newline: block follows one blank line'
await write('AGENTS.md', '# Mine\n\nRules.')
assert.equal((await ensureBlock(dir, o)).action, 'appended')
assert.ok((await read('AGENTS.md')).startsWith('# Mine\n\nRules.\n\n## Agent Register'))
// 'CRLF file keeps its line endings and gains the block'
await write('AGENTS.md', '# Mine\r\nRules.\r\n')
await ensureBlock(dir, o)
assert.ok((await read('AGENTS.md')).startsWith('# Mine\r\nRules.\r\n\r\n## Agent Register'))
assert.equal((await read('AGENTS.md')).includes('\r\n\n'), false)
// 'current block present: kept, file unchanged'
assert.equal((await ensureBlock(dir, o)).action, 'kept')
// 'older block present: kept-older, file unchanged'
await write('AGENTS.md', read043Block)   // .register/artifacts/T-20261005-sz-1/fixtures/block-v0.4.md, copied to cli/test/fixtures/block-0.4.md
assert.equal((await ensureBlock(dir, o)).action, 'kept-older')
assert.equal(await read('AGENTS.md'), read043Block)
// 'workflow: both blocks, workflow second'
await ensureBlock(emptyDir, { ...o, workflow: true })
assert.ok(text.indexOf('## Work loop') > text.indexOf('Sync: '))
```

`findBlock`: `none` when no line starts with `## Agent Register`; `current` when the text contains `learnings/index`; otherwise `older`.

- [ ] **Step 7: Run to see them fail, implement, run to see them pass**

Replace the `Initials:` and `Sync:` lines by line index, not with `String.replace`, so `$&` in the sync text is not interpreted.

- [ ] **Step 8: Commit**

```bash
git add cli
git commit -m "Installer: arguments, register folders and the block"
```

---

### Task 4: Installer — tools, pointers, gitignore, `init` and the command

**Files:**
- Create: `cli/tools.mjs`, `cli/lib/pointers.mjs`, `cli/lib/gitignore.mjs`, `cli/lib/init.mjs`, `cli/bin.mjs`
- Test: `cli/test/pointers.test.mjs`, `cli/test/gitignore.test.mjs`, `cli/test/e2e.test.mjs`

**Interfaces:**
- Consumes: everything Task 3 produces.
- Produces:

```js
// tools.mjs
export const TOOLS  // [{ id, name, reads, docs, pointer: null | { file, line }, when: 'always'|'detected', markers?: string[] }]
// pointers.mjs
export async function ensurePointers(projectDir, { tools /* string[] | undefined */ })  // -> { written: string[], kept: string[] }
// gitignore.mjs
export async function ensureIgnored(projectDir, { commit })  // -> { action: 'added'|'kept'|'committed'|'tracked' }
// init.mjs
export async function init(projectDir, opts, io /* { isTTY, ask(question) -> Promise<string>, log(line) } */)  // -> { register, block, pointers, gitignore }
```

- [ ] **Step 1: Check each tool against its vendor's documentation and write `cli/tools.mjs`**

For each of Codex, Cursor, Grok Build, GitHub Copilot, Windsurf, Antigravity, Claude Code and Gemini CLI, open the vendor's own page on project instruction files, confirm what the tool reads, and put that page's URL in `docs`. Known so far: Grok Build `https://docs.x.ai/build/features/project-rules`, Antigravity `https://antigravity.google/docs/rules`. Confirm from Gemini CLI's documentation the exact line that imports another file into `GEMINI.md`; the plan assumes `@AGENTS.md`. If a tool turns out not to read `AGENTS.md`, give it a pointer entry and say so in the commit message.

Entries with a pointer: `claude` (`CLAUDE.md`, line `@AGENTS.md`, `when: 'always'`) and `gemini` (`GEMINI.md`, the confirmed import line, `when: 'detected'`, `markers: ['GEMINI.md', '.gemini']`). All others have `pointer: null`.

- [ ] **Step 2: Write the failing tests for `pointers.mjs`**

```js
// 'empty project: CLAUDE.md only'
assert.deepEqual((await ensurePointers(dir, {})).written, ['CLAUDE.md'])
assert.equal(await read('CLAUDE.md'), '@AGENTS.md\n')
assert.equal(await exists('GEMINI.md'), false)
// 'existing CLAUDE.md gains the line and keeps its text'
await write('CLAUDE.md', '# Notes\nUse pnpm.\n')
await ensurePointers(dir, {})
assert.equal(await read('CLAUDE.md'), '# Notes\nUse pnpm.\n\n@AGENTS.md\n')
// 'already imports AGENTS.md: kept'   ('@AGENTS.md', '@./AGENTS.md', 'See @AGENTS.md for rules')
assert.deepEqual((await ensurePointers(dir, {})).kept, ['CLAUDE.md'])
// 'CLAUDE.md is a symlink to AGENTS.md: kept, AGENTS.md unchanged'
await write('AGENTS.md', 'X\n'); await fs.symlink('AGENTS.md', path.join(dir, 'CLAUDE.md'))
assert.deepEqual((await ensurePointers(dir, {})).kept, ['CLAUDE.md'])
assert.equal(await read('AGENTS.md'), 'X\n')
// 'gemini is written when .gemini/ exists, or when asked for'
await fs.mkdir(path.join(dir, '.gemini')); assert.ok((await ensurePointers(dir, {})).written.includes('GEMINI.md'))
assert.ok((await ensurePointers(dir2, { tools: ['gemini'] })).written.includes('GEMINI.md'))
// 'unknown tool id'
await assert.rejects(ensurePointers(dir, { tools: ['emacs'] }), /Unknown tool: emacs\. Known: /)
// 'a tool with no pointer is accepted and writes nothing'
assert.deepEqual((await ensurePointers(dir3, { tools: ['cursor'] })).written, ['CLAUDE.md'])
```

- [ ] **Step 3: Run to see them fail, implement, run to see them pass**

Resolve a pointer file with `fs.realpath` before reading; if it resolves to the project's `AGENTS.md`, it is kept.

- [ ] **Step 4: Write the failing tests for `gitignore.mjs`**

```js
// 'no .gitignore, not a git repo: created'
assert.equal((await ensureIgnored(dir, { commit: false })).action, 'added')
assert.equal(await read('.gitignore'), '.register/\n')
// 'appended to an existing file without a final newline'
await write('.gitignore', 'node_modules'); await ensureIgnored(dir, { commit: false })
assert.equal(await read('.gitignore'), 'node_modules\n.register/\n')
// 'already ignored, any spelling: kept'
for (const line of ['.register/', '.register', '/.register/', '/.register', '.register/*'])
  { await write('.gitignore', line + '\n'); assert.equal((await ensureIgnored(dir, { commit: false })).action, 'kept') }
// '--commit: nothing written'
assert.equal((await ensureIgnored(emptyDir, { commit: true })).action, 'committed')
assert.equal(await exists('.gitignore'), false)
// 'git already tracks .register/: tracked, nothing written'   (git init, add and commit .register/tasks/index in the temp dir)
assert.equal((await ensureIgnored(repoDir, { commit: false })).action, 'tracked')
// 'git is not on PATH: behaves as not a repo'   (call with env PATH set to an empty folder)
assert.equal((await ensureIgnored(dir, { commit: false, env: { PATH: emptyBin } })).action, 'added')
```

`ensureIgnored` takes an optional `env` for the `git ls-files .register` call, used only by the last test.

- [ ] **Step 5: Run to see them fail, implement, run to see them pass**

- [ ] **Step 6: Write the failing end-to-end tests, `cli/test/e2e.test.mjs`**

Run the real command with `child_process.spawnSync(process.execPath, [bin, ...args], { cwd: dir })`, which has no terminal attached.

```js
// 'full run with flags'
const r = run(['init', '--initials', 'sz', '--sync', 'none'])
assert.equal(r.status, 0)
assert.match(read('AGENTS.md'), /^Initials: sz$/m)
assert.match(read('AGENTS.md'), /^Sync: none\. The register is local to this machine and git-ignored\.$/m)
for (const f of ['.register/index', '.register/learnings/index', 'CLAUDE.md', '.gitignore']) assert.ok(exists(f), f)
assert.match(r.stdout, /Created/); assert.match(r.stdout, /ask any agent to do something/)
// 'second run: exit 0, every file byte-identical, says nothing was created'
const before = snapshot(dir); const r2 = run(['init', '--initials', 'sz', '--sync', 'none'])
assert.equal(r2.status, 0); assert.deepEqual(snapshot(dir), before); assert.match(r2.stdout, /Nothing to create/)
// 'no terminal and no initials: exit 2, names the flag, writes nothing'
const r3 = run(['init'], emptyDir)
assert.equal(r3.status, 2); assert.match(r3.stderr, /--initials/); assert.deepEqual(fs.readdirSync(emptyDir), [])
// 'no terminal, initials given, no sync: sync is none'
assert.equal(run(['init', '--initials', 'ak'], dir2).status, 0)
assert.match(read2('AGENTS.md'), /^Sync: none\. The register is local/m)
// 'older block: warns, exit 0, AGENTS.md unchanged, learnings/ added'
assert.match(r4.stdout, /older Agent Register block/); assert.match(r4.stdout, /AGENTS-BLOCK\.md/)
// '--commit'
assert.match(read5('AGENTS.md'), /^Sync: none\. The register is committed to Git\.$/m); assert.equal(exists5('.gitignore'), false)
// 'usage error: exit 2 and the help text'
assert.equal(run(['init', '--bogus']).status, 2)
// '--help and --version: exit 0'
assert.match(run(['--version']).stdout, /^0\.5\.0\n$/)
// 'bad initials: exit 2, nothing written'
assert.equal(run(['init', '--initials', 'S Z'], emptyDir2).status, 2)
```

- [ ] **Step 7: Run to see them fail**

- [ ] **Step 8: Implement `init.mjs` and `bin.mjs`**

Order inside `init`: resolve and validate every answer first (so a bad answer writes nothing), then `ensureRegister`, `ensureBlock`, `ensurePointers`, `ensureIgnored`.

Prompts, only when `io.isTTY` and the value was not given as a flag and `--yes` was not passed (initials is asked even with `--yes`):
- `Your initials (lowercase, for example sz): ` — asked again on an invalid answer, with the reason.
- `How is .register/ shared? 1) Not shared, local only  2) A sync command or tool  3) Committed to Git [1]: ` — on 2, `Sync command, or a sentence saying which tool to use: `.
- `Add the optional work loop to AGENTS.md? [y/N]: `

`bin.mjs` builds `io` from `node:readline/promises` and `process.stdin.isTTY`, starts with `#!/usr/bin/env node`, exits 0 on success, 2 on `UsageError` (message, then the help text, on stderr), 1 on anything else. The report lists created files, files left alone, the older-block warning when `action` is `kept-older` ("AGENTS.md has an older Agent Register block. Agents will not use learnings/ until it is replaced with the block in AGENTS-BLOCK.md: <repository URL>"), the tracked note when gitignore's action is `tracked`, and ends with "Next: ask any agent to do something. The block makes it create the first task."

- [ ] **Step 9: Run all tests**

Run: `npm test`
Expected: every test passes.

- [ ] **Step 10: Check what would be published, and run from a packed copy**

Run: `npm pack --dry-run`
Expected: the list holds `cli/bin.mjs`, `cli/tools.mjs`, `cli/lib/*`, `AGENTS-BLOCK.md`, `WORKFLOW-BLOCK.md`, `templates/*`, `package.json`, `README.md`, `LICENSE`, and nothing from `app/`, `skills/`, `docs/`, `cli/test/` or `.register/`.

Run: `npm pack && D=$(mktemp -d) && (cd "$D" && npx --yes "$OLDPWD"/agent-register-0.5.0.tgz init --initials sz --sync none) && ls -a "$D" && rm agent-register-0.5.0.tgz`
Expected: exit 0 and `.register`, `AGENTS.md`, `CLAUDE.md`, `.gitignore` listed. This proves the installed package finds the block and templates.

- [ ] **Step 11: Commit**

```bash
chmod +x cli/bin.mjs
git add cli
git commit -m "Installer: tool pointers, gitignore and the init command"
```

---

### Task 5: Claude Code plugin

**Files:**
- Create: `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`
- Modify: `cli/test/repo.test.mjs`

**Interfaces:**
- Produces: plugin `agent-register` in marketplace `agent-register`; skills appear as `agent-register:agent-register`, `agent-register:register-init`, `agent-register:register-check`.

- [ ] **Step 1: Add the failing test, 'plugin manifests'**

```js
const plugin = JSON.parse(read('.claude-plugin/plugin.json')), market = JSON.parse(read('.claude-plugin/marketplace.json'))
assert.equal(plugin.name, 'agent-register'); assert.equal(plugin.version, pkg.version)
assert.equal(market.name, 'agent-register'); assert.ok(market.owner.name)
assert.deepEqual(market.plugins.map((p) => [p.name, p.source]), [['agent-register', './']])
for (const s of ['agent-register', 'register-init', 'register-check']) assert.ok(exists(`skills/${s}/SKILL.md`))
```

Run: `npm test`. Expected: fails, file not found.

- [ ] **Step 2: Write the manifests**

`.claude-plugin/plugin.json`:

```json
{
  "name": "agent-register",
  "version": "0.5.0",
  "description": "Skills that teach an agent the Agent Register convention: tasks, learnings, mistakes and memory in plain files under .register/.",
  "author": { "name": "Salman", "url": "https://github.com/salmanzafar949" },
  "repository": "https://github.com/salmanzafar949/agent-register",
  "license": "MIT",
  "keywords": ["memory", "agents", "tasks"]
}
```

`.claude-plugin/marketplace.json`:

```json
{
  "name": "agent-register",
  "description": "Agent Register: shared memory for coding agents, in plain files.",
  "owner": { "name": "Salman", "url": "https://github.com/salmanzafar949" },
  "plugins": [
    { "name": "agent-register", "source": "./", "description": "Skills for working with a project's .register/ folder." }
  ]
}
```

- [ ] **Step 3: Validate and install from the local folder**

Run: `npm test` — expected: passes.
Run: `claude plugin validate .` — expected: last line `✔ Validation passed`. If it rejects `"./"` as the source, use `"."` (the documentation allows both for the root), change the test to match, and run both again.
Run: `claude plugin marketplace add . && claude plugin install agent-register@agent-register && claude plugin details agent-register`
Expected: the details list the three skills.
Then: `claude plugin uninstall agent-register@agent-register && claude plugin marketplace remove agent-register`, so the developer's own setup is left as it was. If either command does not exist under that name, run `claude plugin --help` and use the one it lists.

- [ ] **Step 4: Commit**

```bash
git add .claude-plugin cli/test/repo.test.mjs
git commit -m "Claude Code plugin and marketplace manifests"
```

---

### Task 6: README, and finishing the register

**Files:**
- Modify: `README.md`, `AGENTS.md` (the "What this repo is" list), `cli/test/repo.test.mjs`

- [ ] **Step 1: Add the failing test, 'README'**

```js
assert.match(readme, /npx agent-register init/)
assert.match(readme, /npx github:salmanzafar949\/agent-register init/)
assert.match(readme, /claude plugin marketplace add salmanzafar949\/agent-register/)
assert.match(readme, /learnings\//)
assert.doesNotMatch(readme, /Nothing\s+to install/)
```

- [ ] **Step 2: Change `README.md`**

- **Intro and "Why this is better":** add learnings beside mistakes. Replace the "Zero tooling" bullet's "Nothing to install" with: the register is folders, markdown and a short block; the installer only saves typing and never becomes required.
- **How it works:** add `index` and `learnings/` to the tree; the loop line becomes "fetch → find the task → load its memory, matching mistakes and learnings → work → checkpoint → write back".
- **A new short section, "Learnings":** what one is, that only its author edits it and anyone else supersedes it, and why (no edit can be lost on any sync). Six lines at most.
- **Quick start**, in this order: `npx agent-register init` (and the `github:` form, marked "before the npm release"); the two plugin commands for Claude Code; "No Node? Paste this into any agent: *Read https://github.com/salmanzafar949/agent-register/blob/main/skills/register-init/SKILL.md and set up Agent Register in this project.*"; then the by-hand steps, with `learnings` added to the `mkdir` line and the contents page.
- **A table "Which file each tool reads"**, from `cli/tools.mjs`, with the documentation links.
- **Contents and Roadmap:** list `cli/` and `.claude-plugin/`; move the installer and learnings out of the roadmap; add "the app's server does not carry learnings yet".

In `AGENTS.md`, add `cli/` and `.claude-plugin/` to the "What this repo is" list, and under "Rules" one line: "Run `npm test` at the root before saying spec, block, skill or installer work is done."

- [ ] **Step 3: Run every test**

Run: `npm test` — expected: all pass, and `AGENTS.md` is still within 120 lines.
Run: `(cd app && npm test)` — expected: passes as before; nothing in `app/` changed.

- [ ] **Step 4: Commit**

```bash
git add README.md AGENTS.md cli/test/repo.test.mjs
git commit -m "README: install with npx or the plugin, and learnings"
```

- [ ] **Step 5: Use the new layout in this repository's own register, and write back**

Run `node cli/bin.mjs init --initials sz --sync none` in the repository root.
Expected: it adds `.register/learnings/index` and `.register/index`, reports `AGENTS.md` and `CLAUDE.md` kept, and changes no tracked file (`git status --short` is unchanged).

Write one real learning from this work, for example that the block and templates are read from the repository root by both the spec and the installer, so they are never copied. Then finish task `T-20261206-sz-1` per the block: status `in review` (Part 4 remains, as a child `T-20261206-sz-1.1 — app carries learnings`), artifacts, the learning, memory with the current commit, index lines, and the claim emptied last.
