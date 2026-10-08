import type { Hono } from 'hono'
import { importMemory, inspectProject } from '../import'
import { type Deps, type Opened, localDate, open, page } from './context'
import { MemoryDetails, noticeQuery } from './import-parts'
import { Shell } from './read-routes'

const baseOf = (id: string) => `/p/${encodeURIComponent(id)}`

/** Moving `.memory/` for a project that is already in the list. A visit changes nothing; only the POST moves files. */
export function importRoutes(app: Hono, deps: Deps): void {
  const view = (o: Opened, error?: string) => {
    const found = inspectProject(o.project.location!).memory
    return (
      <Shell o={o} title="Move .memory/" section="overview">
        <div class="stack">
          <h1>Move <span class="mono">.memory/</span> into the register</h1>
          <p class="muted small mono wrap">{o.project.location!}</p>
        </div>
        {error && <p class="note bad" role="alert">{error}</p>}
        {found ? (
          <form method="post" action={`${baseOf(o.project.id)}/import-memory`} class="stack">
            <MemoryDetails found={found} />
            <div class="row">
              <button type="submit">Move .memory/ into .register/</button>
              <a class="btn ghost" href={baseOf(o.project.id)}>Cancel</a>
            </div>
          </form>
        ) : (
          <>
            <p>There is no <span class="mono">.memory/</span> folder in this project's root, so there is nothing to move.</p>
            <p><a href={baseOf(o.project.id)}>Back to the overview</a></p>
          </>
        )}
      </Shell>
    )
  }

  app.get('/p/:p/import-memory', async (c) => page(c, view(await open(c, deps))))

  app.post('/p/:p/import-memory', async (c) => {
    const o = await open(c, deps)
    if (!inspectProject(o.project.location!).memory) return c.redirect(baseOf(o.project.id))
    try {
      const r = await importMemory(o.project.location!, localDate(deps.now()))
      return c.redirect(`${baseOf(o.project.id)}${noticeQuery({ moved: r.moved, skipped: r.skipped.length })}`)
    } catch (e) {
      return page(c, view(o, (e as Error).message), 400)
    }
  })
}
