import type { Context, Hono } from 'hono'
import { claimState } from '../core/health'
import { str } from '../core/parse'
import { memoryOf } from '../core/register'
import { type Applied, applyChoices, inspectProject } from '../import'
import { addProject, checkProject, loadConfig, removeProject, setIdentity } from '../projects'
import { type Deps, formOf, localDate, page, readProject, viewerOf, workspaceOf } from './context'
import { AddConfirm, noticeQuery } from './import-parts'
import { PlusIcon } from './icons'
import { Chip, Layout, plural } from './layout'
import type { Capabilities, Viewer, Workspace, WorkspaceProject } from './workspace'

const EXAMPLE_PATH = process.platform === 'win32' ? 'C:\\Users\\you\\project' : '/Users/you/project'

interface Summary { tasks: number; inProgress: number; live: number; expired: number; warnings: number }

// What the project list shows for one project: a summary, or why there is none.
async function summarise(ws: Workspace, viewer: Viewer, p: WorkspaceProject, now: Date): Promise<Summary | string> {
  if (p.unavailable) return p.unavailable
  try {
    const { reg, warnings } = await readProject(ws, viewer, p, now)
    const states = reg.tasks.map((t) => claimState(t, memoryOf(reg, t), now))
    return {
      tasks: reg.tasks.length,
      inProgress: reg.tasks.filter((t) => str(t.data.status) === 'in progress').length,
      live: states.filter((s) => s === 'live').length,
      expired: states.filter((s) => s === 'expired').length,
      warnings: warnings.length,
    }
  } catch (e) {
    return `cannot be read: ${(e as Error).message}`
  }
}

type Summaries = Map<string, Summary | string>

async function summariseAll(ws: Workspace, viewer: Viewer, projects: WorkspaceProject[], now: Date): Promise<Summaries> {
  return new Map(await Promise.all(projects.map(async (p) => [p.id, await summarise(ws, viewer, p, now)] as const)))
}

function ProjectCard({ p, s, caps }: { p: WorkspaceProject; s: Summary | string; caps: Capabilities }) {
  const href = `/p/${encodeURIComponent(p.id)}`
  return (
    <div class={typeof s === 'string' ? 'card bad' : 'card'}>
      <span class="name">{typeof s === 'string' ? p.name : <a href={`${href}/board`}>{p.name}</a>}</span>
      {p.location && <span class="muted small mono wrap">{p.location}</span>}
      <div class="chips grow">
        {typeof s === 'string' ? (
          <Chip tone="bad">{s}</Chip>
        ) : (
          <>
            <Chip>{plural(s.tasks, 'task')}</Chip>
            {s.inProgress > 0 && <Chip tone="live">{s.inProgress} in progress</Chip>}
            {s.live > 0 && <Chip tone="live">{s.live} claimed</Chip>}
            {s.expired > 0 && <Chip tone="warn">{plural(s.expired, 'expired claim')}</Chip>}
            {s.warnings > 0
              ? <a class="chip warn" href={`${href}/health`}>{plural(s.warnings, 'warning')}</a>
              : <Chip tone="ok">no warnings</Chip>}
          </>
        )}
      </div>
      {caps.removeProject && (
        <form method="post" action={`/projects/${encodeURIComponent(p.id)}/remove`}>
          <button class="ghost small" type="submit" title="Takes the project off this list. Its files are not touched.">Remove from list</button>
        </form>
      )}
    </div>
  )
}

interface PageProps { projects: WorkspaceProject[]; viewer: Viewer; caps: Capabilities; now: Date; summaries: Summaries; error?: string; values?: { name: string; path: string } }

