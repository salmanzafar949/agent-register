// Keeps the files that describe the same thing in step with each other.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const root = new URL('../../', import.meta.url)
const read = (p) => readFileSync(new URL(p, root), 'utf8')
const exists = (p) => existsSync(new URL(p, root))
const linesOf = (text) => text.trimEnd().split('\n')

const CONTENTS = `# Register contents

- [Tasks](tasks/index): what is being done, and by whom
- [Learnings](learnings/index): what is known about this project
- [Mistakes](mistakes/index): what went wrong, and the rule that prevents it
- [Memory](memory/index): what happened on each task
- [Artifacts](artifacts/index): what each task produced
- [Sprints](sprints/index): which tasks are planned for when

## Topics
`

test('block copies are identical', () => {
  assert.equal(read('AGENTS-BLOCK.md'), read('skills/register-init/block.md'))
  assert.equal(read('WORKFLOW-BLOCK.md'), read('skills/register-init/workflow.md'))
})

test('block covers learnings and stays short', () => {
  const block = read('AGENTS-BLOCK.md')
  const lines = linesOf(block)
  assert.match(block, /learnings\/index/)
  assert.match(block, /supersedes: \[/)
  assert.ok(lines.length <= 74, `block is ${lines.length} lines`)
  assert.match(lines.at(-4), /^Initials:/)
  assert.match(lines.at(-3), /^Sync:/)
  assert.match(lines.at(-2), /^Board:/)
  assert.match(lines.at(-1), /^Project:/)
})

test('the block has a quick path for small changes, complete without the skill', () => {
  const block = read('AGENTS-BLOCK.md')
  for (const re of [/Small change/, /\.register\/log/, /task: log/, /\.link\.json/, /in doubt/i, /names no (existing )?task or board item/,
    /finish (it )?in this session/, /nothing will be left for the next agent/, /a mistake \(step 6\) or none/, /Both have task: log/,
    /\.register\/templates\/log/, /If it stops being small, start at step 1/]) assert.match(block, re)
  // Shown in full: a first run with the real tool, given only "as its first lines show", dropped the dash and wrote "bn" and "pending".
  assert.match(block, /^  - <date> \| <what was done> \| <agent>\/<initials> \| <short HEAD> \| <their ids or none>$/m)
  // Found by the review: the block must say what a small change does not do, and nothing may share the format line.
  for (const re of [/has no task file, claim or memory file and skips the steps below/, /write no log line/, /is - when not in Git/,
    /" not committed"/, /does not make it a full task/, /Then sync back\./]) assert.match(block, re)
  assert.match(block, /after your commit/)
  // Measured on 2026-12-16: every session opened AGENTS.md again with cat, about 1.5k tokens and sometimes a whole call.
  assert.match(block, /You are reading this file now: do not open it again\./)
  // A learning is for what the code does not show: Codex wrote "the greeting function is exported from greet.mjs".
  assert.match(block, /for each project fact you were told or found that the code does not show, or none\./)
  assert.ok(block.indexOf('Small change') < block.indexOf('Before starting'))
  // The skill is for a full task: a small change does not load it.
  const skillLine = block.indexOf('agent-register skill')
  assert.ok(skillLine > block.indexOf('Small change'))
  assert.match(block, /Full task: load the agent-register skill/)
})

test('small changes and the log: block, spec, formats and README agree', () => {
  const spec = read('SPEC.md')
  const formats = read('skills/agent-register/formats.md')
  for (const [name, text] of [['SPEC.md', spec], ['formats.md', formats], ['README.md', read('README.md')]]) {
    assert.match(text, /\.register\/log/, name)
    assert.match(text, /date \| what was done \| who \| commit \| entries/, name)
  }
  for (const [name, text] of [['SPEC.md', spec], ['formats.md', formats]]) assert.match(text, /task: log/, name)
  assert.match(spec, /^Version 0\.6 · 2026-12-\d\d$/m)
  assert.match(spec, /^### Log — `\.register\/log`$/m)
  assert.match(spec, /^└── log\b|^    ├── log\b/m)
  for (const re of [/in doubt/i, /\.link\.json/, /names no existing task or board item/, /finish it in this session/, /nothing (is|will be) left for the next agent/,
    /MUST NOT edit or reorder/, /No log line is written/, /not committed/, /merge conflict at the end of the file/]) assert.match(spec, re)
  assert.equal(linesOf(read('templates/log'))[1], '# - date | what was done | who | commit | entries')
})

test('skills carry the quick path', () => {
  const skill = read('skills/agent-register/SKILL.md')
  const description = skill.match(/^description: (.*)$/m)[1]
  assert.match(description, /full task/)
  assert.doesNotMatch(description, /any task/)
  assert.match(description, /small change/i)
  for (const re of [/^## Small change\?$/m, /\.register\/log/, /task: log/, /in doubt/i, /names no task or board item/, /finish it in this session/,
    /a mistake or none/i, /If it stops being small/]) assert.match(skill, re)
  assert.match(skill, /- <date> \| <what was done> \| <agent>\/<initials> \| <short HEAD> \| <their ids or none>/)
  assert.match(skill, /skip everything under Start/)
  assert.match(skill, /after your (last )?commit/)
  // Codex, first run: who was `/root/bn`, the hash 40 characters, entries `L-...; no mistakes`.
  for (const re of [/for example `codex\/sz`/, /the single word `none`/, /separated by a space/, /A refused commit does not make it a full\s+task/]) assert.match(skill, re)
  assert.match(skill, /that the code does not show/)
  assert.match(read('SPEC.md'), /told or found that the code does not show/)
  assert.ok(skill.indexOf('## Small change?') < skill.indexOf('## Start'))
  assert.match(read('skills/agent-register/team.md'), /no quick path/i)
  for (const f of ['learnings.md', 'mistakes.md']) assert.match(read(`skills/agent-register/${f}`), /task: log/, f)
  const check = read('skills/register-check/SKILL.md')
  for (const re of [/\.register\/log/, /five fields/, /task: log/, /Malformed log line/, /No `\.register\/log`/]) assert.match(check, re)
  const init = read('skills/register-init/SKILL.md')
  assert.match(init, /\.register\/log/)
  assert.match(init, /# - date \| what was done \| who \| commit \| entries/)
})

test('review fixes for the quick path: templates, skill steps, README figures and the cut-off limit', () => {
  // The templates are what a block-only agent copies: they must allow `task: log`.
  for (const f of ['learning.md', 'mistake.md']) assert.match(read(`templates/${f}`), /^task: .*or `?log`? for a small change/m, f)
  // The numbered steps for writing one do not send a small change looking for a task file.
  for (const f of ['learnings.md', 'mistakes.md']) {
    const text = read(`skills/agent-register/${f}`)
    assert.match(text, /On a small change, skip this step/, f)
    assert.match(text, /`task: log` on a small change/, f)
  }
  // The README gives the whole result, not only the sessions that took the quick path.
  const readme = read('README.md')
  assert.match(readme, /15 percent more/)
  assert.match(readme, /22 percent/)
  assert.match(readme, /a folder (Claude Code|the tool) trusts/)
  // A session cut off part-way on the quick path leaves nothing: said in the known limits.
  assert.match(read('SPEC.md'), /A small change that is cut off part-way leaves nothing in the register/)
  assert.match(read('bench/RESULTS.md'), /\| Extra over plain \| \| 66 percent \| 42 percent \|/)
  assert.match(read('bench/RESULTS.md'), /^## Run 7: /m)
  assert.match(read('bench/RESULTS.md'), /\| Extra over plain, cost \| \| 15 percent \| \| 22 percent \|/)
  assert.match(read('bench/RESULTS.md'), /never opened `AGENTS\.md`/)
})

test("this repository's AGENTS.md carries the current block and fits", () => {
  const agents = read('AGENTS.md')
  const n = linesOf(agents).length
  assert.ok(n >= 50 && n <= 120, `AGENTS.md is ${n} lines`)
  for (const l of linesOf(read('AGENTS-BLOCK.md')).slice(0, -4)) assert.ok(agents.includes(l), l)
})

test('spec is 0.6 and defines learnings', () => {
  const spec = read('SPEC.md')
  assert.match(spec, /^Version 0\.6 · /m)
  assert.match(spec, /L-<YYYYMMDD>-<initials>-<n>/)
  assert.match(spec, /### Learning — `learnings\/<id>-<slug>\.md`/)
  assert.match(spec, /### Contents page — `\.register\/index`/)
})

test('templates', () => {
  assert.equal(read('templates/contents.md'), CONTENTS)
  const learning = exists('templates/learning.md') ? read('templates/learning.md') : ''
  for (const f of ['id:', 'task:', 'tags: []', 'date:', 'supersedes: []', 'related: []', '## What is true', '## How we know', '## See also']) {
    assert.ok(learning.includes(f), f)
  }
  assert.doesNotMatch(learning, /^status:/m)
  assert.match(read('templates/task.md'), /^learnings: \[\]$/m)
})

test('package ships no dependencies', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.dependencies, undefined)
})

test('skills cover learnings', () => {
  assert.match(read('skills/agent-register/SKILL.md'), /learnings\/index/)
  assert.match(read('skills/agent-register/SKILL.md'), /\[learnings\.md\]\(learnings\.md\)/)
  assert.match(read('skills/agent-register/formats.md'), /## Learning: `learnings\/<id>-<slug>\.md`/)
  assert.ok(exists('skills/agent-register/learnings.md'), 'learnings.md')
  assert.match(read('skills/agent-register/learnings.md'), /supersedes/)
  assert.match(read('skills/register-init/SKILL.md'), /\.register\/learnings/)
  assert.match(read('skills/register-init/SKILL.md'), /\.register\/index/)
  assert.match(read('skills/register-check/SKILL.md'), /Supersede not in the index/)
})

test('plugin manifests', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.ok(exists('.claude-plugin/plugin.json') && exists('.claude-plugin/marketplace.json'), 'manifests exist')
  const plugin = JSON.parse(read('.claude-plugin/plugin.json'))
  const market = JSON.parse(read('.claude-plugin/marketplace.json'))
  assert.equal(plugin.name, 'agent-register')
  assert.equal(plugin.version, pkg.version)
  assert.equal(market.name, 'agent-register')
  assert.ok(market.owner.name)
  assert.deepEqual(market.plugins.map((p) => [p.name, p.source]), [['agent-register', './']])
  for (const s of ['agent-register', 'register-init', 'register-check']) assert.ok(exists(`skills/${s}/SKILL.md`), s)
})

test('README', async () => {
  const readme = read('README.md')
  assert.match(readme, /npx agent-register init/)
  // The package is on npm; the GitHub form is for trying what is on dev before it is released.
  assert.match(readme, /npx github:salmanzafar949\/agent-register#dev init/)
  assert.doesNotMatch(readme, /Before the npm release|npm release is not yet made/)
  assert.match(readme, /npmjs\.com\/package\/agent-register/)
  assert.match(readme, /claude plugin marketplace add salmanzafar949\/agent-register/)
  assert.match(readme, /learnings\//)
  assert.doesNotMatch(readme, /Nothing\s+to install/)
  const { TOOLS } = await import('../tools.mjs')
  for (const t of TOOLS) assert.ok(readme.includes(t.name) && readme.includes(t.docs), `README lists ${t.name} with its documentation link`)
})

test('review fixes: the texts agree on superseding, topics and what is shared', () => {
  const check = read('skills/register-check/SKILL.md')
  assert.doesNotMatch(check, /whose status says `active`/)
  assert.match(read('AGENTS-BLOCK.md'), /Topics in \.register\/index/)
  assert.doesNotMatch(read('README.md'), /no two people ever write the same file/)
  for (const f of ['README.md', 'SPEC.md']) {
    assert.match(read(f), /learnings\/index` and the contents page are shared files/, f)
    assert.match(read(f), /two people (must not|do not) use the same initials/i, f)
  }
})

test('an older memory folder: skill and README say the same thing', () => {
  const skill = read('skills/register-init/SKILL.md')
  assert.match(skill, /`\.memory\/` or `memory\/`/)
  assert.match(skill, /artifacts\/imported-memory\//)
  assert.match(skill, /Do not move (it|anything) without a yes/)
  assert.match(read('README.md'), /--import-memory/)
  assert.match(read('README.md'), /artifacts\/imported-memory\//)
})

test('the server carries learnings', () => {
  for (const f of ['SPEC.md', 'README.md']) {
    assert.doesNotMatch(read(f), /does not (yet )?carry learnings|does not yet carry `learnings\/`/, f)
  }
  assert.match(read('SPEC.md'), /\*\*Only its author changes a learning\.\*\*/)
  const app = read('app/README.md')
  assert.match(app, /\*\*Learnings:\*\*/)
  assert.match(app, /`learnings\/`/)
  assert.doesNotMatch(app, /`mistakes\/`, `artifacts\/` and `sprints\/`/)
})

test('a block-only agent is shown the formats: index lines with their dash, and where the templates are', () => {
  const block = read('AGENTS-BLOCK.md')
  assert.match(block, /- <id> \| <rule> \| active \[tags\] \| <date> \| <path>/)
  assert.match(block, /- <id> \| <learning> \| active \[tags\] \| <date> \| <path>/)
  assert.match(block, /\.register\/templates\//)
  assert.equal(read('templates/index'), "# One line per entry, never details. Edit only your own task's lines.\n# - id | title | status | last updated | path\n")
  assert.ok(read('skills/register-init/SKILL.md').includes('# - id | title | status | last updated | path'))
  assert.ok(read('README.md').includes("printf '# - id | title | status | last updated | path"))
  assert.match(read('SPEC.md'), /`\.register\/templates\/`/)
  assert.match(read('skills/register-check/SKILL.md'), /`templates\/`/)
})

test('the test for writing a learning is concrete, in the block and the skill', () => {
  assert.doesNotMatch(read('skills/agent-register/SKILL.md'), /Most tasks add none/)
  assert.match(read('skills/agent-register/SKILL.md'), /would the next agent working on\s+this code need it/i)
  assert.match(read('skills/agent-register/learnings.md'), /Decisions/)
})

test('the memory file has a Learned section, and the learning step works from it', () => {
  assert.match(read('templates/memory.md'), /^## Learned$/m)
  assert.match(read('SPEC.md'), /^## Learned$/m)
  assert.match(read('skills/agent-register/formats.md'), /^## Learned$/m)
  assert.match(read('skills/agent-register/handoff.md'), /\| Learned \|/)
  const block = read('AGENTS-BLOCK.md')
  assert.match(block, /Learned/)
  assert.match(block, /or write\s+none/)
  assert.match(read('skills/agent-register/SKILL.md'), /## Learned/)
})

test('product documentation: block, templates, skill, spec and README agree', () => {
  assert.equal(read('DOCS-BLOCK.md'), read('skills/register-init/docs.md'))
  const docs = read('DOCS-BLOCK.md')
  assert.ok(docs.startsWith('## Product documentation\n'))
  assert.ok(linesOf(docs).length <= 20, `docs block is ${linesOf(docs).length} lines`)
  for (const s of ['docs/product/features/<feature>.md', '.register/templates/feature.md', 'docs/product/glossary.md', 'docs/product/index.md', 'depends_on', 'under "Docs"', 'write none']) assert.ok(docs.includes(s), s)
  const page = read('templates/feature.md')
  for (const f of ['feature:', 'title:', 'status: built', 'depends_on: []', 'tasks: []', '## What it does', '## How to use it', '## Rules', '## How it works (for developers)', '## Changes']) assert.ok(page.includes(f), f)
  assert.match(read('templates/product-index.md'), /## Features[\s\S]*## Feature graph/)
  assert.match(read('templates/glossary.md'), /^# Glossary/)
  const skill = read('skills/register-docs/SKILL.md')
  assert.match(skill, /^name: register-docs$/m)
  for (const s of ['20 words or fewer', 'active voice', 'graph TD', 'not "STE100\ncompliant"']) assert.ok(skill.includes(s), s)
  assert.match(read('SPEC.md'), /docs\/product\//)
  assert.match(read('README.md'), /--docs/)
  assert.match(read('skills/register-check/SKILL.md'), /docs\/product\//)
  assert.ok(JSON.parse(read('package.json')).files.includes('DOCS-BLOCK.md'))
})

test('board references: block, task format, spec and README agree', () => {
  const block = read('AGENTS-BLOCK.md')
  assert.match(block, /put its id\s+in the task's refs and in your commit messages/)
  assert.match(read('templates/task.md'), /^refs: \[\]/m)
  assert.match(read('templates/task.md'), /^docs: \[\]/m)
  assert.match(read('SPEC.md'), /^refs: /m)
  assert.match(read('SPEC.md'), /^Board: /m)
  assert.match(read('skills/agent-register/formats.md'), /^refs: /m)
  assert.match(read('README.md'), /--board/)
})

test('a refused commit: the block, the skill and the spec say to finish all the same, and not to repeat a mistake', () => {
  const block = read('AGENTS-BLOCK.md')
  assert.match(block, /cannot commit/)
  assert.match(block, /not a\s+mistake/)
  assert.match(block, /mistakes\/index does not already/)
  const skill = read('skills/agent-register/SKILL.md')
  assert.match(skill, /refuses to commit|cannot commit/)
  const mistakes = read('skills/agent-register/mistakes.md')
  assert.match(mistakes, /refused commit/)
  assert.match(mistakes, /already has a rule/)
  assert.match(read('SPEC.md'), /cannot commit/)
})

test('not only code: the Git steps are conditional in the block, the skill and the spec', () => {
  const block = read('AGENTS-BLOCK.md')
  assert.match(block, /if the project is in Git/)
  assert.doesNotMatch(block, /commit is the current HEAD\./)
  const skill = read('skills/agent-register/SKILL.md')
  assert.match(skill, /not in Git/)
  assert.match(skill, /Project:/)
  assert.match(read('SPEC.md'), /^Project: /m)
  assert.match(read('SPEC.md'), /not in Git/)
  assert.match(read('skills/register-check/SKILL.md'), /not in Git/)
  assert.match(read('README.md'), /not only for code|not limited to code/i)
})

test('the package is ready to publish, and the pipeline is there', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.repository.url, 'git+https://github.com/salmanzafar949/agent-register.git')
  assert.equal(pkg.homepage, 'https://github.com/salmanzafar949/agent-register#readme')
  assert.ok(pkg.keywords.includes('agents-md'))
  assert.equal(pkg.private, undefined)
  const publish = read('.github/workflows/publish.yml')
  assert.match(publish, /branches: \[main\]/)
  assert.match(publish, /id-token: write/)
  assert.match(publish, /npm publish --access public --provenance/)
  // A token, if used at all, comes only from the repository's secrets.
  assert.doesNotMatch(publish.replace(/secrets\.NPM_TOKEN|\$\{NPM_TOKEN\}|NPM_TOKEN:|env\.NPM_TOKEN|named NPM_TOKEN/g, ''), /NPM_TOKEN|npm_[A-Za-z0-9]{20,}/)
  assert.match(publish, /node cli\/release-version\.mjs/)
  assert.match(publish, /git push origin HEAD:dev/)
  assert.match(publish, /\.github\/scripts\/package-changed\.sh/)
  assert.ok(exists('.github/scripts/package-changed.sh'))
  assert.ok(!pkg.files.some((f) => f.includes('release-version')), 'the release helper is not shipped')
  // The checks run on dev. main does not run them again when dev passed them for the same content.
  const ci = read('.github/workflows/ci.yml')
  assert.match(ci, /push:\n    branches: \[dev\]/)
  assert.doesNotMatch(ci, /main\]/)
  assert.match(publish, /--workflow ci\.yml --commit "\$sha" --status success/)
  assert.match(publish, /steps\.checked\.outputs\.passed != 'yes'/)
  assert.match(publish, /actions: read/)
})
