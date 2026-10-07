import type { Hono } from 'hono'
import { claimState } from '../core/health'
import { str } from '../core/parse'
import { memoryOf } from '../core/register'
import {
  type Config, type Project, addProject, checkProject, hasRegister, initRegister, loadConfig, removeProject, setIdentity,
} from '../projects'
import { type Deps, formOf, page, readProject } from './context'
import { PlusIcon } from './icons'
import { Chip, Layout, plural } from './layout'

const EXAMPLE_PATH = process.platform === 'win32' ? 'C:\\Users\\you\\project' : '/Users/you/project'

interface Summary { tasks: number; inProgress: number; live: number; expired: number; warnings: number }

// What the project list shows for one project: a summary, or why there is none.
function summarise(p: Project, now: Date): Summary | string {
  if (!hasRegister(p.path)) return '.register/ not found'
  try {
    const { reg, warnings } = readProject(p, now)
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

function ProjectCard({ p, now }: { p: Project; now: Date }) {
  const s = summarise(p, now)
  const href = `/p/${encodeURIComponent(p.id)}`
  return (
    <div class={typeof s === 'string' ? 'card bad' : 'card'}>
      <span class="name">{typeof s === 'string' ? p.name : <a href={`${href}/board`}>{p.name}</a>}</span>
      <span class="muted small mono wrap">{p.path}</span>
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
      <form method="post" action={`/projects/${encodeURIComponent(p.id)}/remove`}>
        <button class="ghost small" type="submit" title="Takes the project off this list. Its files are not touched.">Remove from list</button>
      </form>
    </div>
  )
}

interface PageProps { config: Config; now: Date; error?: string; values?: { name: string; path: string } }

function ProjectsPage({ config, now, error, values }: PageProps) {
  return (
    <Layout title="Projects" now={now} onList crumb="Projects" action={<a class="btn" href="#add-project"><PlusIcon />Add a project</a>}>
      <h1>Projects</h1>
      {error && <p class="note bad" role="alert">{error}</p>}
      {config.projects.length === 0
        ? <p class="empty-state"><strong>No projects yet</strong> Add one below: give it a name and the path of the folder that holds its <span class="mono">.register/</span>.</p>
        : <div class="cards">{config.projects.map((p) => <ProjectCard p={p} now={now} />)}</div>}

      <h2 id="add-project">Add a project</h2>
      <form method="post" action="/projects" class="row end panel">
        <label>Name<input type="text" name="name" id="project-name" value={values?.name ?? ''} required /></label>
        <label class="grow">Folder
          <span class="pick">
            <input type="text" name="path" id="project-path" value={values?.path ?? ''} placeholder={EXAMPLE_PATH} required />
            <button type="submit" class="ghost" formmethod="get" formaction="/browse" formnovalidate>Browse…</button>
          </span>
        </label>
        <button type="submit">Add project</button>
      </form>
      <p class="muted small">Pick the project's folder with Browse, or paste its path. If it has no <span class="mono">.register/</span> yet, you are asked before one is created.</p>
      <p class="muted small">Nothing is copied. The viewer reads the project's <span class="mono">.register/</span> folder each time a page loads.</p>

      <h2 id="you">You</h2>
      <form method="post" action="/settings" class="row end panel">
        <label>Initials<input type="text" name="initials" id="initials" value={config.initials} maxlength={8} required /></label>
        <label>Name<input type="text" name="name" id="your-name" value={config.name} /></label>
        <button type="submit">Save</button>
      </form>
      <p class="muted small">Saved with the project list. Initials are 1 to 8 letters or digits, as in task and mistake IDs.</p>
    </Layout>
  )
}

export function projectRoutes(app: Hono, deps: Deps): void {
  // `path` and `name` fill the Add form; the folder picker sends them back this way.
  app.get('/', (c) => page(c, <ProjectsPage config={loadConfig()} now={deps.now()} values={{ name: c.req.query('name') ?? '', path: c.req.query('path') ?? '' }} />))

  app.post('/projects', async (c) => {
    const f = await formOf(c)
    const values = { name: f('name'), path: f('path') }
    const config = loadConfig()
    try {
      // Everything is checked before a register is created, so a refused project leaves no folder behind.
      const { path: abs } = checkProject(config, values.name, values.path)
      if (!hasRegister(abs)) {
        if (f('init') !== '1') {
          return page(c, (
            <Layout title="Create register" crumb="Add a project">
              <p class="crumb"><a href="/">Projects</a> / Add a project</p>
              <h1>No .register/ folder in <span class="mono">{abs}</span></h1>
              <p>Create it now, with empty tasks, artifacts, memory and mistakes folders and their index files?</p>
              <form method="post" action="/projects" class="row">
                <input type="hidden" name="name" value={values.name} />
                <input type="hidden" name="path" value={values.path} />
                <input type="hidden" name="init" value="1" />
                <button type="submit">Create .register/ and add project</button>
                <a class="btn ghost" href="/">Cancel</a>
              </form>
            </Layout>
          ))
        }
        initRegister(abs)
      }
      const project = addProject(values.name, values.path)
      return c.redirect(`/p/${encodeURIComponent(project.id)}/board`)
    } catch (e) {
      return page(c, <ProjectsPage config={config} now={deps.now()} error={(e as Error).message} values={values} />, 400)
    }
  })

  app.post('/projects/:id/remove', (c) => {
    removeProject(c.req.param('id'))
    return c.redirect('/')
  })

  app.post('/settings', async (c) => {
    const f = await formOf(c)
    try {
      setIdentity(f('initials'), f('name'))
      return c.redirect('/')
    } catch (e) {
      return page(c, <ProjectsPage config={loadConfig()} now={deps.now()} error={(e as Error).message} />, 400)
    }
  })
}
