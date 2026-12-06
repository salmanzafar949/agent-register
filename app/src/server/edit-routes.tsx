import type { Context, Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { PropsWithChildren } from 'hono/jsx'
import { claimState } from '../core/health'
import { list, str } from '../core/parse'
import { PathEscapeError } from '../core/paths'
import { type Entry, PRIORITIES, RULE_HEADING, memoryOf, parentOf, ruleOf, sprintOf, statusOf } from '../core/register'
import {
  BlockedByParentError, MEMORY_BODY, MISTAKE_BODY, MISTAKE_STATUSES, NotFoundError, StaleError, TASK_STATUSES, addChild, claimTask,
  createMistake, createTask, hashOf, releaseTask, saveMemory, updateMistake, updateTask,
} from '../core/write'
import { CardRefusal } from '../core/cards'
import { type Deps, type Opened, formOf, localDate, open, overriding, page, tagList, textOf, workspaceOf } from './context'
import { Layout, type Section } from './layout'

/** The phases of the optional work loop (SPEC.md section 8). A memory file may have none. */
export const PHASES = ['research', 'approach', 'build', 'review', 'done']

const enc = encodeURIComponent
const baseOf = (o: Opened) => `/p/${enc(o.project.id)}`

const NEED_INITIALS = 'Set your name first, under You on the Projects page.'
const STALE = 'This file changed on disk after you opened it, so nothing was saved.'

/** The person a live claim on the task belongs to, when that is not the person at the viewer. */
export function liveClaimByOther(o: Opened, t: Entry): string | undefined {
  const who = str(t.data.claimed_by)
  if (!who || who === o.viewer.identity) return undefined
  return claimState(t, memoryOf(o.reg, t), o.now) === 'live' ? who : undefined
}

/** The entry with this ID, ready to be changed. Throws a 404 when there is none and a 400 when its file is malformed. */
export function find(entries: Entry[], id: string, what: string): Entry {
  const e = entries.find((x) => x.id === id)
  if (!e) throw new HTTPException(404, { message: `${what} ${id} not found` })
  if (e.error) throw new HTTPException(400, { message: `${e.path} is malformed and cannot be edited here: ${e.error}` })
  return e
}

// What a failed save says to the user. Errors that have their own page are passed on.
export function messageOf(e: unknown): string {
  if (e instanceof HTTPException || e instanceof NotFoundError || e instanceof PathEscapeError || !(e instanceof Error)) throw e
  return e.message
}

interface FormState {
  error?: string
  /** What the user typed in the body, when a stale save put the file's own text in the editor. */
  unsaved?: string
  /** Why saving needs the box ticked. */
  needsConfirm?: string
  confirmed?: boolean
}

function Frame({ o, title, section, children }: PropsWithChildren<{ o: Opened; title: string; section: Section }>) {
  return (
    <Layout title={`${title} · ${o.project.name}`} o={o} section={section}>
      {children}
    </Layout>
  )
}

function Notices({ s }: { s: FormState }) {
  return (
    <>
      {s.error && <p class="note bad" role="alert">{s.error}</p>}
      {s.needsConfirm && (
        <div class="note stack">
          <span>{s.needsConfirm}</span>
          <label class="check"><input type="checkbox" name="confirm" id="confirm" value="1" checked={s.confirmed} /> Save anyway</label>
        </div>
      )}
      {s.unsaved !== undefined && (
        <label>Your unsaved text. The editor below now shows the file as it is on disk; copy what you need into it.
          <textarea id="unsaved" class="short" readonly>{`\n${s.unsaved}`}</textarea>
        </label>
      )}
    </>
  )
}

// A browser drops one line break at the start of a textarea, so one is always sent.
function BodyField({ value, label = 'Body (markdown)' }: { value: string; label?: string }) {
  return <label>{label}<textarea name="body" id="body">{`\n${value}`}</textarea></label>
}

// A status the file has and the list does not is kept as an option, so that a save
// does not quietly change it to the first one.
function StatusSelect({ value, options }: { value: string; options: string[] }) {
  const all = value && !options.includes(value) ? [...options, value] : options
  return (
    <label>Status
      <select name="status" id="status">
        {all.map((s) => <option value={s} selected={s === value}>{s}</option>)}
      </select>
    </label>
  )
}

function NeedInitials() {
  return <p class="note">Set your name first, under You on the <a href="/">Projects page</a>. It is used in the ID.</p>
}

interface TaskValues { title: string; status: string; tags: string; body: string; sprint: string; priority: string }
const taskValues = (t: Entry): TaskValues => ({
  title: str(t.data.title), status: str(t.data.status), tags: list(t.data.tags).join(', '), body: t.body,
  sprint: sprintOf(t), priority: str(t.data.priority),
})

// Sprint and priority, for the task forms. A closed sprint is offered only to a task
// that is already in it; a value the file has and the lists do not is kept as it is.
function PlanFields({ o, v, subtask }: { o: Opened; v: { sprint: string; priority: string }; subtask?: boolean }) {
  const sprints = o.reg.sprints.filter((s) => !s.error && (statusOf(s) !== 'closed' || s.id === v.sprint))
  const priorities: string[] = v.priority && !(PRIORITIES as readonly string[]).includes(v.priority) ? [...PRIORITIES, v.priority] : [...PRIORITIES]
  return (
    <>
      <label>Sprint
        <select name="sprint" id="sprint">
          <option value="" selected={!v.sprint}>{subtask ? 'same as its parent' : 'backlog (no sprint)'}</option>
          {sprints.map((s) => <option value={s.id} selected={s.id === v.sprint}>{s.title} ({statusOf(s)})</option>)}
          {v.sprint && !sprints.some((s) => s.id === v.sprint) && <option value={v.sprint} selected>{v.sprint}</option>}
        </select>
      </label>
      <label>Priority
        <select name="priority" id="priority">
          <option value="" selected={!v.priority}>not set (normal)</option>
          {priorities.map((p) => <option value={p} selected={p === v.priority}>{p}</option>)}
        </select>
      </label>
    </>
  )
}

function TaskForm({ o, t, v, hash, s }: { o: Opened; t: Entry; v: TaskValues; hash: string; s: FormState }) {
  const href = `${baseOf(o)}/tasks/${enc(t.id)}`
  return (
    <Frame o={o} title={`Edit ${t.id}`} section="tasks">
      <p class="crumb"><a href={`${baseOf(o)}/tasks`}>Tasks</a> / <a class="mono" href={href}>{t.id}</a> / Edit</p>
      <h1>Edit task</h1>
      <form method="post" action={`${href}/edit`} class="stack">
        <Notices s={s} />
        <input type="hidden" name="hash" value={hash} />
        <div class="row end">
          <label class="grow">Title<input type="text" name="title" id="title" value={v.title} required /></label>
          <StatusSelect value={v.status} options={TASK_STATUSES} />
          <label>Tags, comma-separated<input type="text" name="tags" id="tags" value={v.tags} /></label>
          <PlanFields o={o} v={v} subtask={Boolean(parentOf(t))} />
        </div>
        <BodyField value={v.body} />
        <p class="muted small">Saving sets the updated date to today and rewrites this task's line in tasks/index. Claims are changed on the task page.</p>
        <div class="row"><button type="submit">Save task</button><a class="btn ghost" href={href}>Cancel</a></div>
      </form>
    </Frame>
  )
}

interface NewTaskValues { title: string; tags: string; goal: string; sprint: string; priority: string }

function NewTaskForm({ o, v, error }: { o: Opened; v: NewTaskValues; error?: string }) {
  return (
    <Frame o={o} title="New task" section="tasks">
      <p class="crumb"><a href={`${baseOf(o)}/tasks`}>Tasks</a> / New</p>
      <h1>New task</h1>
      {!o.viewer.identity && <NeedInitials />}
      <form method="post" action={`${baseOf(o)}/tasks`} class="stack">
        {error && <p class="note bad" role="alert">{error}</p>}
        <div class="row end">
          <label class="grow">Title<input type="text" name="title" id="title" value={v.title} required /></label>
          <label>Tags, comma-separated<input type="text" name="tags" id="tags" value={v.tags} /></label>
          <PlanFields o={o} v={v} />
        </div>
        <label>Goal: what done looks like<textarea name="goal" id="goal" class="short">{`\n${v.goal}`}</textarea></label>
        <p class="muted small">The task gets an ID from today's date, your initials and the next free number. It starts open and unclaimed.</p>
        <div class="row"><button type="submit">Create task</button><a class="btn ghost" href={`${baseOf(o)}/tasks`}>Cancel</a></div>
      </form>
    </Frame>
  )
}

interface NewMistakeValues { task: string; summary: string; tags: string; body: string }

function NewMistakeForm({ o, v, error }: { o: Opened; v: NewMistakeValues; error?: string }) {
  const tasks = o.reg.tasks.filter((t) => !t.error)
  return (
    <Frame o={o} title="Record a mistake" section="mistakes">
      <p class="crumb"><a href={`${baseOf(o)}/mistakes`}>Mistakes</a> / New</p>
      <h1>Record a mistake</h1>
      {!o.viewer.identity && <NeedInitials />}
      {tasks.length === 0 && <p class="note">A mistake belongs to a task, and this register has none yet. <a href={`${baseOf(o)}/tasks/new`}>Create a task</a> first.</p>}
      <form method="post" action={`${baseOf(o)}/mistakes`} class="stack">
        {error && <p class="note bad" role="alert">{error}</p>}
        <div class="row end">
          <label>Task
            <select name="task" id="task" required>
              {tasks.map((t) => <option value={t.id} selected={t.id === v.task}>{t.id} · {t.title}</option>)}
            </select>
          </label>
          <label class="grow">Short summary (names the file)<input type="text" name="summary" id="summary" value={v.summary} required /></label>
          <label>Tags, comma-separated<input type="text" name="tags" id="tags" value={v.tags} /></label>
        </div>
        <BodyField value={v.body} />
        <p class="muted small">
          The first sentence under “{RULE_HEADING}” becomes the index line, and agents act on it without opening the file.
          Write it as an instruction that makes sense on its own.
        </p>
        <div class="row"><button type="submit">Save mistake</button><a class="btn ghost" href={`${baseOf(o)}/mistakes`}>Cancel</a></div>
      </form>
    </Frame>
  )
}

interface MistakeValues { status: string; tags: string; supersededBy: string; promotedTo: string; body: string }
const mistakeValues = (m: Entry): MistakeValues => ({
  status: str(m.data.status) || 'active', tags: list(m.data.tags).join(', '),
  supersededBy: str(m.data.superseded_by), promotedTo: str(m.data.promoted_to), body: m.body,
})

function MistakeForm({ o, m, v, hash, s }: { o: Opened; m: Entry; v: MistakeValues; hash: string; s: FormState }) {
  const href = `${baseOf(o)}/mistakes/${enc(m.id)}`
  return (
    <Frame o={o} title={`Edit ${m.id}`} section="mistakes">
      <p class="crumb"><a href={`${baseOf(o)}/mistakes`}>Mistakes</a> / <a class="mono" href={href}>{m.id}</a> / Edit</p>
      <h1>Edit mistake</h1>
      <form method="post" action={`${href}/edit`} class="stack">
        <Notices s={s} />
        <input type="hidden" name="hash" value={hash} />
        <div class="row end">
          <StatusSelect value={v.status} options={MISTAKE_STATUSES} />
          <label>Tags, comma-separated<input type="text" name="tags" id="tags" value={v.tags} /></label>
          <label>Superseded by (mistake ID)<input type="text" name="superseded_by" id="superseded_by" value={v.supersededBy} /></label>
          <label>Promoted to (where the rule lives now)<input type="text" name="promoted_to" id="promoted_to" value={v.promotedTo} /></label>
        </div>
        <BodyField value={v.body} />
        <p class="muted small">The first sentence under “{RULE_HEADING}” becomes the index line. Agents follow active mistakes and skip superseded and promoted ones.</p>
        <div class="row"><button type="submit">Save mistake</button><a class="btn ghost" href={href}>Cancel</a></div>
      </form>
    </Frame>
  )
}

interface MemoryValues { agent: string; commit: string; phase: string; body: string }

function MemoryForm({ o, task, existing, v, hash, s }: { o: Opened; task: Entry; existing?: Entry; v: MemoryValues; hash: string; s: FormState }) {
  const taskHref = `${baseOf(o)}/tasks/${enc(task.id)}`
  const phases = v.phase && !PHASES.includes(v.phase) ? [...PHASES, v.phase] : PHASES
  return (
    <Frame o={o} title={`Memory ${task.id}`} section="memory">
      <p class="crumb"><a href={`${baseOf(o)}/memory`}>Memory</a> / <a class="mono" href={taskHref}>{task.id}</a> / {existing ? 'Edit' : 'Write'}</p>
      <h1>{existing ? 'Edit' : 'Write'} memory</h1>
      <p class="muted small">For task <a class="mono" href={taskHref}>{task.id}</a>: {task.title}</p>
      <form method="post" action={`${baseOf(o)}/memory/${enc(task.id)}/edit`} class="stack">
        <Notices s={s} />
        <input type="hidden" name="hash" value={hash} />
        <div class="row end">
          <label>Written by<input type="text" name="agent" id="agent" value={v.agent} /></label>
          <label>Commit (HEAD when written)<input type="text" name="commit" id="commit" value={v.commit} /></label>
          <label>Phase (optional)
            <select name="phase" id="phase">
              <option value="" selected={!v.phase}>none</option>
              {phases.map((p) => <option value={p} selected={p === v.phase}>{p}</option>)}
            </select>
          </label>
        </div>
        <BodyField value={v.body} />
        <div class="row"><button type="submit">Save memory</button><a class="btn ghost" href={existing ? `${baseOf(o)}/memory/${enc(task.id)}` : taskHref}>Cancel</a></div>
      </form>
    </Frame>
  )
}

export function editRoutes(app: Hono, deps: Deps): void {
  const today = () => localDate(deps.now())
  // Who a change is recorded under in the task's history: the person at the viewer.
  const actorOf = (o: Opened) => o.viewer.identity || 'unknown'

  const confirmNote = (who: string) => `This task is claimed by ${who} and the claim is live. Saving may overwrite work in progress.`

  app.get('/p/:p/tasks/new', async (c) => page(c, <NewTaskForm o={await open(c, deps)} v={{ title: '', tags: '', goal: '', sprint: c.req.query('sprint') ?? '', priority: '' }} />))

  app.post('/p/:p/tasks', async (c) => {
    const o = await open(c, deps)
    const f = await formOf(c)
    const v = { title: f('title'), tags: f('tags'), goal: f('goal'), sprint: f('sprint').trim(), priority: f('priority').trim() }
    const refuse = (error: string) => page(c, <NewTaskForm o={o} v={v} error={error} />, 400)
    if (!o.viewer.identity) return refuse(NEED_INITIALS)
    if (!v.title.trim()) return refuse('A task needs a title.')
    if (v.sprint && !o.reg.sprints.some((x) => x.id === v.sprint)) return refuse(`Sprint ${v.sprint} not found. Choose one from the list.`)
    let id: string
    try {
      id = await createTask(o.files, {
        title: v.title, tags: tagList(v.tags), goal: v.goal, initials: o.viewer.code, today: today(), actor: actorOf(o),
        sprint: v.sprint, priority: v.priority,
      })
    } catch (e) {
      return refuse(messageOf(e))
    }
    return c.redirect(`${baseOf(o)}/tasks/${enc(id)}`)
  })

  // The form again after a stale save: the file as it is now, with what was typed beside it.
  const staleTask = (c: Context, o: Opened, t: Entry, unsaved: string) => {
    const other = liveClaimByOther(o, t)
    const s = { error: STALE, unsaved, needsConfirm: other && confirmNote(other) }
    return page(c, <TaskForm o={o} t={t} v={taskValues(t)} hash={hashOf(t.raw)} s={s} />, 409)
  }

  app.get('/p/:p/tasks/:id/edit', async (c) => {
    const o = await open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const other = liveClaimByOther(o, t)
    return page(c, <TaskForm o={o} t={t} v={taskValues(t)} hash={hashOf(t.raw)} s={{ needsConfirm: other && confirmNote(other) }} />)
  })

  app.post('/p/:p/tasks/:id/edit', async (c) => {
    const o = await open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const f = await formOf(c)
    // A form that sends no sprint or priority field leaves the file's own alone.
    const v = {
      title: f('title'), status: f('status'), tags: f('tags'), body: f('body'),
      sprint: f.has('sprint') ? f('sprint').trim() : sprintOf(t), priority: f.has('priority') ? f('priority').trim() : str(t.data.priority),
    }
    const hash = f('hash')
    if (hash !== hashOf(t.raw)) return staleTask(c, o, t, v.body)
    const other = liveClaimByOther(o, t)
    const confirmed = f('confirm') === '1'
    // The form keeps the hash it was opened with, so a change made meanwhile is still caught.
    const again = (s: FormState, status: number) =>
      page(c, <TaskForm o={o} t={t} v={v} hash={hash} s={{ needsConfirm: other && confirmNote(other), confirmed, ...s }} />, status)
    if (other && !confirmed) return again({ needsConfirm: `${confirmNote(other)} Tick the box to save anyway.` }, 409)
    if (!v.title.trim()) return again({ error: 'A task needs a title.' }, 400)
    if (v.sprint && !o.reg.sprints.some((x) => x.id === v.sprint)) return again({ error: `Sprint ${v.sprint} not found. Choose one from the list.` }, 400)
    try {
      await updateTask(confirmed ? overriding(o.files, other) : o.files, t.id, {
        title: v.title, status: v.status, tags: tagList(v.tags), body: textOf(v.body), expectedHash: hash, today: today(), actor: actorOf(o),
        sprint: v.sprint, priority: v.priority,
      })
    } catch (e) {
      if (e instanceof StaleError) {
        const now = await open(c, deps)
        return staleTask(c, now, find(now.reg.tasks, t.id, 'Task'), v.body)
      }
      return again({ error: messageOf(e) }, 400)
    }
    return c.redirect(`${baseOf(o)}/tasks/${enc(t.id)}`)
  })

  app.post('/p/:p/tasks/:id/children', async (c) => {
    const o = await open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const f = await formOf(c)
    if (!f('title').trim()) throw new HTTPException(400, { message: 'A child task needs a title' })
    if (parentOf(t)) throw new HTTPException(400, { message: `${t.id} is a subtask and cannot have subtasks. Add the work to ${parentOf(t)}.` })
    await addChild(o.files, t.id, f('title'), today(), actorOf(o))
    return c.redirect(`${baseOf(o)}/tasks/${enc(t.id)}`)
  })

  app.post('/p/:p/tasks/:id/claim', async (c) => {
    const o = await open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const who = o.viewer.identity
    if (!who) throw new HTTPException(400, { message: `${NEED_INITIALS} A claim is written as <name>/<initials>.` })
    const other = liveClaimByOther(o, t)
    if (other) throw new HTTPException(409, { message: `${t.id} is claimed by ${other} and the claim is still live` })
    try {
      // On the server the lock is taken by the server's own operation, the same one the API calls.
      const ops = workspaceOf(c).cardOps
      if (ops) await ops.take(o.viewer, o.project.id, t.id)
      else await claimTask(o.files, t.id, who, o.now, today())
    } catch (e) {
      if (e instanceof BlockedByParentError || e instanceof CardRefusal) throw new HTTPException(409, { message: e.message })
      throw e
    }
    return c.redirect(`${baseOf(o)}/tasks/${enc(t.id)}`)
  })

  app.post('/p/:p/tasks/:id/release', async (c) => {
    const o = await open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const f = await formOf(c)
    const other = liveClaimByOther(o, t)
    if (other && f('confirm') !== '1') {
      throw new HTTPException(409, { message: `${t.id} is claimed by ${other} and the claim is still live. Tick the box on the task page to release it.` })
    }
    const ops = workspaceOf(c).cardOps
    if (ops) {
      try {
        await ops.release(o.viewer, o.project.id, t.id, other)
      } catch (e) {
        if (e instanceof CardRefusal) throw new HTTPException(e.status as 409, { message: e.message })
        throw e
      }
    } else {
      await releaseTask(o.files, t.id, today(), actorOf(o))
    }
    return c.redirect(`${baseOf(o)}/tasks/${enc(t.id)}`)
  })

  // Watching a card without holding it (server mode): the viewer gets its changes, and the card page lists them.
  for (const action of ['watch', 'unwatch'] as const) {
    app.post(`/p/:p/tasks/:id/${action}`, async (c) => {
      const o = await open(c, deps)
      const t = find(o.reg.tasks, c.req.param('id'), 'Task')
      const ops = workspaceOf(c).cardOps
      if (!ops) throw new HTTPException(404, { message: 'Watching needs the server' })
      try {
        await ops[action](o.viewer, o.project.id, t.id)
      } catch (e) {
        if (e instanceof CardRefusal) throw new HTTPException(e.status as 404, { message: e.message })
        throw e
      }
      return c.redirect(`${baseOf(o)}/tasks/${enc(t.id)}`)
    })
  }

  app.get('/p/:p/mistakes/new', async (c) => {
    const v = { task: c.req.query('task') ?? '', summary: '', tags: '', body: MISTAKE_BODY }
    return page(c, <NewMistakeForm o={await open(c, deps)} v={v} />)
  })

  app.post('/p/:p/mistakes', async (c) => {
    const o = await open(c, deps)
    const f = await formOf(c)
    const v = { task: f('task'), summary: f('summary'), tags: f('tags'), body: f('body') }
    const refuse = (error: string) => page(c, <NewMistakeForm o={o} v={v} error={error} />, 400)
    if (!o.viewer.identity) return refuse(NEED_INITIALS)
    if (!o.reg.tasks.some((t) => t.id === v.task && !t.error)) return refuse('Choose the task this mistake belongs to.')
    if (!v.summary.trim()) return refuse('A mistake needs a short summary.')
    if (!ruleOf({ body: v.body })) return refuse(`Write the rule under “${RULE_HEADING}”. Its first sentence becomes the index line.`)
    let id: string
    try {
      id = await createMistake(o.files, { taskId: v.task, summary: v.summary, tags: tagList(v.tags), body: textOf(v.body), initials: o.viewer.code, today: today(), actor: actorOf(o) })
    } catch (e) {
      return refuse(messageOf(e))
    }
    return c.redirect(`${baseOf(o)}/mistakes/${enc(id)}`)
  })

  const staleMistake = (c: Context, o: Opened, m: Entry, unsaved: string) =>
    page(c, <MistakeForm o={o} m={m} v={mistakeValues(m)} hash={hashOf(m.raw)} s={{ error: STALE, unsaved }} />, 409)

  app.get('/p/:p/mistakes/:id/edit', async (c) => {
    const o = await open(c, deps)
    const m = find(o.reg.mistakes, c.req.param('id'), 'Mistake')
    return page(c, <MistakeForm o={o} m={m} v={mistakeValues(m)} hash={hashOf(m.raw)} s={{}} />)
  })

  app.post('/p/:p/mistakes/:id/edit', async (c) => {
    const o = await open(c, deps)
    const m = find(o.reg.mistakes, c.req.param('id'), 'Mistake')
    const f = await formOf(c)
    const v = { status: f('status'), tags: f('tags'), supersededBy: f('superseded_by').trim(), promotedTo: f('promoted_to'), body: f('body') }
    const hash = f('hash')
    if (hash !== hashOf(m.raw)) return staleMistake(c, o, m, v.body)
    const again = (error: string) => page(c, <MistakeForm o={o} m={m} v={v} hash={hash} s={{ error }} />, 400)
    if (v.supersededBy === m.id) return again('A mistake cannot be superseded by itself.')
    if (v.supersededBy && !o.reg.mistakes.some((x) => x.id === v.supersededBy)) return again(`There is no mistake with the ID ${v.supersededBy}.`)
    try {
      await updateMistake(o.files, m.id, {
        status: v.status, tags: tagList(v.tags), supersededBy: v.supersededBy, promotedTo: v.promotedTo,
        body: textOf(v.body), expectedHash: hash, today: today(), actor: actorOf(o),
      })
    } catch (e) {
      if (e instanceof StaleError) {
        const now = await open(c, deps)
        return staleMistake(c, now, find(now.reg.mistakes, m.id, 'Mistake'), v.body)
      }
      return again(messageOf(e))
    }
    return c.redirect(`${baseOf(o)}/mistakes/${enc(m.id)}`)
  })

  // A task's memory file, which may not be written yet. The task itself may be malformed: only its ID is needed.
  const memoryOf = (o: Opened, id: string): { task: Entry; existing?: Entry } => {
    const task = o.reg.tasks.find((t) => t.id === id)
    if (!task) throw new HTTPException(404, { message: `Task ${id} not found` })
    const existing = o.reg.memory.find((m) => m.id === id)
    if (existing?.error) throw new HTTPException(400, { message: `${existing.path} is malformed and cannot be edited here: ${existing.error}` })
    return { task, existing }
  }
  const memoryValues = (o: Opened, existing?: Entry): MemoryValues =>
    existing
      ? { agent: str(existing.data.agent), commit: str(existing.data.commit), phase: str(existing.data.phase), body: existing.body }
      : { agent: o.viewer.identity || 'viewer', commit: '', phase: '', body: MEMORY_BODY }
  const hashOfMemory = (existing?: Entry) => (existing ? hashOf(existing.raw) : '')

  const staleMemory = (c: Context, o: Opened, id: string, unsaved: string) => {
    const { task, existing } = memoryOf(o, id)
    const s = { error: existing ? STALE : 'The memory file is no longer on disk, so nothing was saved. Save again to write it.', unsaved }
    return page(c, <MemoryForm o={o} task={task} existing={existing} v={memoryValues(o, existing)} hash={hashOfMemory(existing)} s={s} />, 409)
  }

  app.get('/p/:p/memory/:id/edit', async (c) => {
    const o = await open(c, deps)
    const { task, existing } = memoryOf(o, c.req.param('id'))
    return page(c, <MemoryForm o={o} task={task} existing={existing} v={memoryValues(o, existing)} hash={hashOfMemory(existing)} s={{}} />)
  })

  app.post('/p/:p/memory/:id/edit', async (c) => {
    const o = await open(c, deps)
    const { task, existing } = memoryOf(o, c.req.param('id'))
    const f = await formOf(c)
    const v = { agent: f('agent'), commit: f('commit'), phase: f('phase'), body: f('body') }
    const hash = f('hash')
    // An empty hash means the form was opened when there was no file: if one has been written since, the save is stale too.
    if (hash !== hashOfMemory(existing)) return staleMemory(c, o, task.id, v.body)
    try {
      await saveMemory(o.files, task.id, { agent: v.agent, commit: v.commit, phase: v.phase, body: textOf(v.body), expectedHash: hash, today: today(), actor: actorOf(o) })
    } catch (e) {
      if (e instanceof StaleError) return staleMemory(c, await open(c, deps), task.id, v.body)
      return page(c, <MemoryForm o={o} task={task} existing={existing} v={v} hash={hash} s={{ error: messageOf(e) }} />, 400)
    }
    return c.redirect(`${baseOf(o)}/memory/${enc(task.id)}`)
  })
}
