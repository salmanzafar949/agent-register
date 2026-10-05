import type { PropsWithChildren } from 'hono/jsx'
import type { Project } from '../projects'
import { Logo, SearchIcon } from './icons'
import { CSS } from './styles'

export type Section = 'board' | 'sprints' | 'overview' | 'tasks' | 'memory' | 'mistakes' | 'artifacts' | 'health' | 'search'

interface LayoutProps {
  title: string
  project?: Project
  /** The section of the project the page belongs to, marked in the navigation. */
  section?: Section
  /** Number of health warnings, shown beside the Health link. */
  warnings?: number
  /** The text in the search box. */
  query?: string
  /** Use the full width of the window: for the board. */
  wide?: boolean
  /**
   * The page shows the register as it is and can be fetched again at its own
   * address, so the script may replace its content when the project changes.
   */
  live?: boolean
}

/** The one script the pages load. It is served by the app; the content security policy allows no other. */
export const SCRIPT_PATH = '/static/board.js'


export function Layout({ title, project, section, warnings, query, wide, live, children }: PropsWithChildren<LayoutProps>) {
  const base = project ? `/p/${encodeURIComponent(project.id)}` : ''
  const link = (to: Section, href: string, label: string) => (
    <a href={href} aria-current={section === to ? 'page' : undefined}>{label}</a>
  )
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title} · Agent Register</title>
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
        <script src={SCRIPT_PATH} defer></script>
      </head>
      <body data-events={project ? `${base}/events` : undefined}>
        <a class="skip" href="#main">Skip to content</a>
        <header class={project ? 'top has-project' : 'top'}>
          <a class="brand" href="/"><Logo /><span class="brand-name">Agent Register</span></a>
          {project && <a href={`${base}/board`} class="project">{project.name}</a>}
          {project && (
            <nav aria-label="Project">
              {link('board', `${base}/board`, 'Board')}
              {link('sprints', `${base}/sprints`, 'Sprints')}
              {link('tasks', `${base}/tasks`, 'Tasks')}
              {link('memory', `${base}/memory`, 'Memory')}
              {link('mistakes', `${base}/mistakes`, 'Mistakes')}
              {link('artifacts', `${base}/artifacts`, 'Artifacts')}
              <a href={`${base}/health`} aria-current={section === 'health' ? 'page' : undefined}>
                Health{warnings ? <> <Chip tone="warn">{warnings}</Chip></> : null}
              </a>
              {link('overview', base, 'Overview')}
            </nav>
          )}
          {project && (
            <form method="get" action={`${base}/search`} role="search">
              <span class="search-icon"><SearchIcon /></span>
              <input type="search" name="q" value={query ?? ''} placeholder="Search" aria-label="Search this project" />
            </form>
          )}
        </header>
        <main id="main" class={wide ? 'wide' : undefined} data-live={live && project ? '' : undefined}>{children}</main>
      </body>
    </html>
  )
}

export type Tone = 'ok' | 'warn' | 'bad' | 'live'

/**
 * `name` says what the chip is a badge for (`lock`, `priority`, `sprint`), as the class `badge-<name>`.
 * `stage` is a task status: it gives the chip that stage's colour and dot.
 */
export function Chip({ tone, name, stage, children }: PropsWithChildren<{ tone?: Tone; name?: string; stage?: string }>) {
  return <span class={['chip', tone, name && `badge-${name}`].filter(Boolean).join(' ')} data-stage={stage || undefined}>{children}</span>
}

export function statusTone(status: string): Tone | undefined {
  if (status === 'done' || status === 'promoted') return 'ok'
  if (status === 'in progress' || status === 'in review' || status === 'active') return 'live'
  if (status === 'blocked') return 'warn'
  return undefined
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
