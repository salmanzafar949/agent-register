import type { PropsWithChildren } from 'hono/jsx'
import type { Project } from '../projects'

const CSS = `
:root{--bg:#f3f5f8;--surface:#fff;--sunk:#e9edf2;--line:#d3dae3;--fg:#16202c;--muted:#5a6878;--accent:#1f5fbf;--accent-soft:#e2ecfb;--ok:#17764a;--ok-soft:#dff3e8;--warn:#96600a;--warn-soft:#fbeed3;--bad:#b3261e;--bad-soft:#fbe3e1;--idle-soft:#e6eaef}
@media (prefers-color-scheme:dark){:root{--bg:#10151c;--surface:#18202a;--sunk:#0c1016;--line:#2b3745;--fg:#e6ebf1;--muted:#96a3b3;--accent:#7fb0f5;--accent-soft:#1c2f4a;--ok:#6fd3a0;--ok-soft:#153526;--warn:#f0bd62;--warn-soft:#3a2c10;--bad:#f59089;--bad-soft:#43201d;--idle-soft:#232d3a;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
code,pre,.mono{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:.88em}
.top{display:flex;gap:6px 20px;align-items:center;flex-wrap:wrap;padding:10px 20px;background:var(--surface);border-bottom:1px solid var(--line)}
.brand{font-weight:700;color:var(--fg);white-space:nowrap}
.top nav{display:flex;gap:2px;flex-wrap:wrap;align-items:center}
.top nav a{padding:4px 10px;border-radius:6px;color:var(--muted);white-space:nowrap}
.top nav a:hover{background:var(--sunk);text-decoration:none;color:var(--fg)}
.top nav a[aria-current]{background:var(--accent-soft);color:var(--accent);font-weight:600}
.top nav a.project{color:var(--fg);font-weight:600}
.top nav .sep{color:var(--line);padding:0 4px}
.top form{margin-left:auto}
.top input{min-width:0;width:220px;max-width:100%}
main{max-width:1080px;margin:0 auto;padding:24px 20px 64px;display:flex;flex-direction:column;gap:18px}
h1{font-size:1.5rem;line-height:1.25;margin:0;overflow-wrap:anywhere}h2{font-size:1.05rem;margin:8px 0 0}
p{margin:0}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.row.end{align-items:flex-end}
.stack{display:flex;flex-direction:column;gap:10px;min-width:0}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:14px;display:flex;flex-direction:column;gap:8px;min-width:0}
.card .grow{flex:1}
.card.bad{border-color:var(--bad)}
.name{font-size:1.05rem;font-weight:600}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:10px}
.stat{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px 14px;display:flex;flex-direction:column;color:var(--fg);border-top:3px solid var(--line)}
a.stat:hover{text-decoration:none;border-color:var(--accent)}
.stat b{font-size:1.5rem;line-height:1.2;font-variant-numeric:tabular-nums}
.stat span{font-size:.8rem;color:var(--muted)}
.stat.ok{border-top-color:var(--ok)}.stat.warn{border-top-color:var(--warn)}.stat.bad{border-top-color:var(--bad)}.stat.live{border-top-color:var(--accent)}
.stat.zero b{color:var(--muted)}
.muted{color:var(--muted)}.small{font-size:.85rem}.wrap{overflow-wrap:anywhere}.nowrap{white-space:nowrap}
.chip{display:inline-block;font-size:.76rem;line-height:1.5;padding:1px 8px;border-radius:999px;background:var(--idle-soft);color:var(--muted);white-space:nowrap;font-weight:500}
.chip.ok{background:var(--ok-soft);color:var(--ok)}.chip.warn{background:var(--warn-soft);color:var(--warn)}.chip.bad{background:var(--bad-soft);color:var(--bad)}.chip.live{background:var(--accent-soft);color:var(--accent)}
a.chip:hover{text-decoration:none;box-shadow:0 0 0 1px currentColor}
a.chip[aria-current]{box-shadow:0 0 0 1.5px currentColor}
.chips{display:flex;gap:4px;flex-wrap:wrap}
.tablewrap{overflow-x:auto;background:var(--surface);border:1px solid var(--line);border-radius:8px}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line);vertical-align:top}
tr:last-child td{border-bottom:0}
tbody tr:hover td{background:color-mix(in srgb,var(--sunk) 45%,transparent)}
th{font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);background:var(--sunk);white-space:nowrap}
td.id,td .who{white-space:nowrap}
td.where{min-width:200px}
td.main{min-width:220px}
td.empty{color:var(--muted);padding:18px 12px}
input,select,textarea,button{font:inherit;color:inherit;background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:6px 10px}
input[type=text],input[type=search]{min-width:220px}
button,.btn{background:var(--accent);color:var(--surface);border-color:var(--accent);cursor:pointer;padding:6px 12px;border-radius:6px;display:inline-block;border-width:1px;border-style:solid}
button.ghost,.btn.ghost{background:transparent;color:var(--accent);border-color:var(--line)}
button.ghost:hover,.btn.ghost:hover{border-color:var(--accent);text-decoration:none}
label{display:flex;flex-direction:column;gap:4px;font-size:.85rem;color:var(--muted)}
label.check{flex-direction:row;align-items:center;gap:8px;color:var(--fg)}
label.grow{flex:1 1 260px}label.grow input{width:100%}
textarea{width:100%;min-height:360px;resize:vertical;line-height:1.5;color:var(--fg);font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:.88rem}
textarea.short{min-height:120px}
textarea[readonly]{background:var(--sunk)}
textarea:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.row>form{margin:0}
.push{margin-left:auto}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:14px}
.note{border-left:3px solid var(--warn);background:var(--warn-soft);padding:8px 12px;border-radius:0 6px 6px 0;overflow-wrap:anywhere}
.note.bad{border-color:var(--bad);background:var(--bad-soft)}
.split{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:20px;align-items:start}
.md{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:6px 18px;min-width:0;overflow-wrap:anywhere}
.md h1{font-size:1.25rem;margin:.8em 0 .4em}.md h2{font-size:1.05rem;margin:1em 0 .4em}.md h3{font-size:.98rem;margin:1em 0 .3em}
.md p,.md ul,.md ol,.md pre,.md table,.md blockquote{margin:.6em 0}
.md ul,.md ol{padding-left:1.4em}
.md blockquote{border-left:3px solid var(--line);padding-left:12px;color:var(--muted)}
.md table{border:1px solid var(--line);width:auto}
.md code{background:var(--sunk);padding:1px 4px;border-radius:4px}
.md pre code{background:none;padding:0}
.md pre,pre.raw{background:var(--sunk);padding:12px;border-radius:6px;overflow-x:auto;margin:0}
.md pre{margin:.6em 0}
pre.raw{border:1px solid var(--line);white-space:pre-wrap;overflow-wrap:anywhere}
dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 14px;margin:0}
dl.panel{align-content:start}
dt{color:var(--muted);font-size:.85rem;padding-top:1px}dd{margin:0;min-width:0;overflow-wrap:anywhere}
dd>div+div{margin-top:4px}
.shot{max-width:100%;height:auto;border:1px solid var(--line);border-radius:8px;background:var(--surface)}
ul.quiet{margin:0;padding-left:1.2em;color:var(--muted);font-size:.9rem}
.crumb{font-size:.85rem;color:var(--muted)}
main.wide{max-width:1640px}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.board{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(230px,1fr);gap:12px;align-items:start;overflow-x:auto;padding-bottom:6px}
.board-column{background:var(--sunk);border:1px solid var(--line);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:10px;min-width:0}
.board-column.is-drop-target{outline:2px solid var(--accent);outline-offset:-2px}
.board-column-head{display:flex;gap:8px;align-items:center;justify-content:space-between}
.board-column-head h2{margin:0;font-size:.8rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.board-cards{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.board-empty{color:var(--muted);font-size:.85rem;padding:6px 2px}
.board-card{background:var(--surface);border:1px solid var(--line);border-left:3px solid var(--line);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:6px;min-width:0}
.board-card.priority-high{border-left-color:var(--bad)}
.board-card.priority-low{border-left-color:var(--idle-soft)}
.board-card.is-blocked-by-parent{border-left-color:var(--warn)}
.board-card.is-dragging{opacity:.5}
.board-card[draggable=true]{cursor:grab}
.board-card-head{display:flex;gap:4px 8px;flex-wrap:wrap;align-items:baseline;font-size:.8rem}
.board-card-id{font-weight:600}
.board-card-parent{color:var(--muted)}
.board-card-title{font-weight:500;line-height:1.35;overflow-wrap:anywhere}
.board-card-badges{display:flex;gap:4px;flex-wrap:wrap}
.board-card-holder{font-size:.85rem;overflow-wrap:anywhere}
.board-card-move{display:flex;gap:6px;margin:0}
.board-card-move select{flex:1;min-width:0;padding:3px 6px;font-size:.85rem}
.board-card-move button{padding:3px 10px;font-size:.85rem}
.board-confirm{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:0}
.board-off{font-size:.9rem;color:var(--muted)}
.subtasks{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px}
.subtask-card{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:4px;min-width:0}
.subtask-card.is-inline{background:transparent;border-style:dashed}
.subtask-title{overflow-wrap:anywhere}
.timeline{list-style:none;margin:0;padding:0;background:var(--surface);border:1px solid var(--line);border-radius:8px}
.timeline-event{display:flex;gap:4px 12px;flex-wrap:wrap;align-items:baseline;padding:8px 12px;border-bottom:1px solid var(--line)}
.timeline-event:last-child{border-bottom:0}
.timeline-time{color:var(--muted);font-size:.8rem;white-space:nowrap}
.timeline-text{flex:1 1 240px;overflow-wrap:anywhere}
.timeline-actor{color:var(--muted);font-size:.85rem;overflow-wrap:anywhere}
.sprint-group,.sprint-backlog{display:flex;flex-direction:column;gap:10px}
.sprint-card{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:14px;display:flex;flex-direction:column;gap:8px;min-width:0}
.sprint-counts{display:flex;gap:4px;flex-wrap:wrap}
@media (max-width:760px){
.board{grid-auto-flow:row;grid-auto-columns:auto;grid-template-columns:minmax(0,1fr);overflow-x:visible}
.split{grid-template-columns:1fr}
.top{padding:10px 14px}.top form{margin-left:0;width:100%}.top input{width:100%}
main{padding:18px 14px 48px}
.opt{display:none}
th,td{padding:7px 9px}
td.main{min-width:160px}
input[type=text],input[type=search]{min-width:0;width:100%}
form.row label{flex:1 1 140px}
}
`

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
        <header class="top">
          <a class="brand" href="/">Agent Register</a>
          {project && (
            <nav aria-label="Project">
              <a href={`${base}/board`} class="project">{project.name}</a>
              <span class="sep" aria-hidden="true">/</span>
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
              <input type="search" name="q" value={query ?? ''} placeholder="Search this project" aria-label="Search this project" />
            </form>
          )}
        </header>
        <main class={wide ? 'wide' : undefined} data-live={live && project ? '' : undefined}>{children}</main>
      </body>
    </html>
  )
}

export type Tone = 'ok' | 'warn' | 'bad' | 'live'

/** `name` says what the chip is a badge for (`lock`, `priority`, `sprint`), as the class `badge-<name>`. */
export function Chip({ tone, name, children }: PropsWithChildren<{ tone?: Tone; name?: string }>) {
  return <span class={['chip', tone, name && `badge-${name}`].filter(Boolean).join(' ')}>{children}</span>
}

export function statusTone(status: string): Tone | undefined {
  if (status === 'done' || status === 'promoted') return 'ok'
  if (status === 'in progress' || status === 'in review' || status === 'active') return 'live'
  if (status === 'blocked') return 'warn'
  return undefined
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
