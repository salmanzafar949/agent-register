import type { Child, PropsWithChildren } from 'hono/jsx'
import { type Opened, currentPath } from './context'
import { SearchIcon } from './icons'
import { type Section, Sidebar } from './nav'
import { CSS } from './styles'

export type { Section }

const SECTION_NAMES: Record<Section, string> = {
  board: 'Board', sprints: 'Sprints', overview: 'Overview', tasks: 'Tasks', memory: 'Memory', mistakes: 'Mistakes', learnings: 'Learnings',
  artifacts: 'Artifacts', health: 'Health', webhooks: 'Webhooks', search: 'Search',
}

interface LayoutProps {
  title: string
  /** The open project, with its register. Without one the sidebar offers the project list only. */
  o?: Opened
  /** The section of the project the page belongs to, marked in the navigation. */
  section?: Section
  /** The text in the search box. */
  query?: string
  /** Use the full width of the window: for the board. */
  wide?: boolean
  /**
   * The page shows the register as it is and can be fetched again at its own
   * address, so the script may replace its content when the project changes.
   */
  live?: boolean
  /** The page's main action, a button or link, shown in the top bar. */
  action?: Child
  /** What the top bar says on a page with no project, in place of the project and section. */
  crumb?: string
  /** The time, for the counts in the sidebar. */
  now?: Date
  /** The address is the project list, which the switcher marks. */
  onList?: boolean
  /** No navigation: a page for someone who is not signed in. */
  bare?: boolean
}

/** The one script the pages load. It is served by the app; the content security policy allows no other. */
export const SCRIPT_PATH = '/static/board.js'

export function Layout({ title, o, section, query, wide, live, action, crumb, now, onList, bare, children }: PropsWithChildren<LayoutProps>) {
  const base = o ? `/p/${encodeURIComponent(o.project.id)}` : ''
  const when = o?.now ?? now ?? new Date()
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title} · Agent Register</title>
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
        <script src={SCRIPT_PATH} defer></script>
      </head>
      <body data-events={o ? `${base}/events` : undefined}>
        {bare ? <main id="main" class="bare">{children}</main> : <>
        <a class="skip" href="#main">Skip to content</a>
        <div class="shell">
          <Sidebar o={o} section={section} now={when} path={currentPath()} onList={Boolean(onList)} />
          <div class="content">
            {(o || crumb || action) && (
              <div class="topbar">
                <p class="tb-path">{o ? <>{o.project.name} / <b>{section ? SECTION_NAMES[section] : title}</b></> : <b>{crumb}</b>}</p>
                {o && (
                  <form method="get" action={`${base}/search`} role="search">
                    <span class="search-icon"><SearchIcon /></span>
                    <input type="search" name="q" value={query ?? ''} placeholder="Search this project" aria-label="Search this project" />
                  </form>
                )}
                {action && <div class="tb-action">{action}</div>}
              </div>
            )}
            <main id="main" class={wide ? 'wide' : undefined} data-live={live && o ? '' : undefined}>{children}</main>
          </div>
        </div>
        </>}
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

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} kB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
