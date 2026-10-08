import type { Context, Hono } from 'hono'
import { type Board, type BoardCard, type BoardFilter, buildBoard } from '../core/board'
import { list, str } from '../core/parse'
import { type Entry, parentOf, priorityOf } from '../core/register'
import { TASK_STATUSES, moveTask } from '../core/write'
import { type Deps, type Opened, formOf, localDate, open, overriding, page } from './context'
import { find, liveClaimByOther, messageOf } from './edit-routes'
import { ImportNotice } from './import-parts'
import { Chip, plural } from './layout'
import { ChevronIcon, LockIcon, PlusIcon, SubtaskIcon } from './icons'
import { Claim, Shell, Status } from './read-routes'

const enc = encodeURIComponent
const baseOf = (o: Opened) => `/p/${enc(o.project.id)}`
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort()

/** The board's filters as they arrive in an address: `subtasks=0` hides subtasks, `dropped=1` shows dropped cards. */
export function boardFilter(params: URLSearchParams): Required<BoardFilter> {
  return {
    sprint: params.get('sprint') ?? '',
    tag: params.get('tag') ?? '',
    holder: params.get('holder') ?? '',
    subtasks: params.get('subtasks') !== '0',
    dropped: params.get('dropped') === '1',
  }
}

/**
 * Where to go after a card is moved: the address the form was on, when it is a page
 * of this project. Anything else, such as an address on another site, gives the board.
 */
export function backOf(o: Opened, asked: string): string {
  const base = baseOf(o)
  const board = `${base}/board`
  // A browser drops tabs and line breaks from an address and reads `\` as `/`.
  if (!asked.startsWith(`${base}/`) || /[\\\u0000-\u001f\u007f]/.test(asked)) return board
  let url: URL
  try {
    url = new URL(asked, 'http://localhost')
  } catch {
    return board
  }
  if (url.origin !== 'http://localhost' || !url.pathname.startsWith(`${base}/`)) return board
  return `${url.pathname}${url.search}`
}

// The filters of the board a move came from, so that a refused move shows the same cards.
function paramsOfBack(o: Opened, back: string): URLSearchParams {
  const url = new URL(back, 'http://localhost')
  if (url.pathname === `${baseOf(o)}/board`) return url.searchParams
  const sprint = /\/sprints\/([^/]+)$/.exec(url.pathname)
  try {
    return new URLSearchParams(sprint ? { sprint: decodeURIComponent(sprint[1]) } : {})
  } catch {
    return new URLSearchParams() // not an address the app wrote: `%` followed by something that is not a byte
  }
}

function Card({ o, card, back }: { o: Opened; card: BoardCard; back: string }) {
  const t = card.task
  const base = baseOf(o)
  const href = `${base}/tasks/${enc(t.id)}`
  const parent = parentOf(t)
  const priority = priorityOf(t)
  const sprint = o.reg.sprints.find((s) => s.id === card.sprint)
  const classes = ['board-card', `priority-${priority}`, parent && 'is-subtask', card.byParent && 'is-blocked-by-parent'].filter(Boolean).join(' ')
  const p = card.progress
  return (
    <article class={classes} data-id={t.id}>
      <header class="board-card-head">
        <span class="board-card-id mono">{t.id}</span>
        {parent && <span class="board-card-parent"><SubtaskIcon /><a href={`${base}/tasks/${enc(parent)}`} class="mono"><span class="sr-only">subtask of </span>{parent}</a></span>}
        {priority !== 'normal' && <Chip tone={priority === 'high' ? 'bad' : undefined} name="priority">{priority}</Chip>}
      </header>
      <h3 class="board-card-title"><a href={href} title={t.title.length > 90 ? t.title : undefined}>{t.title}</a></h3>
      <div class="board-card-badges">
        {card.byParent && <Chip tone="warn" name="blocked-by-parent"><SubtaskIcon />blocked by parent</Chip>}
        {card.byParent && <Chip name="own-status">own status: {card.status}</Chip>}
        {card.sprint && (sprint
          ? <a class="chip badge-sprint" href={`${base}/sprints/${enc(sprint.id)}`}>{sprint.title}</a>
          : <Chip name="sprint">{card.sprint}</Chip>)}
        {list(t.data.tags).map((tag) => <Chip name="tag">{tag}</Chip>)}
      </div>
      {p && (
        <div class="board-card-progress">
          <span class="segs" aria-hidden="true">
            {Array.from({ length: p.total }, (_, i) => <span class={i < p.done ? 'seg done' : i < p.done + p.blocked ? 'seg blocked' : 'seg'} />)}
          </span>
          <Chip tone={p.done === p.total ? 'ok' : undefined} name="progress">{p.done}/{p.total}<span class="sr-only"> done</span></Chip>
          {p.blocked > 0 && <Chip tone="warn" name="blocked-subtasks">{p.blocked} blocked</Chip>}
        </div>
      )}
      <footer class="board-card-foot">
        <p class="board-card-holder">{t.data.claimed_by ? <LockIcon /> : null}<Claim o={o} t={t} /></p>
        <details class="board-card-moves">
          <summary><span>Move<span class="sr-only"> {t.id}</span></span><ChevronIcon /></summary>
          <form method="post" action={`${href}/move`} class="board-card-move">
            <input type="hidden" name="back" value={back} />
            <select name="status" aria-label={`Move ${t.id} to`}>
              {TASK_STATUSES.map((s) => <option value={s} selected={s === card.status}>{s}</option>)}
            </select>
            <button type="submit" class="ghost">Move</button>
          </form>
        </details>
      </footer>
    </article>
  )
}

