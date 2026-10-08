import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { readHistory } from '../src/core/history'
import { list, str } from '../src/core/parse'
import { loadRegister } from '../src/core/register'
import { MEMORY_BODY, MISTAKE_BODY } from '../src/core/write'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { identity } from '../src/server/context'
import { MISTAKE_FILE, MISTAKE_ID, SCRIPT_TAG, TASK_FILE, TASK_ID, fixtureV2, makeProject, scriptProblems, tempDir, disk } from './helpers'

let root: string
let project: string

// A fixed clock, so new IDs and dates are known. It is earlier than the modification
// times of the files each test writes, so the fixture's claim counts as live.
const NOW = new Date(2026, 9, 2, 12, 0, 0)
const TODAY = '2026-10-02'
const app = (now: () => Date = () => NOW) => createApp({ now })
const later = () => new Date(Date.now() + 5 * 60 * 60 * 1000)

const get = async (url: string) => {
  const res = await app().request(url)
  return { status: res.status, html: await res.text() }
}
const post = (url: string, fields: Record<string, string>, opts: { origin?: string; now?: () => Date } = {}) =>
  app(opts.now).request(url, {
    method: 'POST', body: new URLSearchParams(fields), headers: { origin: opts.origin ?? 'http://localhost' },
  })
const hashIn = (html: string) => /name="hash" value="([0-9a-f]*)"/.exec(html)![1]
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const indexLines = (folder: string) => read(`${folder}/index`).split('\n').filter((l) => l.startsWith('- '))
const task = async () => (await loadRegister(disk(root))).tasks.find((t) => t.id === TASK_ID)!
const setIdentity = (initials: string, name: string) =>
  saveConfig({ initials, name, projects: [{ id: 'demo', name: 'Demo', path: project }] })
const swap = (rel: string, from: string, to: string) => fs.writeFileSync(path.join(root, rel), read(rel).replace(from, to))
const setClaim = (who: string) => {
  fs.writeFileSync(path.join(root, TASK_FILE), read(TASK_FILE).replace('claimed_by: codex/sz', `claimed_by: ${who}`))
}

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
  ;({ root, project } = makeProject(fixtureV2()))
  setIdentity('sz', 'salman')
})

describe('identity', () => {
  it('is <name>/<initials>, with viewer when there is no name and nothing when there are no initials', async () => {
    expect(identity({ initials: 'sz', name: 'Salman Zafar', projects: [] })).toBe('salman-zafar/sz')
    expect(identity({ initials: 'sz', name: '', projects: [] })).toBe('viewer/sz')
    expect(identity({ initials: '', name: 'salman', projects: [] })).toBe('')
    expect(identity({ initials: 'not valid', name: 'salman', projects: [] })).toBe('')
  })
})

