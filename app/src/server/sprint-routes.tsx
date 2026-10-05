import type { Context, Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { BOARD_STAGES, buildBoard, stageCounts } from '../core/board'
import { str } from '../core/parse'
import { type Entry, SPRINT_STATUSES, effectiveSprint, statusOf } from '../core/register'
import { StaleError, createSprint, hashOf, updateSprint } from '../core/write'
import { BoardColumns } from './board-routes'
import { type Deps, type Opened, formOf, localDate, open, page, textOf } from './context'
import { find, messageOf } from './edit-routes'
import { PlusIcon } from './icons'
import { Chip, plural } from './layout'
import { Body, Notes, Shell, Status, sprintWarnings } from './read-routes'

const enc = encodeURIComponent
const baseOf = (o: Opened) => `/p/${enc(o.project.id)}`
const STALE = 'This file changed on disk after you opened it, so nothing was saved.'

/** How many cards are in each stage, as a row of badges. Dropped cards are mentioned only when there are some. */
function StageCounts({ counts }: { counts: Record<string, number> }) {
  return (
    <span class="sprint-counts">
      {BOARD_STAGES.map((s) => <Chip stage={counts[s] ? s : undefined} name="stage">{s} {counts[s]}</Chip>)}
      {counts.dropped > 0 && <Chip name="stage">dropped {counts.dropped}</Chip>}
    </span>
  )
}

const dates = (s: Entry) => `${str(s.data.start) || 'no start date'} to ${str(s.data.end) || 'no end date'}`

// "day 7 of 14" for a sprint that is running, from its dates; nothing when it is not or the dates are not dates.
function dayOf(s: Entry, now: Date): string {
  if (statusOf(s) !== 'active') return ''
  const start = Date.parse(`${str(s.data.start)}T00:00:00`)
  const end = Date.parse(`${str(s.data.end)}T00:00:00`)
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return ''
  const total = Math.round((end - start) / 86_400_000) + 1
  const day = Math.floor((now.getTime() - start) / 86_400_000) + 1
  return day < 1 ? '' : day > total ? `ended ${day - total} ${day - total === 1 ? 'day' : 'days'} ago` : `day ${day} of ${total}`
}
const cardsIn = (o: Opened, sprintId: string) => o.reg.tasks.filter((t) => !t.error && effectiveSprint(o.reg, t) === sprintId)

function SprintCard({ o, s }: { o: Opened; s: Entry }) {
  const tasks = cardsIn(o, s.id)
  return (
    <article class="sprint-card" data-id={s.id} data-status={statusOf(s)}>
      <div class="row">
        <a class="name" href={`${baseOf(o)}/sprints/${enc(s.id)}`}>{s.title}</a>
        <span class="mono small muted">{s.id}</span>
        {s.error ? <Chip tone="bad">malformed</Chip> : <Status value={s.data.status} />}
        <Chip name="count">{plural(tasks.length, 'card')}</Chip>
      </div>
      {!s.error && <span class="muted small sprint-dates">{dates(s)}{dayOf(s, o.now) && <> &nbsp;<strong>{dayOf(s, o.now)}</strong></>}</span>}
      <StageCounts counts={stageCounts(o.reg, tasks)} />
    </article>
  )
}

interface SprintValues { name: string; start: string; end: string; status: string; body: string }

function Fields({ v }: { v: Pick<SprintValues, 'name' | 'start' | 'end'> }) {
  return (
    <>
      <label class="grow">Name<input type="text" name="name" id="name" value={v.name} required /></label>
      <label>Starts<input type="date" name="start" id="start" value={v.start} required /></label>
      <label>Ends<input type="date" name="end" id="end" value={v.end} required /></label>
    </>
  )
}

function NewSprintForm({ o, v, error }: { o: Opened; v: { name: string; start: string; end: string; goal: string }; error?: string }) {
  const base = baseOf(o)
  return (
    <Shell o={o} title="New sprint" section="sprints">
      <p class="crumb"><a href={`${base}/sprints`}>Sprints</a> / New</p>
      <h1>New sprint</h1>
      <form method="post" action={`${base}/sprints`} class="stack">
        {error && <p class="note bad" role="alert">{error}</p>}
        <div class="row end"><Fields v={v} /></div>
        <label>Goal: what the sprint is for<textarea name="goal" id="goal" class="short">{`\n${v.goal}`}</textarea></label>
        <p class="muted small">The sprint gets an ID from the day it starts. It starts planned; make it active from its edit form.</p>
        <div class="row"><button type="submit">Create sprint</button><a class="btn ghost" href={`${base}/sprints`}>Cancel</a></div>
      </form>
    </Shell>
  )
}

function SprintForm({ o, s, v, hash, error, unsaved }: { o: Opened; s: Entry; v: SprintValues; hash: string; error?: string; unsaved?: string }) {
  const href = `${baseOf(o)}/sprints/${enc(s.id)}`
  const statuses = v.status && !SPRINT_STATUSES.includes(v.status) ? [...SPRINT_STATUSES, v.status] : SPRINT_STATUSES
  return (
    <Shell o={o} title={`Edit ${s.id}`} section="sprints">
      <p class="crumb"><a href={`${baseOf(o)}/sprints`}>Sprints</a> / <a class="mono" href={href}>{s.id}</a> / Edit</p>
      <h1>Edit sprint</h1>
      <form method="post" action={`${href}/edit`} class="stack">
        {error && <p class="note bad" role="alert">{error}</p>}
        {unsaved !== undefined && (
          <label>Your unsaved text. The editor below now shows the file as it is on disk; copy what you need into it.
            <textarea id="unsaved" class="short" readonly>{`\n${unsaved}`}</textarea>
          </label>
        )}
        <input type="hidden" name="hash" value={hash} />
        <div class="row end">
          <Fields v={v} />
          <label>Status
            <select name="status" id="status">
              {statuses.map((x) => <option value={x} selected={x === v.status}>{x}</option>)}
            </select>
          </label>
        </div>
        <label>Body (markdown)<textarea name="body" id="body" class="short">{`\n${v.body}`}</textarea></label>
        <p class="muted small">One sprint is active at a time: close the active one before starting another.</p>
        <div class="row"><button type="submit">Save sprint</button><a class="btn ghost" href={href}>Cancel</a></div>
      </form>
    </Shell>
  )
}

const valuesOf = (s: Entry): SprintValues => ({
  name: str(s.data.name), start: str(s.data.start), end: str(s.data.end), status: statusOf(s), body: s.body,
})

export function sprintRoutes(app: Hono, deps: Deps): void {
  const today = () => localDate(deps.now())

  app.get('/p/:p/sprints', (c) => {
    const o = open(c, deps)
    const base = baseOf(o)
    const known = (s: Entry) => !s.error && SPRINT_STATUSES.includes(statusOf(s))
    const groups: [status: string, heading: string, sprints: Entry[]][] = [
      ['active', 'Active', o.reg.sprints.filter((s) => known(s) && statusOf(s) === 'active')],
      ['planned', 'Planned', o.reg.sprints.filter((s) => known(s) && statusOf(s) === 'planned')],
      ['closed', 'Closed', o.reg.sprints.filter((s) => known(s) && statusOf(s) === 'closed').reverse()],
      ['other', 'Malformed or with an unknown status', o.reg.sprints.filter((s) => !known(s))],
    ]
    const backlog = cardsIn(o, '')
    return page(c, (
      <Shell o={o} title="Sprints" section="sprints" live>
        <div class="head">
          <h1>Sprints</h1>
          <Chip name="count">{plural(o.reg.sprints.length, 'sprint')}</Chip>
          <a class="btn push" href={`${base}/sprints/new`}><PlusIcon />New sprint</a>
        </div>
        {o.reg.sprints.length === 0 && <p class="empty-state">No sprints yet. A task with no sprint is in the backlog.</p>}
        {groups.filter(([, , sprints]) => sprints.length > 0).map(([status, heading, sprints]) => (
          <section class="sprint-group" data-status={status}>
            <h2>{heading}</h2>
            {sprints.map((s) => <SprintCard o={o} s={s} />)}
          </section>
        ))}
        <section class="sprint-backlog">
          <h2>Backlog</h2>
          <div class="sprint-card">
            <div class="row">
              <a class="name" href={`${base}/board?sprint=backlog`}>Tasks in no sprint</a>
              <Chip name="count">{plural(backlog.length, 'card')}</Chip>
            </div>
            <StageCounts counts={stageCounts(o.reg, backlog)} />
          </div>
        </section>
      </Shell>
    ))
  })

  app.get('/p/:p/sprints/new', (c) => page(c, <NewSprintForm o={open(c, deps)} v={{ name: '', start: '', end: '', goal: '' }} />))

  app.post('/p/:p/sprints', async (c) => {
    const o = open(c, deps)
    const f = await formOf(c)
    const v = { name: f('name'), start: f('start').trim(), end: f('end').trim(), goal: f('goal') }
    let id: string
    try {
      id = createSprint(o.root, { ...v, today: today() })
    } catch (e) {
      return page(c, <NewSprintForm o={o} v={v} error={messageOf(e)} />, 400)
    }
    return c.redirect(`${baseOf(o)}/sprints/${enc(id)}`)
  })

  app.get('/p/:p/sprints/:id/edit', (c) => {
    const o = open(c, deps)
    const s = find(o.reg.sprints, c.req.param('id'), 'Sprint')
    return page(c, <SprintForm o={o} s={s} v={valuesOf(s)} hash={hashOf(s.raw)} />)
  })

  // The form again after a stale save: the file as it is now, with what was typed beside it.
  const stale = (c: Context, o: Opened, s: Entry, unsaved: string) =>
    page(c, <SprintForm o={o} s={s} v={valuesOf(s)} hash={hashOf(s.raw)} error={STALE} unsaved={unsaved} />, 409)

  app.post('/p/:p/sprints/:id/edit', async (c) => {
    const o = open(c, deps)
    const s = find(o.reg.sprints, c.req.param('id'), 'Sprint')
    const f = await formOf(c)
    const v: SprintValues = { name: f('name'), start: f('start').trim(), end: f('end').trim(), status: f('status'), body: f('body') }
    const hash = f('hash')
    if (hash !== hashOf(s.raw)) return stale(c, o, s, v.body)
    try {
      updateSprint(o.root, s.id, { ...v, body: textOf(v.body), expectedHash: hash, today: today() })
    } catch (e) {
      if (e instanceof StaleError) {
        const now = open(c, deps)
        return stale(c, now, find(now.reg.sprints, s.id, 'Sprint'), v.body)
      }
      return page(c, <SprintForm o={o} s={s} v={v} hash={hash} error={messageOf(e)} />, 400)
    }
    return c.redirect(`${baseOf(o)}/sprints/${enc(s.id)}`)
  })

  app.get('/p/:p/sprints/:id', (c) => {
    const o = open(c, deps)
    const base = baseOf(o)
    const s = o.reg.sprints.find((x) => x.id === c.req.param('id'))
    if (!s) throw new HTTPException(404, { message: `Sprint ${c.req.param('id')} not found` })
    const href = `${base}/sprints/${enc(s.id)}`
    const tasks = cardsIn(o, s.id)
    const board = buildBoard(o.reg, { sprint: s.id })
    return page(c, (
      <Shell o={o} title={s.title} section="sprints" wide live>
        <p class="crumb"><a href={`${base}/sprints`}>Sprints</a> / <span class="mono">{s.id}</span></p>
        <div class="head">
          <h1>{s.title}</h1>
          {s.error ? <Chip tone="bad">malformed</Chip> : <Status value={s.data.status} />}
          <Chip name="count">{plural(tasks.length, 'card')}</Chip>
          {!s.error && <a class="btn push" href={`${href}/edit`}>Edit</a>}
        </div>
        {!s.error && <p class="muted small sprint-dates">{dates(s)}{dayOf(s, o.now) && <> &nbsp;<strong>{dayOf(s, o.now)}</strong></>} &nbsp;<a href={`${base}/board?sprint=${enc(s.id)}`}>Open on the board with filters</a></p>}
        <Notes warnings={sprintWarnings(o, s)} />
        <Body e={s} goal />
        <StageCounts counts={stageCounts(o.reg, tasks)} />
        <BoardColumns o={o} board={board} back={href} />
        <p class="muted small mono">{s.path}</p>
      </Shell>
    ))
  })
}