function ProjectsPage({ projects, viewer, caps, now, summaries, error, values }: PageProps) {
  return (
    <Layout title="Projects" now={now} onList crumb="Projects" action={caps.addProject ? <a class="btn" href="#add-project"><PlusIcon />Add a project</a> : undefined}>
      <h1>Projects</h1>
      {error && <p class="note bad" role="alert">{error}</p>}
      {projects.length === 0
        ? caps.addProject
          ? <p class="empty-state"><strong>No projects yet</strong> Add one below: give it a name and the path of the folder that holds its <span class="mono">.register/</span>.</p>
          : <p class="empty-state"><strong>No projects yet</strong> You are not a member of any project. Ask whoever runs this server to add you.</p>
        : <div class="cards">{projects.map((p) => <ProjectCard p={p} s={summaries.get(p.id) ?? 'cannot be read'} caps={caps} />)}</div>}

      {caps.addProject && (
        <>
          <h2 id="add-project">Add a project</h2>
          <form method="post" action="/projects" class="row end panel">
            <label>Name<input type="text" name="name" id="project-name" value={values?.name ?? ''} required /></label>
            <label class="grow">Folder
              <span class="pick">
                <input type="text" name="path" id="project-path" value={values?.path ?? ''} placeholder={EXAMPLE_PATH} required />
                {caps.folderPicker && <button type="submit" class="ghost" formmethod="get" formaction="/browse" formnovalidate>Browse…</button>}
              </span>
            </label>
            <button type="submit">Add project</button>
          </form>
          <p class="muted small">Pick the project's folder with Browse, or paste its path. If it has no <span class="mono">.register/</span> yet, or has a <span class="mono">.memory/</span> folder or a Git <span class="mono">.gitignore</span> to update, you are asked first, and nothing is changed until you confirm.</p>
          <p class="muted small">Nothing is copied. The viewer reads the project's <span class="mono">.register/</span> folder each time a page loads.</p>
        </>
      )}

      {caps.setIdentity && (
        <>
          <h2 id="you">You</h2>
          <form method="post" action="/settings" class="row end panel">
            <label>Your name<input type="text" name="name" id="your-name" value={viewer.name} required autocomplete="name" /></label>
            <button type="submit">Save</button>
          </form>
          <p class="muted small">Shown on the cards you hold and used in the IDs of what you create. Saved with the project list.</p>
        </>
      )}
      {!caps.setIdentity && viewer.identity && (
        <p class="muted small">You are signed in as <span class="mono">{viewer.identity}</span>. Your code is <span class="mono">{viewer.code}</span>: it is in the IDs of what you create.</p>
      )}
    </Layout>
  )
}

export function projectRoutes(app: Hono, deps: Deps): void {
  const listPage = async (c: Context, error?: string, values?: { name: string; path: string }, status = 200) => {
    const ws = workspaceOf(c)
    const viewer = viewerOf(c)
    const now = deps.now()
    const projects = await ws.projects(viewer)
    return page(c, <ProjectsPage projects={projects} viewer={viewer} caps={ws.caps} now={now} summaries={await summariseAll(ws, viewer, projects, now)} error={error} values={values} />, status)
  }

  // `path` and `name` fill the Add form; the folder picker sends them back this way.
  app.get('/', (c) => listPage(c, undefined, { name: c.req.query('name') ?? '', path: c.req.query('path') ?? '' }))

  // Everything below changes this machine's own project list or folders: only a way of running that has
  // them registers it (the server's projects are made with the register-server command).
  if (!deps.workspace || deps.workspace.caps.addProject) {
    app.post('/projects', async (c) => {
      const f = await formOf(c)
      const values = { name: f('name'), path: f('path') }
      const config = loadConfig()
      try {
        // Everything is checked before anything is created or changed, so a refused project leaves nothing behind.
        const { name, path: abs } = checkProject(config, values.name, values.path)
        const found = inspectProject(abs)
        const needsAsk = found.needsRegister || found.gitignore || found.memory !== null
        // `confirmed` says the confirmation page was submitted, which an unticked box cannot say by itself.
        // `init` is what an earlier version of the page sent; it confirms creating the register and nothing else.
        const confirmed = f('confirmed') === '1' || f('init') === '1'
        // First visit: the .gitignore box starts ticked and the move box does not. After a submit, what was sent.
        const ticked = confirmed ? { gitignore: f.has('gitignore'), move: f.has('move') } : { gitignore: true, move: false }
        const ask = (error?: string) => page(c, (
          <Layout title="Add a project" crumb="Add a project">
            <AddConfirm name={name} path={values.path} folder={abs} found={found} ticked={ticked} error={error} />
          </Layout>
        ), error ? 400 : 200)
        if (needsAsk && !confirmed) return ask()
        let done: Applied
        try {
          done = await applyChoices(abs, ticked, localDate(deps.now()))
        } catch (e) {
          return ask((e as Error).message)
        }
        const project = addProject(values.name, values.path)
        return c.redirect(`/p/${encodeURIComponent(project.id)}/board${noticeQuery({
          reg: done.registerCreated, moved: done.moved, skipped: done.skipped, gitignore: done.gitignore,
        })}`)
      } catch (e) {
        return listPage(c, (e as Error).message, values, 400)
      }
    })

    app.post('/projects/:id/remove', async (c) => {
      removeProject(c.req.param('id'))
      return c.redirect('/')
    })

    app.post('/settings', async (c) => {
      const f = await formOf(c)
      try {
        setIdentity(f('initials'), f('name'))
        return c.redirect('/')
      } catch (e) {
        return listPage(c, (e as Error).message, undefined, 400)
      }
    })
  }
}
