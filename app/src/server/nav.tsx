// The main navigation: the sidebar with the project switcher, and the same content in the menu
// that stands in for it on a narrow window. Everything here is plain links and `<details>`;
// the page script only adds closing on Escape or an outside click, and arrow keys.
import type { Child } from 'hono/jsx'
import { buildBoard } from '../core/board'
import { checkHealth } from '../core/health'
import { str } from '../core/parse'
import { readConsistent } from '../core/files'
import { type Entry, learningStatus, loadRegister, statusOf } from '../core/register'
import { type Opened, currentCaps, currentRows, currentViewer } from './context'
import type { Viewer, Workspace, WorkspaceProject } from './workspace'
import {
  ArtifactIcon, BoardIcon, CheckIcon, FolderIcon, HealthIcon, LearningIcon, Logo, MemoryIcon, MenuIcon, MistakeIcon, OverviewIcon, SelectorIcon, SprintIcon, TasksIcon, WebhookIcon,
} from './icons'

export type Section = 'board' | 'sprints' | 'overview' | 'tasks' | 'memory' | 'mistakes' | 'learnings' | 'artifacts' | 'health' | 'webhooks' | 'search'

const enc = encodeURIComponent

/** "day 7 of 14" for a sprint that is running, from its dates; nothing when it is not or the dates are not dates. */
export function dayOf(s: Entry, now: Date): string {
  if (statusOf(s) !== 'active') return ''
  const start = Date.parse(`${str(s.data.start)}T00:00:00`)
  const end = Date.parse(`${str(s.data.end)}T00:00:00`)
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return ''
  const total = Math.round((end - start) / 86_400_000) + 1
  const day = Math.floor((now.getTime() - start) / 86_400_000) + 1
  return day < 1 ? '' : day > total ? `ended ${day - total} ${day - total === 1 ? 'day' : 'days'} ago` : `day ${day} of ${total}`
}

/** What the switcher shows of one project: a few counts, or why there are none. */
export interface ProjectRow { project: WorkspaceProject; unavailable?: string; inProgress: number; warnings: number }

/**
 * One row per project the viewer may see. The open project reuses what the page already read.
 * The others are read and checked without the stale-memory test, which needs git; one that
 * cannot be read is marked unavailable and nothing else is affected. A project list that cannot
 * be read gives no rows: a page must still draw.
 */
export async function projectRows(ws: Workspace, viewer: Viewer, now: Date, open?: Opened): Promise<ProjectRow[]> {
  let projects: WorkspaceProject[]
  try {
    projects = await ws.projects(viewer)
  } catch {
    return []
  }
  return Promise.all(projects.map(async (project): Promise<ProjectRow> => {
    const gone = (unavailable: string): ProjectRow => ({ project, unavailable, inProgress: 0, warnings: 0 })
    try {
      if (project.unavailable) return gone(project.unavailable)
      if (open && open.project.id === project.id) {
        return { project, inProgress: open.reg.tasks.filter((t) => str(t.data.status) === 'in progress').length, warnings: open.warnings.length }
      }
      const files = await ws.files(viewer, project.id)
      if (!files) return gone('cannot be read')
      return await readConsistent(files, async () => {
        const reg = await loadRegister(files)
        return {
          project,
          inProgress: reg.tasks.filter((t) => str(t.data.status) === 'in progress').length,
          warnings: (await checkHealth(reg, { now })).length,
        }
      })
    } catch {
      return gone('cannot be read')
    }
  }))
}

const SECTION_PATHS = ['', '/board', '/sprints', '/tasks', '/memory', '/mistakes', '/learnings', '/artifacts', '/health', '/webhooks']

/**
 * Where choosing another project goes: the same section there when this page is one of the
 * project's section pages, and its board from any other page (a task, a form, a search).
 */