describe('creating a task', () => {
  it('shows the form at /tasks/new, not the task page for an ID of "new"', async () => {
    const { status, html } = await get('/p/demo/tasks/new')
    expect(status).toBe(200)
    expect(html).toContain('<h1>New task</h1>')
    expect(html).toContain('action="/p/demo/tasks"')
    expect(scriptProblems(html)).toEqual([])
  })

  it('writes the file and its index line, and redirects to the task', async () => {
    const before = indexLines('tasks')
    const res = await post('/p/demo/tasks', { title: 'Rate-limit refunds', tags: 'api, payments', goal: 'Refunds are limited.\r\nPer user.' })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/p/demo/tasks/T-20261002-sz-1')
    const rel = 'tasks/T-20261002-sz-1-rate-limit-refunds.md'
    const made = (await loadRegister(disk(root))).tasks.find((t) => t.id === 'T-20261002-sz-1')!
    expect(made.path).toBe(rel)
    expect(str(made.data.status)).toBe('open')
    expect(str(made.data.claimed_by)).toBe('')
    expect(list(made.data.tags)).toEqual(['api', 'payments'])
    expect(str(made.data.updated)).toBe(TODAY)
    expect(str(made.data.memory)).toBe('memory/T-20261002-sz-1.md')
    expect(made.body).toBe('## Goal\nRefunds are limited.\nPer user.\n\n## Children\n')
    expect(indexLines('tasks')).toEqual([...before, `- T-20261002-sz-1 | Rate-limit refunds | open | ${TODAY} | ${rel}`])
    expect((await get('/p/demo/health')).html).toContain('No warnings')
  })

  it('asks for initials first, and keeps what was typed', async () => {
    setIdentity('', 'salman')
    expect((await get('/p/demo/tasks/new')).html).toContain('Set your name')
    const res = await post('/p/demo/tasks', { title: 'Typed title', tags: 'api', goal: 'Typed goal' })
    expect(res.status).toBe(400)
    const html = await res.text()
    expect(html).toContain('Set your name')
    expect(html).toContain('value="Typed title"')
    expect(html).toContain('Typed goal')
    expect((await loadRegister(disk(root))).tasks).toHaveLength(1)
  })

  it('needs a title', async () => {
    const res = await post('/p/demo/tasks', { title: '  ', tags: '', goal: 'g' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('A task needs a title')
    expect((await loadRegister(disk(root))).tasks).toHaveLength(1)
  })
})

describe('editing a task', () => {
  const fields = { title: 'Flaky login', status: 'blocked', tags: 'e2e, ci', body: '## Goal\r\nNew.\r\n' }

  beforeEach(() => setClaim('salman/sz'))

  it('shows the file as it is, with its hash', async () => {
    const { status, html } = await get(`/p/demo/tasks/${TASK_ID}/edit`)
    expect(status).toBe(200)
    expect(html).toContain('value="Flaky e2e login test"')
    expect(html).toContain('<option value="in progress" selected')
    expect(html).toContain('value="e2e, auth"')
    expect(html).toContain('The login test passes 50 runs in a row.')
    expect(hashIn(html)).toMatch(/^[0-9a-f]{64}$/)
    expect(html).not.toContain('name="confirm"')
    expect(scriptProblems(html)).toEqual([])
  })

  it('saves the fields and the body, sets updated, and rewrites only its own index line', async () => {
    fs.appendFileSync(path.join(root, 'tasks/index'), '- T-20260101-ak-1 | someone else | done | 2026-01-01 | tasks/T-20260101-ak-1-x.md\n')
    const hash = hashIn((await get(`/p/demo/tasks/${TASK_ID}/edit`)).html)
    const res = await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, hash })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`/p/demo/tasks/${TASK_ID}`)
    const t = await task()
    expect(str(t.data.title)).toBe('Flaky login')
    expect(str(t.data.status)).toBe('blocked')
    expect(list(t.data.tags)).toEqual(['e2e', 'ci'])
    expect(str(t.data.updated)).toBe(TODAY)
    expect(str(t.data.claimed_by)).toBe('salman/sz')
    expect(list(t.data.mistakes)).toEqual([MISTAKE_FILE])
    expect(t.body).toBe('## Goal\nNew.\n')
    expect(indexLines('tasks')).toEqual([
      `- ${TASK_ID} | Flaky login | blocked (salman/sz) | ${TODAY} | ${TASK_FILE}`,
      '- T-20260101-ak-1 | someone else | done | 2026-01-01 | tasks/T-20260101-ak-1-x.md',
    ])
  })

  it('ends a body that has text with a line break', async () => {
    const hash = hashIn((await get(`/p/demo/tasks/${TASK_ID}/edit`)).html)
    await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, body: '## Goal\nNo break at the end', hash })
    expect(read(TASK_FILE).endsWith('## Goal\nNo break at the end\n')).toBe(true)
  })

  it('rejects a save when the file changed on disk, showing the file as it is now and the typed text', async () => {
    const hash = hashIn((await get(`/p/demo/tasks/${TASK_ID}/edit`)).html)
    fs.appendFileSync(path.join(root, TASK_FILE), '\nAn agent wrote this.\n')
    const res = await post(`/p/demo/tasks/${TASK_ID}/edit`, { title: 't', status: 'done', tags: '', body: 'my unsaved text', hash })
    expect(res.status).toBe(409)
    const html = await res.text()
    expect(html).toContain('changed on disk')
    expect(html).toContain('my unsaved text')
    expect(html).toContain('An agent wrote this.')
    expect(html).toContain('value="Flaky e2e login test"')
    expect(hashIn(html)).not.toBe(hash)
    expect(str((await task()).data.status)).toBe('in progress')
    expect(read(TASK_FILE)).toContain('An agent wrote this.')
  })

  it('rejects a save that carries no hash', async () => {
    const res = await post(`/p/demo/tasks/${TASK_ID}/edit`, fields)
    expect(res.status).toBe(409)
    expect(str((await task()).data.status)).toBe('in progress')
  })

  it('refuses a status the spec does not have, keeping the typed text', async () => {
    const hash = hashIn((await get(`/p/demo/tasks/${TASK_ID}/edit`)).html)
    const res = await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, status: 'deleted', hash })
    expect(res.status).toBe(400)
    const html = await res.text()
    expect(html).toContain('unknown status')
    expect(html).toContain('value="Flaky login"')
    expect(hashIn(html)).toBe(hash)
    expect(str((await task()).data.status)).toBe('in progress')
  })

  it('keeps a status the app does not know, so editing the title does not quietly reopen the task', async () => {
    swap(TASK_FILE, 'status: in progress', 'status: wip')
    const form = (await get(`/p/demo/tasks/${TASK_ID}/edit`)).html
    expect(form).toContain('<option value="wip" selected')
    const hash = hashIn(form)
    expect((await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, status: 'wip', hash })).status).toBe(302)
    expect(str((await task()).data.status)).toBe('wip')
    expect(str((await task()).data.title)).toBe('Flaky login')
    // Any other status that is not a real one is still refused.
    const again = hashIn((await get(`/p/demo/tasks/${TASK_ID}/edit`)).html)
    expect((await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, status: 'deleted', hash: again })).status).toBe(400)
    expect((await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, status: 'done', hash: again })).status).toBe(302)
  })

  it('does not offer to edit a malformed file, and 404s for a task that is not there', async () => {
    fs.writeFileSync(path.join(root, 'tasks/T-20261003-sz-9-bad.md'), '---\nid: T-20261003-sz-9\ntitle: No status\n---\n')
    expect((await get('/p/demo/tasks/T-20261003-sz-9/edit')).status).toBe(400)
    expect((await get('/p/demo/tasks/T-20261003-sz-9')).html).not.toContain('/edit"')
    expect((await get('/p/demo/tasks/T-nope/edit')).status).toBe(404)
    expect((await post('/p/demo/tasks/T-nope/edit', { ...fields, hash: 'x' })).status).toBe(404)
  })
})