const slug = (stage: string) => `stage-${stage.replace(/\s+/g, '-')}`

/** The columns of a board. `back` is the address the move forms return to. */
export function BoardColumns({ o, board, back }: { o: Opened; board: Board; back: string }) {
  return (
    <>
      <nav class="board-jump" aria-label="Jump to a stage">
        {board.columns.map((col) => <a href={`#${slug(col.stage)}`} data-stage={col.stage}>{col.stage} <span>{col.cards.length}</span></a>)}
      </nav>
      <div class="board" data-columns={board.columns.length}>
        {board.columns.map((col) => (
          <section class="board-column" data-stage={col.stage} id={slug(col.stage)} aria-labelledby={`${slug(col.stage)}-h`}>
            <header class="board-column-head"><h2 id={`${slug(col.stage)}-h`}>{col.stage}</h2><Chip name="count">{col.cards.length}</Chip></header>
            {col.cards.length === 0
              ? <p class="board-empty">No cards</p>
              : <ol class="board-cards">{col.cards.map((card) => <li><Card o={o} card={card} back={back} /></li>)}</ol>}
          </section>
        ))}
      </div>
    </>
  )
}

/** Tasks that are in the register but in no column, so that none goes unseen. */
export function OffBoard({ o, tasks }: { o: Opened; tasks: Entry[] }) {
  if (tasks.length === 0) return null
  return (
    <p class="board-off">
      Not on the board, because the file is malformed or its status is not one the board knows:{' '}
      {tasks.map((t, i) => <>{i > 0 && ', '}<a class="mono" href={`${baseOf(o)}/tasks/${enc(t.id)}`}>{t.id}</a></>)}
    </p>
  )
}

/** What a refused move says above the board. `confirm` carries the move to make again with the box's tick. */
export interface MoveNotice { error?: string; confirm?: { task: Entry; status: string; who: string } }

export function MoveNotices({ o, notice, back }: { o: Opened; notice?: MoveNotice; back: string }) {
  if (!notice) return null
  const ask = notice.confirm
  return (
    <>
      {notice.error && <p class="note bad" role="alert">{notice.error}</p>}
      {ask && (
        <div class="note stack" role="alert">
          <span>
            <span class="mono">{ask.task.id}</span> is held by {ask.who} and the lock is live. Moving it to <Status value={ask.status} /> may
            overwrite work in progress.
          </span>
          <form method="post" action={`${baseOf(o)}/tasks/${enc(ask.task.id)}/move`} class="board-confirm">
            <input type="hidden" name="confirm" value="1" />
            <input type="hidden" name="status" value={ask.status} />
            <input type="hidden" name="back" value={back} />
            <button type="submit">Move it anyway</button>
            <a class="btn ghost" href={back}>Leave it</a>
          </form>
        </div>
      )}
    </>
  )
}

function FilterSelect({ name, label, value, options, any = 'any' }: { name: string; label: string; value: string; options: [value: string, label: string][]; any?: string }) {
  // A value that is in the address but not in the list is kept, so the form shows what is applied.
  const all: [string, string][] = value && !options.some(([v]) => v === value) ? [...options, [value, value]] : options
  return (
    <label>{label}
      <select name={name} id={`filter-${name}`}>
        <option value="">{any}</option>
        {all.map(([v, text]) => <option value={v} selected={v === value}>{text}</option>)}
      </select>
    </label>
  )
}