export function switchTarget(path: string, id: string): string {
  const rest = /^\/p\/[^/]+(\/[^?#]*)?/.exec(path)?.[1] ?? ''
  const trimmed = rest.length > 1 ? rest.replace(/\/+$/, '') : rest
  return `/p/${enc(id)}${SECTION_PATHS.includes(trimmed) ? trimmed : '/board'}`
}

function Switcher({ rows, currentId, path, onList, addProject }: { rows: ProjectRow[]; currentId?: string; path: string; onList: boolean; addProject: boolean }) {
  const current = rows.find((r) => r.project.id === currentId)
  return (
    <details class="pop switcher">
      <summary>
        <FolderIcon />
        <span class="sw-text">
          <span class="sw-label">Project</span>
          <span class="sw-name">{current ? current.project.name : 'Choose a project'}</span>
        </span>
        <SelectorIcon />
      </summary>
      <div class="pop-panel sw-panel">
        <ul class="sw-list" data-side-live>
          {rows.map((r) => {
            const here = r.project.id === currentId
            const inner = (
              <>
                <span class="sw-check">{here && <CheckIcon />}</span>
                <span class="sw-body">
                  <span class="sw-pname">{r.project.name}</span>
                  <span class="sw-meta">{r.unavailable ? `Unavailable: ${r.unavailable}` : `${r.inProgress} in progress`}</span>
                </span>
                {r.warnings > 0 && <span class="chip warn"><span aria-hidden="true">{r.warnings}</span><span class="sr-only">{r.warnings === 1 ? '1 warning' : `${r.warnings} warnings`}</span></span>}
              </>
            )
            return (
              <li>
                {r.unavailable
                  ? <span class="sw-row is-off">{inner}</span>
                  : <a class="sw-row" href={switchTarget(path, r.project.id)} aria-current={here ? 'true' : undefined}>{inner}</a>}
              </li>
            )
          })}
          {rows.length === 0 && <li class="sw-none">No projects yet</li>}
        </ul>
        <div class="sw-foot">
          <a href="/" aria-current={onList ? 'page' : undefined}>All projects</a>
          {addProject && <a href="/#add-project">Add a project</a>}
        </div>
      </div>
    </details>
  )
}

function NavLink({ to, href, section, icon, label, count, tone }: { to: Section; href: string; section?: Section; icon: Child; label: string; count?: number; tone?: 'warn' }) {
  return (
    <a href={href} aria-current={section === to ? 'page' : undefined}>
      {icon}
      <span class="nav-label">{label}</span>
      {count !== undefined && count > 0 && <span class={tone ? 'nav-count warn' : 'nav-count'}>{count}</span>}
    </a>
  )
}

/** The navigation links, the active sprint and who you are. It is drawn twice: in the sidebar and in the narrow menu. */
function SideBody({ o, section, now, onList }: { o?: Opened; section?: Section; now: Date; onList: boolean }) {
  const viewer = currentViewer()
  const caps = currentCaps()
  const base = o ? `/p/${enc(o.project.id)}` : ''
  const active = o?.reg.sprints.find((s) => !s.error && statusOf(s) === 'active')
  const cards = o ? buildBoard(o.reg, {}).columns.reduce((n, col) => n + col.cards.length, 0) : 0
  const mistakes = o ? o.reg.mistakes.filter((m) => str(m.data.status) === 'active').length : 0
  const learnings = o ? o.reg.learnings.filter((l) => !l.error && learningStatus(o.reg, l) === 'active').length : 0
  return (
    <>
      <nav class="side-nav" aria-label={o ? 'Project' : 'Main'} data-side-live>
        {o ? (
          <>
            <NavLink to="board" href={`${base}/board`} section={section} icon={<BoardIcon />} label="Board" count={cards} />
            <NavLink to="sprints" href={`${base}/sprints`} section={section} icon={<SprintIcon />} label="Sprints" />
            <NavLink to="tasks" href={`${base}/tasks`} section={section} icon={<TasksIcon />} label="Tasks" />
            <NavLink to="memory" href={`${base}/memory`} section={section} icon={<MemoryIcon />} label="Memory" />
            <NavLink to="mistakes" href={`${base}/mistakes`} section={section} icon={<MistakeIcon />} label="Mistakes" count={mistakes} />
            <NavLink to="learnings" href={`${base}/learnings`} section={section} icon={<LearningIcon />} label="Learnings" count={learnings} />
            <NavLink to="artifacts" href={`${base}/artifacts`} section={section} icon={<ArtifactIcon />} label="Artifacts" />
            <NavLink to="health" href={`${base}/health`} section={section} icon={<HealthIcon />} label="Health" count={o.warnings.length} tone="warn" />
            {caps?.webhooks && <NavLink to="webhooks" href={`${base}/webhooks`} section={section} icon={<WebhookIcon />} label="Webhooks" />}
            <NavLink to="overview" href={base} section={section} icon={<OverviewIcon />} label="Overview" />
          </>
        ) : (
          <a href="/" aria-current={onList ? 'page' : undefined}><FolderIcon /><span class="nav-label">Projects</span></a>
        )}
      </nav>
      {active && o && (
        <section class="side-sprint" aria-label="Active sprint">
          <p class="side-label">Active sprint</p>
          <a href={`${base}/sprints/${enc(active.id)}`}>
            <span class="side-sprint-name">{active.title}</span>
            {dayOf(active, now) && <span class="side-sprint-day">{dayOf(active, now)}</span>}
          </a>
        </section>
      )}
      {caps?.signIn ? (
        <div class="side-who is-static">
          <span class="side-label">Signed in as</span>
          <span class="side-name">{viewer.name}</span>
          <form method="post" action="/sign-out"><button type="submit" class="ghost small">Sign out</button></form>
        </div>
      ) : (
        <a class="side-who" href="/#you">
          <span class="side-label">You</span>
          {viewer.name ? <span class="side-name">{viewer.name}</span> : <span>Set your name</span>}
        </a>
      )}
    </>
  )
}

export function Sidebar({ o, section, now, path, onList }: { o?: Opened; section?: Section; now: Date; path: string; onList: boolean }) {
  const rows = currentRows()
  return (
    <aside class="side" aria-label="Navigation">
      <div class="side-top">
        <a class="brand" href="/" aria-label="Agent Register, all projects"><Logo /><span class="brand-name">Agent Register</span></a>
        <Switcher rows={rows} currentId={o?.project.id} path={path} onList={onList} addProject={currentCaps()?.addProject ?? true} />
        <details class="pop menu">
          <summary aria-label="Menu"><MenuIcon /><span class="menu-text">Menu</span></summary>
          <div class="pop-panel menu-panel"><SideBody o={o} section={section} now={now} onList={onList} /></div>
        </details>
      </div>
      <div class="side-body"><SideBody o={o} section={section} now={now} onList={onList} /></div>
    </aside>
  )
}