describe('the claim warning', () => {
  const fields = { title: 'Flaky login', status: 'blocked', tags: 'e2e', body: '## Goal\nNew.\n' }

  it('asks for confirmation before saving a task someone else holds a live claim on', async () => {
    const form = (await get(`/p/demo/tasks/${TASK_ID}/edit`)).html
    expect(form).toContain('claimed by codex/sz')
    expect(form).toContain('name="confirm"')
    const hash = hashIn(form)
    const warned = await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, hash })
    expect(warned.status).toBe(409)
    const html = await warned.text()
    expect(html).toContain('claimed by codex/sz')
    expect(html).toContain('name="confirm"')
    expect(html).toContain('## Goal\nNew.')
    expect(html).toContain('value="Flaky login"')
    // The hash is still the one the form was opened with, so a later change is still caught.
    expect(hashIn(html)).toBe(hash)
    expect(str((await task()).data.status)).toBe('in progress')

    const saved = await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, hash, confirm: '1' })
    expect(saved.status).toBe(302)
    expect(str((await task()).data.status)).toBe('blocked')
    expect(str((await task()).data.claimed_by)).toBe('codex/sz')
  })

  it('still catches a change on disk made while the confirmation was showing', async () => {
    const hash = hashIn((await get(`/p/demo/tasks/${TASK_ID}/edit`)).html)
    const warned = await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, hash })
    fs.appendFileSync(path.join(root, TASK_FILE), '\nAn agent wrote this.\n')
    const res = await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, hash: hashIn(await warned.text()), confirm: '1' })
    expect(res.status).toBe(409)
    expect(await res.text()).toContain('changed on disk')
  })

  it('does not ask when the claim is your own, has expired, or is not there', async () => {
    const save = async (now?: () => Date) => {
      const hash = hashIn((await get(`/p/demo/tasks/${TASK_ID}/edit`)).html)
      return (await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, hash }, { now })).status
    }
    expect(await save(later)).toBe(302)
    setIdentity('sz', 'codex')
    expect(await save()).toBe(302)
    setIdentity('sz', 'salman')
    expect(await save()).toBe(409)
    await post(`/p/demo/tasks/${TASK_ID}/release`, { confirm: '1' })
    expect(await save()).toBe(302)
  })

  it('treats a claim with the same name but other initials as someone else', async () => {
    setIdentity('ak', 'codex')
    const hash = hashIn((await get(`/p/demo/tasks/${TASK_ID}/edit`)).html)
    expect((await post(`/p/demo/tasks/${TASK_ID}/edit`, { ...fields, hash })).status).toBe(409)
  })
})

