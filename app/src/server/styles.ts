// The one style block every page carries. System fonts only, no images, no files from elsewhere.
//
// Colour comes from tokens on :root, and the dark scheme sets its own (it is not the light one
// inverted). A stage has three: a strong colour for dots and rails, a tint for backgrounds and a
// text colour that is readable on that tint. `[data-stage]` and the tone classes pick a stage's
// three into --s, --s-bg and --s-fg, and everything that carries stage identity reads those.
export const CSS = `
:root{color-scheme:light;
--bg:#eceff3;--surface:#fff;--lane:#e2e7ee;--line:#d2d9e2;--line-soft:#e3e8ee;--line-strong:#a9b4c2;
--fg:#16202b;--fg-2:#36414e;--muted:#566275;
--accent:#1c53c0;--accent-bg:#e1eafa;--ink:#16202b;--on-ink:#fff;
--shadow:0 1px 2px rgba(22,32,43,.07);--shadow-up:0 8px 24px rgba(22,32,43,.14);
--c-open:#6a7688;--c-open-bg:#e5e9ef;--c-open-fg:#414d60;
--c-progress:#2d6de0;--c-progress-bg:#dbe7fc;--c-progress-fg:#18459f;
--c-review:#7954d3;--c-review-bg:#e8e1fb;--c-review-fg:#52379f;
--c-blocked:#d25d1c;--c-blocked-bg:#fbe4d6;--c-blocked-fg:#923b0a;
--c-done:#2a9764;--c-done-bg:#d8f0e4;--c-done-fg:#14664a;
--c-dropped:#988f85;--c-dropped-bg:#e9e6e2;--c-dropped-fg:#5d564e;
--c-bad:#c6322c;--c-bad-bg:#fbe1df;--c-bad-fg:#9a201b}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;
--bg:#0b0f14;--surface:#171e27;--lane:#10161d;--line:#27313e;--line-soft:#202a36;--line-strong:#46546a;
--fg:#e5eaf1;--fg-2:#c4cdd9;--muted:#92a0b3;
--accent:#86b4ff;--accent-bg:#172a49;--ink:#e5eaf1;--on-ink:#0b0f14;
--shadow:0 0 0 rgba(0,0,0,0);--shadow-up:0 10px 28px rgba(0,0,0,.55);
--c-open:#8695aa;--c-open-bg:#1e2733;--c-open-fg:#aab6c6;
--c-progress:#5e9bff;--c-progress-bg:#172b4d;--c-progress-fg:#94bcff;
--c-review:#a58cf2;--c-review-bg:#271f47;--c-review-fg:#c3b3f8;
--c-blocked:#f0894a;--c-blocked-bg:#3b2214;--c-blocked-fg:#f6aa7d;
--c-done:#4cc58b;--c-done-bg:#11301f;--c-done-fg:#7fdcae;
--c-dropped:#9b9288;--c-dropped-bg:#25221f;--c-dropped-fg:#b3aba1;
--c-bad:#f0645d;--c-bad-bg:#3d1b1a;--c-bad-fg:#ff9d97}}
.live{--s:var(--c-progress);--s-bg:var(--c-progress-bg);--s-fg:var(--c-progress-fg)}
.ok{--s:var(--c-done);--s-bg:var(--c-done-bg);--s-fg:var(--c-done-fg)}
.warn{--s:var(--c-blocked);--s-bg:var(--c-blocked-bg);--s-fg:var(--c-blocked-fg)}
.bad{--s:var(--c-bad);--s-bg:var(--c-bad-bg);--s-fg:var(--c-bad-fg)}
[data-stage=open]{--s:var(--c-open);--s-bg:var(--c-open-bg);--s-fg:var(--c-open-fg)}
[data-stage="in progress"]{--s:var(--c-progress);--s-bg:var(--c-progress-bg);--s-fg:var(--c-progress-fg)}
[data-stage="in review"]{--s:var(--c-review);--s-bg:var(--c-review-bg);--s-fg:var(--c-review-fg)}
[data-stage=blocked]{--s:var(--c-blocked);--s-bg:var(--c-blocked-bg);--s-fg:var(--c-blocked-fg)}
[data-stage=done]{--s:var(--c-done);--s-bg:var(--c-done-bg);--s-fg:var(--c-done-fg)}
[data-stage=dropped]{--s:var(--c-dropped);--s-bg:var(--c-dropped-bg);--s-fg:var(--c-dropped-fg)}

*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 "Avenir Next","Segoe UI Variable Text","Segoe UI",Seravek,"Gill Sans Nova",Ubuntu,Calibri,"DejaVu Sans",system-ui,sans-serif;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
a{color:var(--accent);text-decoration:none;text-underline-offset:3px}a:hover{text-decoration:underline}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
code,pre,.mono{font-family:ui-monospace,"SF Mono","Cascadia Code","Roboto Mono",Menlo,Consolas,monospace;font-size:.86em}
.skip{position:absolute;left:12px;top:-60px;background:var(--ink);color:var(--on-ink);padding:8px 14px;border-radius:8px;z-index:50}.skip:focus{top:10px;text-decoration:none}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.icon{flex:none;vertical-align:-3px}

.top{display:grid;grid-template-columns:auto auto minmax(0,1fr) auto;grid-template-areas:"brand project nav search";align-items:center;column-gap:20px;padding:0 24px;min-height:56px;background:var(--surface);border-bottom:1px solid var(--line)}
.brand{grid-area:brand;display:flex;align-items:center;gap:9px;font-weight:700;font-size:1rem;letter-spacing:-.01em;color:var(--fg);white-space:nowrap}
.brand:hover{text-decoration:none}
.logo-tile{fill:var(--ink)}.logo-row{fill:var(--on-ink)}.logo-row-a{opacity:1}.logo-row-b{opacity:.7}.logo-row-c{opacity:.45}
.top nav{grid-area:nav;display:flex;align-items:stretch;gap:2px;height:56px;min-width:0;overflow-x:auto;scrollbar-width:none}
.top nav::-webkit-scrollbar{display:none}
.top nav a{display:flex;align-items:center;gap:6px;padding:0 12px;color:var(--muted);font-weight:500;white-space:nowrap;border-bottom:2px solid transparent;margin-bottom:-1px}
.top nav a:hover{color:var(--fg);text-decoration:none}
.top nav a[aria-current]{color:var(--fg);border-bottom-color:var(--ink);font-weight:600}
.top .project{grid-area:project;color:var(--fg);font-weight:650;white-space:nowrap;padding:5px 0 5px 20px;border-left:1px solid var(--line);margin-right:-4px;overflow:hidden;text-overflow:ellipsis;max-width:22ch}
.top .project:hover{text-decoration:none;color:var(--accent)}
.top form{grid-area:search;position:relative;margin:0}
.top .search-icon{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--muted);pointer-events:none;display:flex}
.top input{width:220px;max-width:100%;padding-left:32px;min-height:36px;background:var(--bg);border-color:transparent}
.top input:hover{border-color:var(--line)}
.top input:focus{background:var(--surface)}

main{max-width:1120px;margin:0 auto;padding:28px 24px 72px;display:flex;flex-direction:column;gap:20px}
main.wide{max-width:1760px}
h1{font-size:1.75rem;line-height:1.2;letter-spacing:-.022em;font-weight:700;margin:0;overflow-wrap:anywhere}
h2{font-size:1.02rem;font-weight:650;letter-spacing:-.005em;margin:10px 0 -6px}
h3{font-size:.95rem;margin:0}
p{margin:0}
.head{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.head h1{min-width:0}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.row.end{align-items:flex-end}
.stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.push{margin-left:auto}
.crumb{font-size:.84rem;color:var(--muted);display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:-8px}
.crumb a{color:var(--muted)}.crumb a:hover{color:var(--fg)}
.muted{color:var(--muted)}.small{font-size:.85rem}.wrap{overflow-wrap:anywhere}.nowrap{white-space:nowrap}
.lede{color:var(--muted);max-width:68ch}

button,.btn,input,select,textarea{font:inherit;color:inherit}
input,select,textarea{background:var(--surface);border:1px solid var(--line-strong);border-radius:8px;padding:7px 11px;min-height:38px;max-width:100%}
input::placeholder{color:var(--muted);opacity:.85}
input[type=text],input[type=search],input[type=date]{min-width:0}
input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--accent);outline-offset:1px;border-color:var(--accent)}
select{appearance:none;-webkit-appearance:none;padding-right:32px;background-image:linear-gradient(45deg,transparent 50%,var(--muted) 50%),linear-gradient(135deg,var(--muted) 50%,transparent 50%);background-position:calc(100% - 17px) 52%,calc(100% - 12px) 52%;background-size:5px 5px,5px 5px;background-repeat:no-repeat;cursor:pointer}
button,.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:38px;padding:7px 15px;border-radius:8px;border:1px solid var(--ink);background:var(--ink);color:var(--on-ink);font-weight:600;cursor:pointer;white-space:nowrap}
button:hover,.btn:hover{text-decoration:none;filter:brightness(1.18)}
button:active,.btn:active{transform:translateY(1px)}
button.ghost,.btn.ghost{background:transparent;color:var(--fg);border-color:var(--line-strong);font-weight:550}
button.ghost:hover,.btn.ghost:hover{filter:none;background:var(--surface);border-color:var(--fg-2)}
button.small{min-height:32px;padding:4px 11px}
label{display:flex;flex-direction:column;gap:5px;font-size:.84rem;font-weight:550;color:var(--fg-2)}
label.check{flex-direction:row;align-items:center;gap:9px;font-weight:450;color:var(--fg)}
label.check input{width:18px;height:18px;min-height:0;accent-color:var(--ink)}
label.grow{flex:1 1 260px}label.grow input{width:100%}
textarea{width:100%;min-height:380px;resize:vertical;line-height:1.55;font-family:ui-monospace,"SF Mono","Cascadia Code",Menlo,Consolas,monospace;font-size:.88rem;font-weight:400}
textarea.short{min-height:130px}
textarea[readonly]{background:var(--lane)}
.row>form{margin:0}
form.stack{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:20px;gap:16px}

.chip{display:inline-flex;align-items:center;gap:6px;font-size:.76rem;line-height:1.45;padding:1px 9px;border-radius:999px;background:var(--s-bg,var(--c-open-bg));color:var(--s-fg,var(--muted));white-space:nowrap;font-weight:600}
.chip[data-stage]::before,.badge-lock::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--s);flex:none}
.badge-lock.live::before{animation:beat 2.4s ease-out infinite}
.badge-lock.warn::before{background:transparent;box-shadow:inset 0 0 0 1.5px var(--s)}
@keyframes beat{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--s) 55%,transparent)}70%,100%{box-shadow:0 0 0 6px transparent}}
a.chip:hover{text-decoration:none;box-shadow:0 0 0 1px currentColor}
a.chip[aria-current]{box-shadow:0 0 0 1.5px currentColor}
.chips{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.badge-count{background:var(--lane);color:var(--fg-2);font-variant-numeric:tabular-nums}
.badge-tag{background:transparent;color:var(--muted);box-shadow:inset 0 0 0 1px var(--line);font-weight:500}
.badge-sprint{background:var(--accent-bg);color:var(--accent);font-weight:600}
.badge-priority{gap:4px}
.badge-priority.bad::before{content:"";width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-bottom:6px solid currentColor}

.panel{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px 18px}
.note{border:1px solid color-mix(in srgb,var(--s) 35%,transparent);border-left:4px solid var(--s);background:var(--s-bg);color:var(--fg);padding:10px 14px;border-radius:8px;overflow-wrap:anywhere}
.note strong{color:var(--s-fg)}
.note{--s:var(--c-blocked);--s-bg:var(--c-blocked-bg);--s-fg:var(--c-blocked-fg)}
.note.bad{--s:var(--c-bad);--s-bg:var(--c-bad-bg);--s-fg:var(--c-bad-fg)}
.empty-state{border:1.5px dashed var(--line-strong);border-radius:14px;padding:36px 20px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px;color:var(--muted)}
.empty-state strong{color:var(--fg);font-size:1.05rem}
.empty-state p{max-width:52ch}
.error-page{max-width:520px;margin:48px auto 0;width:100%}
.error-code{font-size:3.4rem;line-height:1;font-weight:800;letter-spacing:-.04em;color:var(--line-strong)}

.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.card:hover{border-color:var(--line-strong)}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:10px;min-width:0;box-shadow:var(--shadow)}
.card.bad{border-color:var(--c-bad)}
.card .grow{flex:1}
.name{font-size:1.12rem;font-weight:650;letter-spacing:-.01em}
.card .name a{color:var(--fg)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}
.stat{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;color:var(--fg);position:relative;box-shadow:var(--shadow)}
.stat::before{content:"";position:absolute;left:14px;top:14px;width:8px;height:8px;border-radius:50%;background:var(--s,var(--line-strong))}
.stat b{font-size:1.65rem;line-height:1.15;font-variant-numeric:tabular-nums;letter-spacing:-.02em;margin-top:14px}
.stat span{font-size:.82rem;color:var(--muted)}
a.stat:hover{text-decoration:none;border-color:var(--fg-2)}
.stat.zero b{color:var(--muted);font-weight:500}
.ticks{display:flex;gap:2px;flex-wrap:wrap}
.tick{width:9px;height:22px;border-radius:2px;background:var(--s)}
.legend{display:flex;gap:6px 16px;flex-wrap:wrap;font-size:.82rem;color:var(--muted)}
.legend span::before{content:"";display:inline-block;width:8px;height:8px;border-radius:2px;background:var(--s);margin-right:6px}

.tablewrap{overflow-x:auto;background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow)}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--line-soft);vertical-align:top}
tr:last-child td{border-bottom:0}
tbody tr:hover td{background:color-mix(in srgb,var(--lane) 55%,transparent)}
th{font-size:.8rem;font-weight:600;color:var(--muted);background:color-mix(in srgb,var(--lane) 55%,var(--surface));white-space:nowrap;border-bottom:1px solid var(--line)}
td.id,td .who{white-space:nowrap}
td.id a{color:var(--fg-2)}
td.where{min-width:200px}
td.main{min-width:220px}
td.empty{color:var(--muted);padding:26px 14px;text-align:center}

.md{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:8px 22px;min-width:0;overflow-wrap:anywhere;line-height:1.6;max-width:78ch}
.md h1{font-size:1.25rem;margin:1em 0 .4em}.md h2{font-size:1.1rem;margin:1.2em 0 .4em}.md h3{font-size:1rem;margin:1.1em 0 .3em}
.md p,.md ul,.md ol,.md pre,.md table,.md blockquote{margin:.7em 0}
.md ul,.md ol{padding-left:1.4em}
.md li+li{margin-top:.2em}
.md blockquote{border-left:3px solid var(--line-strong);padding-left:14px;color:var(--muted);margin-left:0}
.md table{border:1px solid var(--line);width:auto;border-radius:8px}
.md code{background:var(--lane);padding:1px 5px;border-radius:5px}
.md pre code{background:none;padding:0}
.md pre,pre.raw{background:var(--lane);padding:14px;border-radius:10px;overflow-x:auto}
.md a{text-decoration:underline}
pre.raw{border:1px solid var(--line);white-space:pre-wrap;overflow-wrap:anywhere;margin:0}
.md.goal{max-width:none}
.split{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:24px;align-items:start}
.split>aside,.split>dl{position:sticky;top:16px}
dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px 16px;margin:0}
dl.panel{align-content:start;padding:18px}
dt{color:var(--muted);font-size:.84rem;padding-top:2px}dd{margin:0;min-width:0;overflow-wrap:anywhere}
dd>div+div{margin-top:6px}
.shot{max-width:100%;height:auto;border:1px solid var(--line);border-radius:12px;background:var(--surface)}
ul.quiet{margin:0;padding-left:1.2em;color:var(--muted);font-size:.9rem}

.actions{gap:8px}
.actions form{display:flex;gap:10px;align-items:center;flex-wrap:wrap}

.board{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-items:start}
.board-jump{display:none}
.board-column{background:color-mix(in srgb,var(--s) 5%,var(--lane));border-radius:14px;padding:0 9px 10px;display:flex;flex-direction:column;gap:9px;min-width:0;overflow:clip;position:relative;scroll-margin-top:60px}
.board-column::before{content:"";position:absolute;left:0;right:0;top:0;height:3px;background:var(--s)}
.board-column.is-drop-target{outline:2px solid var(--accent);outline-offset:-2px;background:color-mix(in srgb,var(--accent) 12%,var(--lane))}
.is-dragging-card .board-column:not(.is-drop-target){outline:2px dashed var(--line-strong);outline-offset:-2px}
.board-column-head{display:flex;gap:8px;align-items:center;position:sticky;top:0;z-index:2;background:inherit;padding:14px 3px 8px;border-radius:14px 14px 0 0}
.board-column-head::before{content:"";width:9px;height:9px;border-radius:50%;background:var(--s);flex:none}
.board-column-head h2{margin:0;font-size:.95rem;font-weight:650;flex:1}
.board-cards{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:9px}
.board-empty{border:1.5px dashed var(--line-strong);border-radius:10px;padding:18px 10px;text-align:center;color:var(--muted);font-size:.85rem}
.board-card{position:relative;background:var(--surface);border:1px solid var(--line);border-radius:11px;padding:11px 12px 6px 14px;display:flex;flex-direction:column;gap:8px;min-width:0;box-shadow:var(--shadow);overflow:hidden}
.board-card::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:transparent}
.board-card.priority-high::before{background:var(--c-bad)}
.board-card.priority-low::before{background:var(--line-strong);opacity:.6}
.board-card.is-blocked-by-parent::before{background:var(--c-blocked);background-image:repeating-linear-gradient(135deg,transparent 0 4px,rgba(255,255,255,.35) 4px 8px)}
.board-card.is-dragging{opacity:.45}
.board-card[draggable=true]{cursor:grab}
.board-card[draggable=true]:active{cursor:grabbing}
.board-card:hover{border-color:var(--line-strong)}
.board-card.is-fresh{animation:fresh 2.4s ease-out}
@keyframes fresh{0%,18%{box-shadow:0 0 0 3px var(--accent),var(--shadow-up)}100%{box-shadow:var(--shadow)}}
.board-card-head{display:flex;gap:2px 8px;flex-wrap:wrap;align-items:center;font-size:.74rem;color:var(--muted);min-width:0}
.board-card-id{color:var(--muted);font-weight:500}
a.board-card-id:hover{color:var(--fg)}
.board-card-parent{display:inline-flex;align-items:center;gap:3px}
.board-card-parent a{color:var(--muted)}
.board-card-head .chip{margin-left:auto}
.board-card-title{font-size:.95rem;font-weight:600;line-height:1.32;letter-spacing:-.006em;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;line-clamp:4;overflow:hidden}
.board-card-title a{color:var(--fg)}
.board-card-title a:hover{text-decoration:underline}
.board-card-badges{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.board-card-badges:empty{display:none}
.board-card-progress{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.segs{display:flex;gap:2px;flex:0 1 110px;min-width:48px}
.seg{flex:1 1 0;max-width:20px;height:6px;border-radius:2px;background:var(--line)}
.seg.done{background:var(--c-done)}.seg.blocked{background:var(--c-blocked)}
.board-card-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:2px 8px;border-top:1px solid var(--line-soft);margin:0 -12px 0 -14px;padding:3px 8px 3px 14px;min-height:38px}
.board-card-holder{display:flex;align-items:center;gap:6px;font-size:.8rem;min-width:0;flex-wrap:wrap;color:var(--muted)}
.board-card-holder .who{font-weight:600;color:var(--fg-2);overflow-wrap:anywhere}
.board-card-moves{margin-left:auto}
.board-card-moves summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:2px;min-height:30px;padding:2px 8px 2px 9px;border-radius:7px;font-size:.8rem;font-weight:600;color:var(--muted);user-select:none}
.board-card-moves summary::-webkit-details-marker{display:none}
.board-card-moves summary:hover{background:var(--lane);color:var(--fg)}
.board-card-moves .chevron{transition:transform .15s}
.board-card-moves[open] .chevron{transform:rotate(90deg)}
.board-card-moves[open]{flex:1 1 100%}
.board-card-move{display:flex;gap:6px;margin:0;padding:2px 0 8px}
.board-card-move select{flex:1;min-width:0;min-height:34px;padding:4px 30px 4px 9px;font-size:.88rem}
.board-card-move button{min-height:34px;padding:4px 13px;font-size:.88rem}
.board-confirm{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:0}
.board-off{font-size:.9rem;color:var(--muted)}
.board-filters{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.board-filters label{flex-direction:row;align-items:center;gap:7px;font-weight:500;color:var(--muted)}
.board-filters select{min-height:34px;padding:3px 30px 3px 10px;font-size:.88rem;color:var(--fg);border-color:var(--line)}
.board-filters select:has(option:checked:not([value=""])){border-color:var(--accent);background-color:var(--accent-bg);color:var(--accent);font-weight:600}
.board-filters button{min-height:34px;padding:3px 13px}

.subtasks{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}
.subtask-card{position:relative;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px 12px 10px 15px;display:flex;flex-direction:column;gap:5px;min-width:0;overflow:hidden;box-shadow:var(--shadow)}
.subtask-card::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--s,var(--line))}
.subtask-card.is-inline{background:transparent;border-style:dashed;box-shadow:none}
.subtask-title{overflow-wrap:anywhere;font-weight:600;line-height:1.3}
.subtask-card .mono{color:var(--muted)}

.timeline{list-style:none;margin:0;padding:6px 0 0}
.timeline-event{--tl:var(--line-strong);position:relative;display:flex;flex-wrap:wrap;gap:0 12px;padding:0 0 20px 28px}
.timeline-event::before{content:"";position:absolute;left:3px;top:5px;width:11px;height:11px;border-radius:50%;background:var(--bg);box-shadow:inset 0 0 0 2.5px var(--tl)}
.timeline-event::after{content:"";position:absolute;left:8px;top:19px;bottom:-1px;width:2px;background:var(--line)}
.timeline-event:last-child{padding-bottom:4px}.timeline-event:last-child::after{display:none}
.timeline-event[data-type=created]{--tl:var(--c-done)}
.timeline-event[data-type=claimed]{--tl:var(--c-progress)}
.timeline-event[data-type=released]{--tl:var(--c-open)}
.timeline-event[data-type=changed]{--tl:var(--c-review)}
.timeline-event[data-type=mistake]{--tl:var(--c-bad)}
.timeline-event[data-type=sprint],.timeline-event[data-type=child]{--tl:var(--c-blocked)}
.timeline-text{order:1;flex:1 0 100%;font-weight:550;overflow-wrap:anywhere}
.timeline-time{order:2;color:var(--muted);font-size:.8rem;white-space:nowrap}
.timeline-actor{order:3;color:var(--muted);font-size:.8rem;overflow-wrap:anywhere}

.sprint-group,.sprint-backlog{display:flex;flex-direction:column;gap:10px}
.sprint-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px 18px;display:flex;flex-direction:column;gap:10px;min-width:0;box-shadow:var(--shadow)}
.sprint-card[data-status=active]{border-color:var(--c-progress);box-shadow:0 0 0 1px var(--c-progress),var(--shadow)}
.sprint-card .name{color:var(--fg)}
.sprint-counts{display:flex;gap:5px;flex-wrap:wrap}

@media (min-width:560px){.board{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (min-width:860px){.board{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (min-width:1240px){.board{grid-template-columns:repeat(5,minmax(0,1fr))}.board[data-columns="6"]{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (min-width:1600px){.board[data-columns="6"]{grid-template-columns:repeat(6,minmax(0,1fr))}}
@media (max-width:1100px){
.top{grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"brand project search" "nav nav nav";padding:8px 16px 0;row-gap:2px}
.top nav{height:44px}
}
@media (max-width:900px){.split{grid-template-columns:minmax(0,1fr)}.split>aside,.split>dl{position:static}}
@media (max-width:820px){
.top nav{flex-wrap:wrap;height:auto;overflow:visible;gap:2px;padding:4px 0 8px;margin:0 -4px}
.top nav a{border-bottom:0;margin:0;padding:4px 10px;border-radius:999px;min-height:32px;font-size:.92rem}
.top nav a[aria-current]{background:var(--ink);color:var(--on-ink)}
}
@media (max-width:640px){
main{padding:20px 16px 56px;gap:16px}
h1{font-size:1.5rem}
.top{column-gap:10px}
.top input{width:136px}
.top.has-project .brand-name{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.top .project{padding-left:14px}
.opt{display:none}
th,td{padding:9px 10px}
td.main{min-width:160px}
input[type=text],input[type=search]{width:100%}
form.row label{flex:1 1 140px}
form.stack{padding:16px;border-radius:12px}
.board-jump{display:flex;gap:6px;overflow-x:auto;position:sticky;top:0;z-index:6;background:var(--bg);padding:8px 0;margin:-8px 0 0;scrollbar-width:none}
.board-jump a{display:inline-flex;align-items:center;gap:7px;padding:5px 11px;border-radius:999px;background:var(--surface);border:1px solid var(--line);color:var(--fg);font-weight:600;font-size:.84rem;white-space:nowrap;min-height:34px}
.board-jump a::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--s)}
.board-jump a:hover{text-decoration:none;border-color:var(--fg-2)}
.board-jump span{color:var(--muted);font-weight:500}
.board-filters{display:grid;grid-template-columns:1fr 1fr;align-items:end}
.board-filters label{flex-direction:column;align-items:stretch;gap:3px;font-size:.78rem}
.board-filters select{width:100%;min-width:0}
.cards{grid-template-columns:minmax(0,1fr)}
}
@media (max-width:640px){
label select,label input[type=text],label input[type=date],label input[type=search]{width:100%}
.row.end>label{flex:1 1 100%}
.rowcards thead{display:none}
.rowcards,.rowcards tbody{display:block}
.rowcards tr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 10px;padding:12px 14px;border-bottom:1px solid var(--line-soft)}
.rowcards tr:last-child{border-bottom:0}
.rowcards td{display:block;padding:0;border:0;min-width:0}
.rowcards td:nth-child(1){grid-area:1/1}
.rowcards td:nth-child(3){grid-area:1/2;justify-self:end}
.rowcards td:nth-child(2){grid-area:2/1/3/3;font-weight:550}
.rowcards td:nth-child(4){grid-area:3/1/4/3;font-size:.85rem;color:var(--muted)}
.rowcards td.empty{grid-area:1/1/2/3;text-align:left}
.rowcards td.main{min-width:0}
.stacked thead{display:none}
.stacked,.stacked tbody{display:block}
.stacked tr{display:block;padding:11px 14px;border-bottom:1px solid var(--line-soft)}
.stacked tr:last-child{border-bottom:0}
.stacked td{display:block;padding:0;border:0;min-width:0}
.stacked td+td{margin-top:3px}
.stacked td.opt{display:block;font-size:.85rem;color:var(--muted)}
.stacked td.opt:empty{display:none}
}
@media (pointer:coarse){
button,.btn,input,select{min-height:44px}
.board-card-moves summary{min-height:44px}
.board-card-move select,.board-card-move button,.board-filters select,.board-filters button,.top input{min-height:44px}
.top nav a{min-height:44px}
}
@media (prefers-reduced-motion:reduce){
*,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}
.board-card.is-fresh{outline:3px solid var(--accent);outline-offset:-1px}
}
`
