// The one style block every page carries. System fonts only, no images, no files from elsewhere.
//
// The look is "Workbench": a soft cool page with white cards, teal as the main colour, orange for what
// needs attention, and a deep-teal sidebar. Colour comes from tokens on :root; the dark scheme sets its
// own (deep teal-black, not the light one inverted). A stage has one colour, --stage, set by
// `[data-stage]`: it is the left rail of a card, the dot in a column heading and the dot in a status chip.
// Chips are a soft teal tint; `.warn`, `.bad`, `.ok` and `.live` change the tint where the colour says something.
export const CSS = `
:root{color-scheme:light;
--bg:#fff;--surface:#fff;--col:#f1f2f4;--sub:#f7f8f9;--line:#dfe1e6;--line-soft:#ebecf0;--line-input:#8590a2;
--fg:#172b4d;--fg-2:#44546f;--muted:#5e6c84;
--accent:#0c66e4;--accent-dot:#1d7afc;--accent-hover:#0055cc;--on-accent:#fff;--focus:#0c66e4;--accent-bg:#e9f2ff;--accent-fg:#0055cc;
--chip:#f1f2f4;--chip-fg:#44546f;
--side-bg:#f7f8f9;--side-fg:#44546f;--side-muted:#5e6c84;--side-line:#dfe1e6;--side-hover:#ebecf0;--side-on:#e9f2ff;--side-on-fg:#0055cc;--side-strong:#172b4d;--side-focus:#0c66e4;--side-panel:#fff;
--brand-mark:#0c66e4;
--shadow:0 1px 1px rgba(9,30,66,.12);--shadow-up:0 8px 24px rgba(9,30,66,.16);
--c-open:#738095;--c-progress:#1d7afc;--c-review:#8270db;--c-blocked:#d35a04;--c-done:#1c8f5e;--c-dropped:#b3b9c4;
--ok:#1f845a;--ok-bg:#dcfff1;--ok-fg:#216e4e;
--warn:#d35a04;--warn-bg:#fff3eb;--warn-fg:#a54800;
--bad:#c9372c;--bad-bg:#ffeceb;--bad-fg:#ae2e24;
--hi-bg:#ffeceb;--hi-fg:#ae2e24}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;
--bg:#101114;--surface:#1b1c20;--col:#15161a;--sub:#17181c;--line:#2c2e35;--line-soft:#23252b;--line-input:#6f7685;
--fg:#e6e7ea;--fg-2:#c2c5cc;--muted:#9a9fab;
--accent:#579dff;--accent-dot:#579dff;--accent-hover:#85b8ff;--on-accent:#0b1220;--focus:#85b8ff;--accent-bg:#1c2b41;--accent-fg:#9cc4ff;
--chip:#26282e;--chip-fg:#c2c5cc;
--side-bg:#0b0c0e;--side-fg:#c2c5cc;--side-muted:#9299a6;--side-line:#23252b;--side-hover:#17181c;--side-on:#1c2b41;--side-on-fg:#9cc4ff;--side-strong:#f1f2f4;--side-focus:#85b8ff;--side-panel:#17181c;
--brand-mark:#579dff;
--shadow:0 0 0 rgba(0,0,0,0);--shadow-up:0 10px 28px rgba(0,0,0,.6);
--c-open:#8d93a0;--c-progress:#579dff;--c-review:#9f8fef;--c-blocked:#f5a04c;--c-done:#4bce97;--c-dropped:#6f7685;
--ok:#4bce97;--ok-bg:#16332a;--ok-fg:#7ee2b8;
--warn:#f5a04c;--warn-bg:#3a2413;--warn-fg:#fec195;
--bad:#f87168;--bad-bg:#42221f;--bad-fg:#fd9891;
--hi-bg:#42221f;--hi-fg:#fd9891}}
.ok{--s:var(--ok);--s-bg:var(--ok-bg);--s-fg:var(--ok-fg)}
.warn{--s:var(--warn);--s-bg:var(--warn-bg);--s-fg:var(--warn-fg)}
.bad{--s:var(--bad);--s-bg:var(--bad-bg);--s-fg:var(--bad-fg)}
.live{--s:var(--accent-dot)}
[data-stage=open]{--stage:var(--c-open)}
[data-stage="in progress"]{--stage:var(--c-progress)}
[data-stage="in review"]{--stage:var(--c-review)}
[data-stage=blocked]{--stage:var(--c-blocked)}
[data-stage=done]{--stage:var(--c-done)}
[data-stage=dropped]{--stage:var(--c-dropped)}

*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI Variable Text","Segoe UI",system-ui,Roboto,Ubuntu,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
a,button,summary,select{touch-action:manipulation}
a{color:var(--accent);text-decoration:none;text-underline-offset:3px}a:hover{text-decoration:underline}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-radius:4px}
code,pre,.mono{font-family:ui-monospace,"SF Mono","Cascadia Code","Roboto Mono",Menlo,Consolas,monospace;font-size:.93em}
.skip{position:absolute;left:12px;top:-60px;background:var(--accent);color:var(--on-accent);padding:8px 14px;border-radius:6px;z-index:80;font-weight:600}.skip:focus{top:10px;text-decoration:none}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.icon{flex:none;vertical-align:-3px}

.shell{display:grid;grid-template-columns:232px minmax(0,1fr);min-height:100vh}
.content{min-width:0;display:flex;flex-direction:column}

.side{background:var(--side-bg);color:var(--side-fg);position:sticky;top:0;height:100vh;display:flex;flex-direction:column;z-index:30;border-right:1px solid var(--side-line)}
.side :focus-visible{outline-color:var(--side-focus)}
.side-top{position:relative;display:flex;flex-direction:column;gap:12px;padding:16px 12px 10px}
.brand{display:flex;align-items:center;gap:9px;font-weight:700;font-size:15px;letter-spacing:-.005em;color:var(--side-strong);white-space:nowrap;padding:0 4px}
.brand:hover{text-decoration:none}
.logo-tile{fill:var(--brand-mark)}.logo-row{fill:#fff}.logo-row-a{opacity:1}.logo-row-b{opacity:.8}.logo-row-c{opacity:.6}
.side-body{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:14px;padding:6px 12px 14px}
.side-nav{display:flex;flex-direction:column;gap:2px}
.side-nav a,.side-sprint a,.side-who{color:var(--side-fg)}
.side-nav a{display:flex;align-items:center;gap:10px;padding:7px 10px;border-radius:6px;font-weight:500}
.side-nav a:hover,.side-sprint a:hover,.side-who:hover{background:var(--side-hover);text-decoration:none}
.side-nav a[aria-current]{background:var(--side-on);color:var(--side-on-fg);font-weight:600}
.side-nav .icon{color:var(--side-muted)}.side-nav a[aria-current] .icon{color:var(--side-on-fg)}
.nav-label{flex:1;min-width:0}
.nav-count{font-size:12px;line-height:1.4;padding:0 7px;border-radius:999px;background:var(--side-line);color:var(--side-strong);font-variant-numeric:tabular-nums;font-weight:600}
.nav-count.warn{background:var(--warn-bg);color:var(--warn-fg)}
.side-label{display:block;font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--side-muted);margin:0}
.side-sprint{border-top:1px solid var(--side-line);padding-top:12px}
.side-sprint a{display:flex;flex-direction:column;gap:1px;padding:6px 10px;border-radius:6px;margin-top:4px}
.side-sprint-name{font-weight:600;overflow-wrap:anywhere}
.side-sprint-day{font-size:13px;color:var(--side-muted)}
.side-who{margin-top:auto;display:flex;flex-direction:column;gap:1px;padding:8px 10px;border-radius:6px;border-top:1px solid var(--side-line);font-size:13px;overflow-wrap:anywhere}
.side-who .side-name{color:var(--side-strong);font-size:13px;font-weight:600}
.menu{display:none}

.pop>summary{list-style:none;cursor:pointer}.pop>summary::-webkit-details-marker{display:none}
.pop-panel{position:absolute;z-index:40}
.switcher summary{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;background:var(--side-panel);color:var(--side-strong);border:1px solid var(--side-line);min-height:44px}
.switcher summary:hover{background:var(--side-hover)}
.switcher[open] summary{border-color:var(--side-focus)}
.switcher summary .icon{color:var(--side-muted)}
.sw-text{display:flex;flex-direction:column;min-width:0;flex:1;line-height:1.25}
.sw-label{font-size:12px;color:var(--side-muted);text-transform:uppercase;letter-spacing:.04em;font-weight:600}
.sw-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sw-panel{left:12px;width:300px;max-width:calc(100vw - 24px);top:calc(100% - 4px);background:var(--side-panel);border:1px solid var(--side-line);border-radius:10px;box-shadow:0 14px 34px rgba(0,0,0,.45);padding:6px;color:var(--side-fg)}
.sw-list{list-style:none;margin:0;padding:0;max-height:min(60vh,420px);overflow-y:auto;display:flex;flex-direction:column;gap:2px}
.sw-row{display:flex;align-items:center;gap:8px;padding:8px 8px;border-radius:6px;color:var(--side-fg);min-height:44px}
a.sw-row:hover{background:var(--side-hover);text-decoration:none}
a.sw-row[aria-current]{background:var(--side-on);color:var(--side-on-fg)}
.sw-row.is-off{opacity:1;color:var(--side-muted)}
.sw-check{width:16px;flex:none;color:var(--side-focus);display:flex}
.sw-body{display:flex;flex-direction:column;min-width:0;flex:1;line-height:1.3}
.sw-pname{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sw-meta{font-size:13px;color:var(--side-muted)}
a.sw-row[aria-current] .sw-meta{color:var(--side-on-fg)}
.sw-row .chip.warn{background:var(--warn-bg);color:var(--warn-fg)}
.sw-none{padding:10px;color:var(--side-muted)}
.sw-foot{display:flex;flex-direction:column;border-top:1px solid var(--side-line);margin-top:6px;padding-top:6px}
.sw-foot a{color:var(--side-fg);padding:9px 10px;border-radius:6px;min-height:40px;display:flex;align-items:center;font-weight:500}
.sw-foot a:hover{background:var(--side-hover);text-decoration:none}
.sw-foot a[aria-current]{color:var(--side-strong);font-weight:600}

.topbar{display:flex;align-items:center;gap:12px;padding:9px 24px;min-height:54px;background:var(--surface);border-bottom:1px solid var(--line)}
.tb-path{margin:0;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;max-width:34ch}
.tb-path b{color:var(--fg);font-weight:600}
.topbar form{position:relative;margin:0;flex:1 1 200px;max-width:380px}
.search-icon{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--muted);pointer-events:none;display:flex}
.topbar input{width:100%;padding-left:32px;background:var(--sub);border-color:var(--line)}
.topbar input:focus{background:var(--surface)}
.tb-action{margin-left:auto;display:flex;gap:8px;align-items:center}

main{width:100%;max-width:1120px;padding:24px 24px 72px;display:flex;flex-direction:column;gap:18px}
main.wide{max-width:none}
h1{font-size:22px;line-height:1.25;letter-spacing:-.012em;font-weight:650;margin:0;overflow-wrap:anywhere}
h2{font-size:15px;font-weight:650;margin:8px 0 -6px}
h3{font-size:14px;margin:0}
p{margin:0}
.head{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.head h1{min-width:0}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.row.end{align-items:flex-end}
.stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.push{margin-left:auto}
.crumb{font-size:13px;color:var(--muted);display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:-8px}
.crumb a{color:var(--muted);text-decoration:underline}.crumb a:hover{color:var(--fg)}
.muted{color:var(--muted)}.small{font-size:13px}.wrap{overflow-wrap:anywhere}.nowrap{white-space:nowrap}
.lede{color:var(--muted);max-width:68ch}

button,.btn,input,select,textarea{font:inherit;color:inherit}
input,select,textarea{background:var(--surface);border:1px solid var(--line-input);border-radius:6px;padding:6px 10px;min-height:36px;max-width:100%}
input::placeholder{color:var(--muted);opacity:1}
input[type=text],input[type=search],input[type=date]{min-width:0}
input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--focus);outline-offset:1px;border-color:var(--focus)}
select{appearance:none;-webkit-appearance:none;padding-right:30px;background-image:linear-gradient(45deg,transparent 50%,var(--muted) 50%),linear-gradient(135deg,var(--muted) 50%,transparent 50%);background-position:calc(100% - 16px) 52%,calc(100% - 11px) 52%;background-size:5px 5px,5px 5px;background-repeat:no-repeat;cursor:pointer}
button,.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;padding:6px 14px;border-radius:6px;border:1px solid var(--accent);background:var(--accent);color:var(--on-accent);font-weight:600;cursor:pointer;white-space:nowrap}
button:hover,.btn:hover{text-decoration:none;background:var(--accent-hover);border-color:var(--accent-hover)}
button:active,.btn:active{transform:translateY(1px)}
button.ghost,.btn.ghost{background:var(--surface);color:var(--fg);border-color:var(--line-input);font-weight:550}
button.ghost:hover,.btn.ghost:hover{background:var(--sub);border-color:var(--fg-2)}
button.small{min-height:30px;padding:3px 10px}
label{display:flex;flex-direction:column;gap:5px;font-size:13px;font-weight:600;color:var(--fg-2)}
label.check{flex-direction:row;align-items:center;gap:9px;font-weight:450;color:var(--fg);font-size:14px}
label.check input{width:18px;height:18px;min-height:0;accent-color:var(--accent)}
label.grow{flex:1 1 260px}label.grow input{width:100%}
textarea{width:100%;min-height:380px;resize:vertical;line-height:1.55;font-family:ui-monospace,"SF Mono","Cascadia Code",Menlo,Consolas,monospace;font-size:13px;font-weight:400}
textarea.short{min-height:130px}
textarea[readonly]{background:var(--sub)}
.row>form{margin:0}
form.stack{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:18px;gap:16px}

.chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;line-height:1.5;padding:0 8px;border-radius:5px;background:var(--s-bg,var(--chip));color:var(--s-fg,var(--chip-fg));white-space:nowrap;font-weight:600}
.chip[data-stage]::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--stage);flex:none}
.chip[data-stage]{background:var(--chip);color:var(--chip-fg)}
.badge-lock{background:transparent;color:var(--fg-2);padding:0}
.badge-lock::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--ok);flex:none}
.badge-lock.warn{color:var(--warn-fg)}
.badge-lock.warn::before{background:transparent;box-shadow:inset 0 0 0 2px var(--warn)}
a.chip:hover{text-decoration:underline}
a.chip[aria-current]{box-shadow:inset 0 0 0 1.5px currentColor}
.chips{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.badge-count{background:var(--chip);color:var(--chip-fg);font-variant-numeric:tabular-nums}
.badge-tag{background:transparent;color:var(--muted);box-shadow:inset 0 0 0 1px var(--line);font-weight:500}
.badge-sprint{background:var(--chip);color:var(--chip-fg)}
.badge-priority.bad{background:var(--hi-bg);color:var(--hi-fg);gap:4px}
.badge-priority.bad::before{content:"";width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-bottom:6px solid currentColor}
.badge-blocked-by-parent{gap:5px}

.panel{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.note{border:1px solid var(--line);border-left:4px solid var(--s);background:var(--s-bg);color:var(--fg);padding:9px 14px;border-radius:6px;overflow-wrap:anywhere}
.note strong{color:var(--s-fg)}
.note{--s:var(--warn);--s-bg:var(--warn-bg);--s-fg:var(--warn-fg)}
.note.bad{--s:var(--bad);--s-bg:var(--bad-bg);--s-fg:var(--bad-fg)}
.note.ok{--s:var(--ok);--s-bg:var(--ok-bg);--s-fg:var(--ok-fg)}
.option{display:flex;flex-direction:column;gap:8px;min-width:0}
.option>p{margin:0}
.option .check{align-items:flex-start}
.option .check input{margin-top:1px;flex:none}
.note a{color:inherit;text-decoration:underline}
.bare{max-width:420px;margin:12vh auto 0;padding:0 16px;display:flex;flex-direction:column;gap:14px}
.bare h1{margin:0;font-size:22px}
.bare form{display:flex;flex-direction:column;gap:12px}
.side-who.is-static:hover{background:transparent}
.side-who form{margin-top:6px}
.side-who button{min-height:32px;padding:3px 12px;font-size:13px;align-self:flex-start}
.empty-state{border:1.5px dashed var(--line-input);border-radius:10px;padding:32px 20px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px;color:var(--muted);background:var(--surface)}
.empty-state strong{color:var(--fg);font-size:16px}
.empty-state p{max-width:52ch}
.error-page{max-width:520px;margin:48px auto 0;width:100%}
.error-code{font-size:48px;line-height:1;font-weight:800;letter-spacing:-.03em;color:var(--accent)}

.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:12px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:16px;display:flex;flex-direction:column;gap:10px;min-width:0;box-shadow:var(--shadow)}
.card:hover{border-color:var(--line-input)}
.card.bad{border-color:var(--bad)}
.card .grow{flex:1}
.name{font-size:16px;font-weight:650}
.card .name a{color:var(--fg)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}
.stat{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--stage,var(--line-input));border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;color:var(--fg);box-shadow:var(--shadow)}
.stat.live{border-left-color:var(--accent-dot)}.stat.warn{border-left-color:var(--warn)}.stat.ok{border-left-color:var(--ok)}
.stat b{font-size:24px;line-height:1.15;font-variant-numeric:tabular-nums;font-weight:650}
.stat span{font-size:13px;color:var(--muted)}
a.stat:hover{text-decoration:none;border-color:var(--line-input);border-left-color:var(--stage,var(--line-input))}
.stat.zero b{color:var(--muted);font-weight:500}
.ticks{display:flex;gap:2px;flex-wrap:wrap}
.tick{width:9px;height:22px;border-radius:2px;background:var(--stage)}
.legend{display:flex;gap:6px 16px;flex-wrap:wrap;font-size:13px;color:var(--muted)}

.tablewrap{overflow-x:auto;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow)}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:9px 14px;border-bottom:1px solid var(--line-soft);vertical-align:top}
tr:last-child td{border-bottom:0}
tbody tr:hover td{background:var(--sub)}
th{font-size:12px;font-weight:650;color:var(--muted);background:var(--sub);white-space:nowrap;border-bottom:1px solid var(--line);text-transform:uppercase;letter-spacing:.04em}
td.id,td .who{white-space:nowrap}
td.id a{color:var(--fg-2)}
td.where{min-width:200px}
td.main{min-width:220px}
td.empty{color:var(--muted);padding:24px 14px;text-align:center}

.md{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:6px 22px;min-width:0;overflow-wrap:anywhere;line-height:1.6;max-width:78ch}
.md h1{font-size:19px;margin:1em 0 .4em}.md h2{font-size:17px;margin:1.2em 0 .4em}.md h3{font-size:15px;margin:1.1em 0 .3em}
.md p,.md ul,.md ol,.md pre,.md table,.md blockquote{margin:.7em 0}
.md ul,.md ol{padding-left:1.4em}
.md li+li{margin-top:.2em}
.md blockquote{border-left:3px solid var(--accent-dot);padding-left:14px;color:var(--muted);margin-left:0}
.md table{border:1px solid var(--line);width:auto;border-radius:6px}
.md code{background:var(--sub);padding:1px 5px;border-radius:4px}
.md pre code{background:none;padding:0}
.md pre,pre.raw{background:var(--sub);padding:14px;border-radius:8px;overflow-x:auto}
.md a{text-decoration:underline}
pre.raw{border:1px solid var(--line);white-space:pre-wrap;overflow-wrap:anywhere;margin:0}
.md.goal{max-width:none}
.md.artifact{max-width:none}
.md.artifact>:is(p,ul,ol,blockquote,h1,h2,h3){max-width:78ch}
.md.artifact table{display:block;max-width:100%;overflow-x:auto}
pre.raw.file{white-space:pre;overflow-wrap:normal;overflow-x:auto;max-width:100%;min-width:0}
.viewbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.viewsw{display:inline-flex;border:1px solid var(--line-input);border-radius:6px;overflow:hidden;background:var(--surface)}
.viewsw a{padding:6px 14px;min-height:36px;display:inline-flex;align-items:center;color:var(--fg-2)}
.viewsw a+a{border-left:1px solid var(--line-input)}
.viewsw a:hover{text-decoration:none;background:var(--sub)}
.viewsw a[aria-current]{background:var(--accent);color:var(--on-accent);font-weight:650}
iframe.render{display:block;width:100%;height:min(80vh,1200px);min-height:480px;border:1px solid var(--line);border-radius:10px;background:#fff}
.agrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr));gap:14px}
.acard{position:relative;display:flex;flex-direction:column;min-width:0;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);overflow:hidden}
.acard:hover,.acard:focus-within{border-color:var(--line-input)}
.acard-name{font-weight:650;overflow-wrap:anywhere;min-width:0}
a.acard-name::after{content:"";position:absolute;inset:0}
.acard-body{display:flex;flex-direction:column;gap:6px;padding:10px 12px 12px;min-width:0}
.acard-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;font-size:12px}
.acard-title{font-size:13px;overflow-wrap:anywhere}
.aprev{position:relative;aspect-ratio:16/10;overflow:hidden;background:var(--sub);border-bottom:1px solid var(--line)}
.aprev img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.aprev.text{background:var(--surface);padding:10px 12px}
.aprev.text pre{margin:0;font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--fg-2);white-space:pre-wrap;overflow-wrap:anywhere}
.aprev.text::after{content:"";position:absolute;left:0;right:0;bottom:0;height:45%;background:linear-gradient(transparent,var(--surface))}
.aprev.live{background:#fff}
.aprev.live iframe{position:absolute;top:0;left:0;width:400%;height:400%;border:0;transform:scale(.25);transform-origin:0 0;pointer-events:none;background:#fff}
.aprev.missing{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;color:var(--muted)}
.pathbar{display:flex;flex-wrap:wrap;align-items:center;gap:2px 4px;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:8px 12px;overflow-wrap:anywhere}
.folders{list-style:none;margin:0;padding:0;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);overflow:hidden}
.folders li{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:8px 14px;border-bottom:1px solid var(--line-soft)}
.folders li:last-child{border-bottom:0}
.folders li:hover{background:var(--sub)}
.folders .icon{color:var(--accent);flex:none;align-self:flex-start;margin-top:3px}
.folder{font-weight:600;overflow-wrap:anywhere;min-width:0;flex:1 1 60%}
.pick{display:flex;gap:8px;align-items:stretch}
.pick input{flex:1 1 auto;min-width:0}
.acard.gone{border-style:dashed}
.split{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:24px;align-items:start}
.split>aside,.split>dl{position:sticky;top:16px}
dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px 16px;margin:0}
dl.panel{align-content:start;padding:16px}
dt{color:var(--muted);font-size:13px;padding-top:1px}dd{margin:0;min-width:0;overflow-wrap:anywhere}
dd>div+div{margin-top:6px}
.shot{max-width:100%;height:auto;border:1px solid var(--line);border-radius:10px;background:var(--surface)}
ul.quiet{margin:0;padding-left:1.2em;color:var(--muted);font-size:13px}

.actions{gap:8px}
.actions form{display:flex;gap:10px;align-items:center;flex-wrap:wrap}

.board{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;align-items:start}
.board-jump{display:none}
.board-column{background:var(--col);border-radius:10px;padding:0 8px 8px;display:flex;flex-direction:column;gap:8px;min-width:0;scroll-margin-top:60px}
.board-column.is-drop-target{outline:2px solid var(--focus);outline-offset:-2px;background:var(--accent-bg)}
.is-dragging-card .board-column:not(.is-drop-target){outline:2px dashed var(--line-input);outline-offset:-2px}
.board-column-head{display:flex;gap:8px;align-items:center;padding:11px 2px 3px}
.board-column-head::before{content:"";width:9px;height:9px;border-radius:50%;background:var(--stage);flex:none}
.board-column-head h2{margin:0;font-size:13px;font-weight:650;flex:1;text-transform:capitalize;letter-spacing:.01em}
.board-cards{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.board-empty{border:1.5px dashed var(--line-input);border-radius:8px;padding:16px 10px;text-align:center;color:var(--muted);font-size:13px}
.board-card{position:relative;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px 10px 0 13px;display:flex;flex-direction:column;gap:7px;min-width:0;box-shadow:var(--shadow);overflow:hidden}
.board-card::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--stage,var(--line-input))}
.board-card.is-blocked-by-parent::before{background:repeating-linear-gradient(180deg,var(--c-blocked) 0 5px,var(--surface) 5px 8px)}
.board-card.is-blocked-by-parent{border-style:dashed;border-color:var(--c-blocked)}
.board-card.is-dragging{opacity:.45}
.board-card[draggable=true]{cursor:grab}
.board-card[draggable=true]:active{cursor:grabbing}
.board-card:hover{border-color:var(--line-input)}
.board-card.is-blocked-by-parent:hover{border-color:var(--c-blocked)}
.board-card.is-fresh{animation:fresh 2.4s ease-out}
@keyframes fresh{0%,18%{box-shadow:0 0 0 3px var(--focus),var(--shadow-up)}100%{box-shadow:var(--shadow)}}
.board-card-head{display:flex;gap:2px 8px;flex-wrap:wrap;align-items:center;font-size:12px;color:var(--muted);min-width:0}
.board-card-id{color:var(--muted)}
.board-card-parent{display:inline-flex;align-items:center;gap:3px}
.board-card-parent a{color:var(--muted)}
.board-card-head .chip{margin-left:auto}
.board-card-title{font-size:14px;font-weight:600;line-height:1.35;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;line-clamp:4;overflow:hidden}
.board-card-title a{color:var(--fg)}
.board-card-title a:hover{text-decoration:underline}
.board-card-badges{display:flex;gap:4px;flex-wrap:wrap;align-items:center}
.board-card-badges:empty{display:none}
.board-card-progress{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.segs{display:flex;gap:2px;flex:0 1 96px;min-width:44px}
.seg{flex:1 1 0;max-width:20px;height:6px;border-radius:2px;background:var(--line)}
.seg.done{background:var(--ok)}.seg.blocked{background:var(--warn)}
.board-card-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:2px 8px;border-top:1px solid var(--line-soft);margin:0 -10px 0 -15px;padding:2px 8px 2px 15px;min-height:36px}
.board-card-holder{display:flex;align-items:center;gap:6px;font-size:12px;min-width:0;flex-wrap:wrap;color:var(--muted)}
.board-card-holder .who{font-weight:600;color:var(--fg-2);overflow-wrap:anywhere;font-family:ui-monospace,"SF Mono","Cascadia Code",Menlo,Consolas,monospace;font-size:12px}
.board-card-moves{margin-left:auto}
.board-card-moves summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:2px;min-height:30px;padding:2px 6px 2px 8px;border-radius:6px;font-size:13px;font-weight:600;color:var(--accent);user-select:none}
.board-card-moves summary::-webkit-details-marker{display:none}
.board-card-moves summary:hover{background:var(--accent-bg)}
.board-card-moves .chevron{transition:transform .15s}
.board-card-moves[open] .chevron{transform:rotate(90deg)}
.board-card-moves[open]{flex:1 1 100%}
.board-card-move{display:flex;gap:6px;margin:0;padding:2px 0 8px}
.board-card-move select{flex:1;min-width:0;min-height:32px;padding:3px 28px 3px 8px;font-size:13px}
.board-card-move button{min-height:32px;padding:3px 12px;font-size:13px}
.board-confirm{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:0}
.board-off{font-size:13px;color:var(--muted)}
.board-filters{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.board-filters label{flex-direction:row;align-items:center;gap:7px;font-weight:500;color:var(--muted)}
.board-filters select{min-height:32px;padding:3px 28px 3px 9px;font-size:13px;color:var(--fg);border-color:var(--line)}
.board-filters select:has(option:checked:not([value=""])){border-color:var(--accent);background-color:var(--accent-bg);color:var(--accent-fg);font-weight:600}
.board-filters button{min-height:32px;padding:3px 12px}

.subtasks{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.subtask-card{position:relative;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:9px 10px 9px 13px;display:flex;flex-direction:column;gap:5px;min-width:0;overflow:hidden;box-shadow:var(--shadow)}
.subtask-card::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--stage,var(--line-input))}
.subtask-card.is-inline{background:transparent;border-style:dashed;box-shadow:none}
.subtask-title{overflow-wrap:anywhere;font-weight:600;line-height:1.3}
.subtask-card .mono{color:var(--muted)}

.timeline{list-style:none;margin:0;padding:6px 0 0}
.timeline-event{--tl:var(--line-input);position:relative;display:flex;flex-wrap:wrap;gap:0 12px;padding:0 0 18px 28px}
.timeline-event::before{content:"";position:absolute;left:3px;top:4px;width:11px;height:11px;border-radius:50%;background:var(--bg);box-shadow:inset 0 0 0 2.5px var(--tl)}
.timeline-event::after{content:"";position:absolute;left:8px;top:18px;bottom:-1px;width:2px;background:var(--line)}
.timeline-event:last-child{padding-bottom:4px}.timeline-event:last-child::after{display:none}
.timeline-event[data-type=created]{--tl:var(--c-done)}
.timeline-event[data-type=claimed]{--tl:var(--accent-dot)}
.timeline-event[data-type=released]{--tl:var(--c-open)}
.timeline-event[data-type=changed]{--tl:var(--c-review)}
.timeline-event[data-type=mistake]{--tl:var(--bad)}
.timeline-event[data-type=sprint],.timeline-event[data-type=child]{--tl:var(--warn)}
.timeline-text{order:1;flex:1 0 100%;font-weight:550;overflow-wrap:anywhere}
.timeline-time{order:2;color:var(--muted);font-size:13px;white-space:nowrap}
.timeline-actor{order:3;color:var(--muted);font-size:13px;overflow-wrap:anywhere}

.sprint-group,.sprint-backlog{display:flex;flex-direction:column;gap:10px}
.sprint-card{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:14px 16px;display:flex;flex-direction:column;gap:9px;min-width:0;box-shadow:var(--shadow)}
.sprint-card[data-status=active]{border-left:4px solid var(--accent-dot)}
.sprint-card .name{color:var(--fg)}
.sprint-counts{display:flex;gap:5px;flex-wrap:wrap}

@media (min-width:640px){.board{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (min-width:460px) and (max-width:639px){.board{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (min-width:1200px){.board{grid-template-columns:repeat(5,minmax(0,1fr))}.board[data-columns="6"]{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (min-width:1640px){.board[data-columns="6"]{grid-template-columns:repeat(6,minmax(0,1fr))}}
@media (max-width:1000px){.split{grid-template-columns:minmax(0,1fr)}.split>aside,.split>dl{position:static}}
@media (max-width:899px){
.shell{display:block}
.side{position:relative;height:auto;z-index:30}
.side-top{flex-direction:row;align-items:center;gap:8px;padding:8px 12px}
.brand-name{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.brand{padding:0}
.switcher{flex:1;min-width:0}
.switcher summary{padding:4px 10px}
.side-body{display:none}
.menu{display:block}
.menu summary{display:flex;align-items:center;gap:7px;min-height:44px;padding:6px 12px;border-radius:8px;background:var(--side-panel);color:var(--side-strong);font-weight:600;border:1px solid var(--side-line)}
.menu summary:hover{background:var(--side-hover)}
.menu[open] summary{border-color:var(--side-focus)}
.menu-panel{left:0;right:0;top:100%;background:var(--side-panel);border-top:1px solid var(--side-line);padding:10px 12px 14px;display:flex;flex-direction:column;gap:14px;max-height:calc(100vh - 64px);overflow-y:auto;box-shadow:0 14px 34px rgba(0,0,0,.4)}
.sw-panel{left:12px;right:12px;width:auto;max-width:none}
.topbar{padding:8px 16px;flex-wrap:wrap}
.tb-path{display:none}
.topbar form{max-width:none}
}
@media (max-width:640px){
main{padding:16px 16px 56px;gap:16px}
h1{font-size:20px}
.opt{display:none}
th,td{padding:8px 10px}
td.main{min-width:160px}
input[type=text],input[type=search]{width:100%}
form.row label{flex:1 1 140px}
form.stack{padding:14px}
.board-jump{display:flex;gap:6px;overflow-x:auto;position:sticky;top:0;z-index:6;background:var(--bg);padding:8px 0;margin:-8px 0 0;scrollbar-width:none}
.board-jump a{display:inline-flex;align-items:center;gap:7px;padding:5px 11px;border-radius:999px;background:var(--surface);border:1px solid var(--line);color:var(--fg);font-weight:600;font-size:13px;white-space:nowrap;min-height:36px}
.board-jump a::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--stage)}
.board-jump a:hover{text-decoration:none;border-color:var(--line-input)}
.board-jump span{color:var(--muted);font-weight:500}
.board-filters{display:grid;grid-template-columns:1fr 1fr;align-items:end}
.board-filters label{flex-direction:column;align-items:stretch;gap:3px;font-size:12px}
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
.rowcards td:nth-child(4){grid-area:3/1/4/3;font-size:13px;color:var(--muted)}
.rowcards td.empty{grid-area:1/1/2/3;text-align:left}
.rowcards td.main{min-width:0}
.stacked thead{display:none}
.stacked,.stacked tbody{display:block}
.stacked tr{display:block;padding:11px 14px;border-bottom:1px solid var(--line-soft)}
.stacked tr:last-child{border-bottom:0}
.stacked td{display:block;padding:0;border:0;min-width:0}
.stacked td+td{margin-top:3px}
.stacked td.opt{display:block;font-size:13px;color:var(--muted)}
.stacked td.opt:empty{display:none}
}
@media (pointer:coarse){
button,.btn,input,select{min-height:44px}
.board-card-moves summary{min-height:44px}
.board-card-move select,.board-card-move button,.board-filters select,.board-filters button,.topbar input{min-height:44px}
.side-nav a,.sw-foot a,.side-sprint a,.side-who{min-height:44px}
.side-nav a,.sw-foot a{display:flex;align-items:center}
.board-jump a{min-height:44px}
button.small{min-height:44px}
label.check input{width:24px;height:24px}
}
@media (prefers-reduced-motion:reduce){
*,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}
.board-card.is-fresh{outline:3px solid var(--focus);outline-offset:-1px}
}
`