describe('children, claiming and releasing', () => {
  it('adds a child under Children and updates the index line', async () => {
    const res = await post(`/p/demo/tasks/${TASK_ID}/children`, { title: 'tune timeouts' })
    expect(res.status).toBe(302)
    expect((await task()).body).toContain(`### ${TASK_ID}.1 — retry wrapper\n### ${TASK_ID}.2 — tune timeouts\n`)
    // The child has its own file and index line, and the change is in the task's history under the person at the viewer.
    const child = `${TASK_ID}.2`
    const made = (await loadRegister(disk(root))).tasks.find((x) => x.id === child)!
    expect([str(made.data.parent), str(made.data.status)]).toEqual([TASK_ID, 'open'])
    expect(indexLines('tasks')).toEqual([
      `- ${TASK_ID} | Flaky e2e login test | in progress (codex/sz) | ${TODAY} | ${TASK_FILE}`,
      `- ${child} | tune timeouts | open | ${TODAY} | ${made.path}`,
    ])
    expect((await readHistory(disk(root), TASK_ID)).map((e) => [e.actor, e.type, e.data])).toEqual([['salman/sz', 'child', { child }]])
    const empty = await post(`/p/demo/tasks/${TASK_ID}/children`, { title: ' ' })
    expect(empty.status).toBe(400)
    expect((await task()).body).not.toContain(`${TASK_ID}.3`)
  })

  it('does not add a child to a subtask, or show the form for it', async () => {
    await post(`/p/demo/tasks/${TASK_ID}/children`, { title: 'tune timeouts' })
    const child = `${TASK_ID}.2`
    const res = await post(`/p/demo/tasks/${child}/children`, { title: 'deeper' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('is a subtask and cannot have subtasks')
    expect((await get(`/p/demo/tasks/${child}`)).html).not.toContain('/children"')
    expect((await loadRegister(disk(root))).tasks).toHaveLength(2)
  })

  it('does not claim a subtask whose parent is blocked', async () => {
    await post(`/p/demo/tasks/${TASK_ID}/children`, { title: 'tune timeouts' })
    const child = `${TASK_ID}.2`
    fs.writeFileSync(path.join(root, TASK_FILE), read(TASK_FILE).replace('status: in progress', 'status: blocked'))
    const res = await post(`/p/demo/tasks/${child}/claim`, {})
    expect(res.status).toBe(409)
    expect(await res.text()).toContain(`${child} cannot be claimed: its parent ${TASK_ID} is blocked`)
    expect(str((await loadRegister(disk(root))).tasks.find((x) => x.id === child)!.data.claimed_by)).toBe('')
  })

  it('refuses to mark a task done while a subtask is unfinished, and says why', async () => {
    await post(`/p/demo/tasks/${TASK_ID}/children`, { title: 'tune timeouts' })
    setClaim('salman/sz')
    const form = await get(`/p/demo/tasks/${TASK_ID}/edit`)
    const res = await post(`/p/demo/tasks/${TASK_ID}/edit`, { title: 'Flaky', status: 'done', tags: '', body: (await task()).body, hash: hashIn(form.html) })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain(`cannot be done while a subtask is unfinished: ${TASK_ID}.2 is open`)
    expect(str((await task()).data.status)).toBe('in progress')
  })

  it('offers in review as a status and records an edit in the history', async () => {
    setClaim('salman/sz')
    const form = await get(`/p/demo/tasks/${TASK_ID}/edit`)
    expect(form.html).toContain('<option value="in review"')
    const res = await post(`/p/demo/tasks/${TASK_ID}/edit`, { title: 'Flaky e2e login test', status: 'in review', tags: 'e2e, auth', body: (await task()).body, hash: hashIn(form.html) })
    expect(res.status).toBe(302)
    expect(str((await task()).data.status)).toBe('in review')
    expect((await readHistory(disk(root), TASK_ID)).map((e) => [e.actor, e.type, e.data])).toEqual([
      ['salman/sz', 'changed', { field: 'status', from: 'in progress', to: 'in review' }],
    ])
    expect((await get('/p/demo/tasks?status=in+review')).html).toContain(TASK_ID)
    expect((await get('/p/demo')).html).toContain('in review')
  })

  it('claims an unclaimed task as <name>/<initials> and makes an open task in progress', async () => {
    setIdentity('sz', 'Salman Zafar')
    const made = await post('/p/demo/tasks', { title: 'Fresh', tags: '', goal: '' })
    const id = made.headers.get('location')!.split('/').pop()!
    const res = await post(`/p/demo/tasks/${id}/claim`, {})
    expect(res.status).toBe(302)
    const t = (await loadRegister(disk(root))).tasks.find((x) => x.id === id)!
    expect(str(t.data.claimed_by)).toBe('salman-zafar/sz')
    expect(str(t.data.claimed_at)).toBe(NOW.toISOString().replace(/\.\d{3}Z$/, 'Z'))
    expect(str(t.data.status)).toBe('in progress')
    expect(indexLines('tasks')).toContain(`- ${id} | Fresh | in progress (salman-zafar/sz) | ${TODAY} | ${t.path}`)
  })

  it('claims as viewer/<initials> when no name is saved', async () => {
    setIdentity('sz', '')
    await post(`/p/demo/tasks/${TASK_ID}/release`, { confirm: '1' })
    await post(`/p/demo/tasks/${TASK_ID}/claim`, {})
    expect(str((await task()).data.claimed_by)).toBe('viewer/sz')
  })

  it('does not claim without initials, and says to set them', async () => {
    await post(`/p/demo/tasks/${TASK_ID}/release`, { confirm: '1' })
    setIdentity('', 'salman')
    expect((await get(`/p/demo/tasks/${TASK_ID}`)).html).toContain('Set your name')
    const res = await post(`/p/demo/tasks/${TASK_ID}/claim`, {})
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('Set your name')
    expect(str((await task()).data.claimed_by)).toBe('')
  })

  it('does not take over a live claim held by someone else, but takes over an expired one', async () => {
    const res = await post(`/p/demo/tasks/${TASK_ID}/claim`, {})
    expect(res.status).toBe(409)
    expect(await res.text()).toContain('codex/sz')
    expect(str((await task()).data.claimed_by)).toBe('codex/sz')
    expect((await post(`/p/demo/tasks/${TASK_ID}/claim`, {}, { now: later })).status).toBe(302)
    expect(str((await task()).data.claimed_by)).toBe('salman/sz')
  })

  it('says in the memory file that an expired claim was taken over, as SPEC.md section 6 asks', async () => {
    await post(`/p/demo/tasks/${TASK_ID}/claim`, {}, { now: later })
    expect(read(`memory/${TASK_ID}.md`)).toMatch(/^- \d{4}-\d{2}-\d{2} salman\/sz started\. Took over from codex\/sz, whose claim of 2026-10-01 had expired\.$/m)
  })

  it('refreshes your own claim', async () => {
    setClaim('salman/sz')
    expect((await post(`/p/demo/tasks/${TASK_ID}/claim`, {})).status).toBe(302)
    expect(str((await task()).data.claimed_at)).toBe(NOW.toISOString().replace(/\.\d{3}Z$/, 'Z'))
  })

  it('releases a claim, keeping the fields, and asks before releasing a live claim held by someone else', async () => {
    const refused = await post(`/p/demo/tasks/${TASK_ID}/release`, {})
    expect(refused.status).toBe(409)
    expect(str((await task()).data.claimed_by)).toBe('codex/sz')
    expect((await post(`/p/demo/tasks/${TASK_ID}/release`, { confirm: '1' })).status).toBe(302)
    expect(read(TASK_FILE)).toMatch(/^claimed_by:\s*$/m)
    expect(read(TASK_FILE)).toMatch(/^claimed_at:\s*$/m)
    expect(str((await task()).data.status)).toBe('in progress')
    expect(indexLines('tasks')).toEqual([`- ${TASK_ID} | Flaky e2e login test | in progress | ${TODAY} | ${TASK_FILE}`])

    setClaim('salman/sz')
    await post(`/p/demo/tasks/${TASK_ID}/claim`, {})
    expect((await post(`/p/demo/tasks/${TASK_ID}/release`, {})).status).toBe(302)
    expect(str((await task()).data.claimed_by)).toBe('')
  })
})

describe('mistakes', () => {
  const body = '## What happened\nThe cache was stale.\n\n## Rule for next time\nClear the cache before each run. It is cheap.\n'

  it('starts the form from the template and says where the index line comes from', async () => {
    const { status, html } = await get(`/p/demo/mistakes/new?task=${TASK_ID}`)
    expect(status).toBe(200)
    for (const heading of MISTAKE_BODY.split('\n').filter(Boolean)) expect(html).toContain(heading)
    expect(html).toContain('first sentence under “Rule for next time” becomes the index line')
    expect(html).toContain(`<option value="${TASK_ID}" selected`)
  })

  it('creates a mistake with its rule in the index, linked from its task by path', async () => {
    const res = await post('/p/demo/mistakes', { task: TASK_ID, summary: 'Stale cache', tags: 'e2e, cache', body })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/p/demo/mistakes/M-20261002-sz-1')
    const rel = 'mistakes/M-20261002-sz-1-stale-cache.md'
    const reg = await loadRegister(disk(root))
    const m = reg.mistakes.find((x) => x.id === 'M-20261002-sz-1')!
    expect(m.path).toBe(rel)
    expect(str(m.data.task)).toBe(TASK_ID)
    expect(str(m.data.status)).toBe('active')
    expect(str(m.data.date)).toBe(TODAY)
    expect(list(m.data.tags)).toEqual(['e2e', 'cache'])
    expect(m.body).toBe(body)
    expect(list((await task()).data.mistakes)).toEqual([MISTAKE_FILE, rel])
    expect(indexLines('mistakes')[1]).toBe(`- M-20261002-sz-1 | Clear the cache before each run. | active [e2e, cache] | ${TODAY} | ${rel}`)
    expect((await get('/p/demo/health')).html).toContain('No warnings')
  })

  it('needs a rule, a summary and initials, and keeps what was typed', async () => {
    const noRule = await post('/p/demo/mistakes', { task: TASK_ID, summary: 'Stale cache', tags: 'e2e', body: '## What happened\nTyped story.\n\n## Rule for next time\n' })
    expect(noRule.status).toBe(400)
    const html = await noRule.text()
    expect(html).toContain('Write the rule')
    expect(html).toContain('Typed story.')
    expect(html).toContain('value="Stale cache"')
    expect((await post('/p/demo/mistakes', { task: TASK_ID, summary: '', tags: '', body })).status).toBe(400)
    setIdentity('', '')
    const noInitials = await post('/p/demo/mistakes', { task: TASK_ID, summary: 'Stale cache', tags: '', body })
    expect(noInitials.status).toBe(400)
    expect(await noInitials.text()).toContain('Set your name')
    expect((await loadRegister(disk(root))).mistakes).toHaveLength(1)
    expect((await post('/p/demo/mistakes', { task: 'T-nope', summary: 's', tags: '', body })).status).toBe(400)
  })

  it('edits status, tags and promoted_to, and updates the index line', async () => {
    const form = (await get(`/p/demo/mistakes/${MISTAKE_ID}/edit`)).html
    expect(form).toContain('<option value="active" selected')
    expect(form).toContain('The token expired mid-test.')
    const m0 = (await loadRegister(disk(root))).mistakes[0]
    const res = await post(`/p/demo/mistakes/${MISTAKE_ID}/edit`, {
      status: 'promoted', tags: 'auth, e2e', superseded_by: '', promoted_to: 'AGENTS.md', body: m0.body, hash: hashIn(form),
    })
    expect(res.status).toBe(302)
    const m = (await loadRegister(disk(root))).mistakes[0]
    expect(str(m.data.status)).toBe('promoted')
    expect(str(m.data.promoted_to)).toBe('AGENTS.md')
    expect(str(m.data.date)).toBe('2026-09-28')
    expect(indexLines('mistakes')).toEqual([
      `- ${MISTAKE_ID} | Refresh the token before each login step. | promoted [auth, e2e] | 2026-09-28 | ${MISTAKE_FILE}`,
    ])
  })

  it('keeps a mistake status the app does not know when something else is edited', async () => {
    swap(MISTAKE_FILE, 'status: active', 'status: open')
    const form = (await get(`/p/demo/mistakes/${MISTAKE_ID}/edit`)).html
    expect(form).toContain('<option value="open" selected')
    const m0 = (await loadRegister(disk(root))).mistakes[0]
    const res = await post(`/p/demo/mistakes/${MISTAKE_ID}/edit`, { status: 'open', tags: 'auth, new', superseded_by: '', promoted_to: '', body: m0.body, hash: hashIn(form) })
    expect(res.status).toBe(302)
    expect(str((await loadRegister(disk(root))).mistakes[0].data.status)).toBe('open')
    expect(list((await loadRegister(disk(root))).mistakes[0].data.tags)).toEqual(['auth', 'new'])
  })

  it('supersedes a mistake with one that exists, and refuses one that does not', async () => {
    await post('/p/demo/mistakes', { task: TASK_ID, summary: 'Newer', tags: 'auth', body })
    const hash = hashIn((await get(`/p/demo/mistakes/${MISTAKE_ID}/edit`)).html)
    const fields = { status: 'superseded', tags: 'auth', promoted_to: '', body: 'typed body\n', hash }
    const bad = await post(`/p/demo/mistakes/${MISTAKE_ID}/edit`, { ...fields, superseded_by: 'M-nope' })
    expect(bad.status).toBe(400)
    const html = await bad.text()
    expect(html).toContain('M-nope')
    expect(html).toContain('typed body')
    expect(hashIn(html)).toBe(hash)
    const ok = await post(`/p/demo/mistakes/${MISTAKE_ID}/edit`, { ...fields, superseded_by: 'M-20261002-sz-1' })
    expect(ok.status).toBe(302)
    expect(str((await loadRegister(disk(root))).mistakes.find((m) => m.id === MISTAKE_ID)!.data.superseded_by)).toBe('M-20261002-sz-1')
    expect(indexLines('mistakes')[0]).toContain('| superseded [auth] |')
  })

  it('rejects a save when the mistake changed on disk', async () => {
    const hash = hashIn((await get(`/p/demo/mistakes/${MISTAKE_ID}/edit`)).html)
    fs.appendFileSync(path.join(root, MISTAKE_FILE), '\nAn agent wrote this.\n')
    const res = await post(`/p/demo/mistakes/${MISTAKE_ID}/edit`, { status: 'promoted', tags: '', superseded_by: '', promoted_to: '', body: 'my unsaved text', hash })
    expect(res.status).toBe(409)
    const html = await res.text()
    expect(html).toContain('changed on disk')
    expect(html).toContain('my unsaved text')
    expect(html).toContain('An agent wrote this.')
    expect(str((await loadRegister(disk(root))).mistakes[0].data.status)).toBe('active')
  })
})

describe('memory', () => {
  const MEMORY_FILE = `memory/${TASK_ID}.md`

  it('edits existing memory, with its phase', async () => {
    const form = (await get(`/p/demo/memory/${TASK_ID}/edit`)).html
    expect(form).toContain('value="claude-code"')
    expect(form).toContain('<option value="build" selected')
    const res = await post(`/p/demo/memory/${TASK_ID}/edit`, { agent: 'salman/sz', commit: '3f2a9c1', phase: 'review', body: '## Done\nMore.\n', hash: hashIn(form) })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`/p/demo/memory/${TASK_ID}`)
    const m = (await loadRegister(disk(root))).memory[0]
    expect(m.body).toBe('## Done\nMore.\n')
    expect(str(m.data.agent)).toBe('salman/sz')
    expect(str(m.data.commit)).toBe('3f2a9c1')
    expect(m.phase).toBe('review')
    expect(str(m.data.updated)).toBe(TODAY)
    expect(indexLines('memory')).toEqual([`- ${TASK_ID} | Flaky e2e login test | salman/sz | ${TODAY} | ${MEMORY_FILE}`])
  })

  it('empties the phase, and keeps a phase that is not one of the five in the list', async () => {
    fs.writeFileSync(path.join(root, MEMORY_FILE), read(MEMORY_FILE).replace('phase: build', 'phase: spike'))
    const form = (await get(`/p/demo/memory/${TASK_ID}/edit`)).html
    expect(form).toContain('<option value="spike" selected')
    await post(`/p/demo/memory/${TASK_ID}/edit`, { agent: 'a', commit: '', phase: '', body: 'b\n', hash: hashIn(form) })
    expect((await loadRegister(disk(root))).memory[0].phase).toBeUndefined()
  })

  it('creates memory for a task that has none, starting from the template', async () => {
    const created = await post('/p/demo/tasks', { title: 'Fresh', tags: '', goal: '' })
    const id = created.headers.get('location')!.split('/').pop()!
    const form = (await get(`/p/demo/memory/${id}/edit`)).html
    for (const heading of MEMORY_BODY.split('\n').filter(Boolean)) expect(form).toContain(heading)
    expect(form).toContain('value="salman/sz"')
    expect(hashIn(form)).toBe('')
    const res = await post(`/p/demo/memory/${id}/edit`, { agent: 'salman/sz', commit: '', phase: 'research', body: '## Done\nx\n', hash: '' })
    expect(res.status).toBe(302)
    expect(read(`memory/${id}.md`)).toBe(`---\ntask: ${id}\nagent: salman/sz\nupdated: ${TODAY}\ncommit:\nphase: research\n---\n## Done\nx\n`)
    expect(indexLines('memory')[1]).toBe(`- ${id} | Fresh | salman/sz | ${TODAY} | memory/${id}.md`)
  })

  it('rejects a save when the memory changed on disk, or was written by someone since the form was opened', async () => {
    const hash = hashIn((await get(`/p/demo/memory/${TASK_ID}/edit`)).html)
    fs.appendFileSync(path.join(root, MEMORY_FILE), '\nAn agent wrote this.\n')
    for (const sent of [hash, '']) {
      const res = await post(`/p/demo/memory/${TASK_ID}/edit`, { agent: 'me', commit: '', phase: '', body: 'my unsaved text', hash: sent })
      expect(res.status).toBe(409)
      const html = await res.text()
      expect(html).toContain('changed on disk')
      expect(html).toContain('my unsaved text')
      expect(html).toContain('An agent wrote this.')
    }
    expect(str((await loadRegister(disk(root))).memory[0].data.agent)).toBe('claude-code')
  })

  it('404s for a task that is not there', async () => {
    expect((await get('/p/demo/memory/T-nope/edit')).status).toBe(404)
    expect((await post('/p/demo/memory/T-nope/edit', { agent: 'a', commit: '', phase: '', body: 'b', hash: '' })).status).toBe(404)
  })
})

describe('safety of the edit routes', () => {
  const posts: [string, Record<string, string>][] = [
    ['/p/demo/tasks', { title: 'x', tags: '', goal: '' }],
    [`/p/demo/tasks/${TASK_ID}/edit`, { title: 'x', status: 'done', tags: '', body: 'x', confirm: '1' }],
    [`/p/demo/tasks/${TASK_ID}/children`, { title: 'x' }],
    [`/p/demo/tasks/${TASK_ID}/claim`, {}],
    [`/p/demo/tasks/${TASK_ID}/release`, { confirm: '1' }],
    ['/p/demo/mistakes', { task: TASK_ID, summary: 'x', tags: '', body: '## Rule for next time\nx.\n' }],
    [`/p/demo/mistakes/${MISTAKE_ID}/edit`, { status: 'promoted', tags: '', superseded_by: '', promoted_to: '', body: 'x' }],
    [`/p/demo/memory/${TASK_ID}/edit`, { agent: 'x', commit: '', phase: '', body: 'x' }],
  ]
  const snapshot = () => {
    const out: Record<string, string> = {}
    for (const dir of ['tasks', 'memory', 'mistakes']) {
      for (const name of fs.readdirSync(path.join(root, dir)).sort()) out[`${dir}/${name}`] = read(`${dir}/${name}`)
    }
    return out
  }

  it('rejects every post from another origin, and every post with no origin, without writing', async () => {
    const before = snapshot()
    for (const [url, fields] of posts) {
      expect((await post(url, fields, { origin: 'http://evil.example' })).status, url).toBe(403)
      const bare = await app().request(url, { method: 'POST', body: new URLSearchParams(fields) })
      expect(bare.status, url).toBe(403)
    }
    expect(snapshot()).toEqual(before)
  })

  it('has no route that deletes', async () => {
    for (const url of [`/p/demo/tasks/${TASK_ID}`, `/p/demo/mistakes/${MISTAKE_ID}`, `/p/demo/memory/${TASK_ID}`]) {
      const res = await app().request(url, { method: 'DELETE', headers: { origin: 'http://localhost' } })
      expect(res.status, url).toBe(404)
      expect((await post(`${url}/delete`, {})).status, url).toBe(404)
    }
    expect((await loadRegister(disk(root))).tasks).toHaveLength(1)
  })

  it('escapes register text in the forms and sends no script but the app\'s own', async () => {
    fs.writeFileSync(path.join(root, TASK_FILE), read(TASK_FILE)
      .replace('title: Flaky e2e login test', 'title: "\\"><img src=x onerror=alert(1)>"')
      .replace('## Goal', '</textarea><script>alert(2)</script>\n## Goal'))
    for (const p of [`/tasks/${TASK_ID}/edit`, `/mistakes/new?task=${TASK_ID}`, `/memory/${TASK_ID}/edit`, `/mistakes/${MISTAKE_ID}/edit`, '/tasks/new']) {
      const { status, html } = await get(`/p/demo${p}`)
      expect(status, p).toBe(200)
      expect(html, p).not.toMatch(/<script>|<img src=x|<\/textarea><script/)
      expect(html.match(/<script\b[^>]*>/g), p).toEqual([SCRIPT_TAG])
    }
  })
})

describe('links from the read pages', () => {
  it('offers the forms where they belong', async () => {
    expect((await get('/p/demo/tasks')).html).toContain('href="/p/demo/tasks/new"')
    expect((await get('/p/demo/mistakes')).html).toContain('href="/p/demo/mistakes/new"')
    const taskPage = (await get(`/p/demo/tasks/${TASK_ID}`)).html
    expect(taskPage).toContain(`href="/p/demo/tasks/${TASK_ID}/edit"`)
    expect(taskPage).toContain(`action="/p/demo/tasks/${TASK_ID}/children"`)
    expect(taskPage).toContain(`action="/p/demo/tasks/${TASK_ID}/release"`)
    expect(taskPage).toContain(`href="/p/demo/mistakes/new?task=${TASK_ID}"`)
    expect(taskPage).toContain(`href="/p/demo/memory/${TASK_ID}/edit"`)
    expect((await get(`/p/demo/memory/${TASK_ID}`)).html).toContain(`href="/p/demo/memory/${TASK_ID}/edit"`)
    expect((await get(`/p/demo/mistakes/${MISTAKE_ID}`)).html).toContain(`href="/p/demo/mistakes/${MISTAKE_ID}/edit"`)
  })

  it('offers Claim only when the task can be claimed', async () => {
    const claimAction = `action="/p/demo/tasks/${TASK_ID}/claim"`
    // A live claim held by someone else: no claim, and releasing needs a tick.
    let html = (await get(`/p/demo/tasks/${TASK_ID}`)).html
    expect(html).not.toContain(claimAction)
    expect(html).toContain('name="confirm"')
    // The same claim, expired.
    html = await (await app(later).request(`/p/demo/tasks/${TASK_ID}`)).text()
    expect(html).toContain(claimAction)
    // Unclaimed.
    await post(`/p/demo/tasks/${TASK_ID}/release`, { confirm: '1' })
    html = (await get(`/p/demo/tasks/${TASK_ID}`)).html
    expect(html).toContain(claimAction)
    expect(html).not.toContain(`action="/p/demo/tasks/${TASK_ID}/release"`)
  })
})