function boardPage(c: Context, o: Opened, params: URLSearchParams, back: string, notice?: MoveNotice, status = 200): Promise<Response> {
  const base = baseOf(o)
  const filter = boardFilter(params)
  const board = buildBoard(o.reg, filter)
  const shown = board.columns.reduce((n, col) => n + col.cards.length, 0)
  const filtered = Boolean(filter.sprint || filter.tag || filter.holder || !filter.subtasks || filter.dropped)
  const sprints: [string, string][] = [
    ['backlog', 'backlog (no sprint)'],
    ...o.reg.sprints.map((s): [string, string] => [s.id, `${s.title} (${str(s.data.status) || 'unknown'})`]),
  ]
  const same = (xs: string[]): [string, string][] => xs.map((x) => [x, x])
  return page(c, (
    <Shell o={o} title="Board" section="board" wide live={c.req.method === 'GET'} action={<a class="btn" href={`${base}/tasks/new`}><PlusIcon />New task</a>}>
      <div class="head">
        <h1>Board</h1>
        <Chip name="count">{plural(shown, 'card')}</Chip>
      </div>
      <ImportNotice query={params} />
      <MoveNotices o={o} notice={notice} back={back} />
      <form method="get" action={`${base}/board`} class="board-filters">
        <FilterSelect name="sprint" label="Sprint" value={filter.sprint} options={sprints} />
        <FilterSelect name="tag" label="Tag" value={filter.tag} options={same(uniq(o.reg.tasks.flatMap((t) => list(t.data.tags))))} />
        <FilterSelect name="holder" label="Held by" value={filter.holder} options={same(uniq(o.reg.tasks.map((t) => str(t.data.claimed_by))))} />
        <FilterSelect name="subtasks" label="Subtasks" value={filter.subtasks ? '' : '0'} options={[['0', 'hidden']]} any="shown" />
        <FilterSelect name="dropped" label="Dropped" value={filter.dropped ? '1' : ''} options={[['1', 'shown']]} any="hidden" />
        <button type="submit" class="ghost">Filter</button>
        {filtered && <a href={`${base}/board`}>Clear filters</a>}
      </form>
      {shown === 0 && (
        <div class="empty-state" data-empty={filtered ? 'filtered' : 'board'}>
          {filtered
            ? <><strong>No cards match these filters</strong><p>Try another sprint, tag or holder, or show everything again.</p><a class="btn ghost" href={`${base}/board`}>Clear filters</a></>
            : <><strong>This board is empty</strong><p>A card is a task. Make the first one and it appears under Open. Agents add their own from the files.</p><a class="btn" href={`${base}/tasks/new`}><PlusIcon />New task</a></>}
        </div>
      )}
      <BoardColumns o={o} board={board} back={back} />
      <OffBoard o={o} tasks={board.off} />
    </Shell>
  ), status)
}

export function boardRoutes(app: Hono, deps: Deps): void {
  app.get('/p/:p/board', async (c) => {
    const o = await open(c, deps)
    const url = new URL(c.req.url)
    return boardPage(c, o, url.searchParams, `${baseOf(o)}/board${url.search}`)
  })

  // Moving a card is an edit of its status, through the same write and under the same
  // rules. A refusal comes back as the board with the reason above it.
  app.post('/p/:p/tasks/:id/move', async (c) => {
    const o = await open(c, deps)
    const t = find(o.reg.tasks, c.req.param('id'), 'Task')
    const f = await formOf(c)
    const back = backOf(o, f('back'))
    const status = f('status')
    const refuse = (notice: MoveNotice, code: number) => boardPage(c, o, paramsOfBack(o, back), back, notice, code)
    if (!status) return refuse({ error: `Choose a stage to move ${t.id} to.` }, 400)
    if (!TASK_STATUSES.includes(status)) return refuse({ error: `${t.id} was not moved: unknown status: ${status}` }, 400)
    if (status === str(t.data.status)) return c.redirect(back)
    const other = liveClaimByOther(o, t)
    if (other && f('confirm') !== '1') return refuse({ confirm: { task: t, status, who: other } }, 409)
    try {
      await moveTask(overriding(o.files, other), t.id, status, localDate(deps.now()), o.viewer.identity || 'unknown')
    } catch (e) {
      return refuse({ error: messageOf(e) }, 400)
    }
    return c.redirect(back)
  })
}
