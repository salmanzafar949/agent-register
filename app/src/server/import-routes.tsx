import type { Hono } from 'hono'
import { importMemory, inspectProject } from '../import'
import { type Deps, localDate, open, page } from './context'
import { MemoryDetails, noticeQuery } from './import-parts'
import { Shell } from './read-routes'

const baseOf = (id: string) => `/p/${encodeURIComponent(id)}`

/** Moving `.memory/` for a project that is already in the list. A visit changes nothing; only the POST moves files. */
export function importRoutes(app: Hono, deps: Deps): void {
  const view = (o: ReturnType<typeof open>, error?: string) => {
    const found = inspectProject(o.project.path).memory
    return (
      <Shell o={o} title="Move .memory/" section="overview">
        <div class="stack">
          <h1>Move <span class="mono">.memory/</span> into the register</h1>
          <p class="muted small mono wrap">{o.project.path}</p>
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

  app.get('/p/:p/import-memory', (c) => page(c, view(open(c, deps))))

  app.post('/p/:p/import-memory', (c) => {
    const o = open(c, deps)
    if (!inspectProject(o.project.path).memory) return c.redirect(baseOf(o.project.id))
    try {
      const r = importMemory(o.project.path, localDate(deps.now()))
      return c.redirect(`${baseOf(o.project.id)}${noticeQuery({ moved: r.moved, skipped: r.skipped.length })}`)
    } catch (e) {
      return page(c, view(o, (e as Error).message), 400)
    }
  })
}
