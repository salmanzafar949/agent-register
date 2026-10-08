# Agent Register viewer

A local web app for browsing and editing a project's `.register/` folder. It is
optional: the convention is plain files and works without it.

## Run it

    cd app
    npm install
    npm start

Open http://localhost:4747. Set `PORT` to use another port. Node 20 or later (server mode with SQLite needs 22.5).

## Use it

1. Under **You**, enter your name. The app works out short initials from it (the
   first letter of each word, or the first two letters of a one-word name) for
   new task and mistake IDs, and keeps them if you later change the name. Claims
   you make are written as `<name>/<initials>`, with the name in lowercase and
   hyphens for spaces. Without a name you can read and edit, but not create a
   task, record a mistake or claim.
2. Under **Add a project**, give a name and choose the project's folder: press
   **Browse...** to walk through your folders (only folder names are listed;
   folders that already have a `.register/` are marked), then **Use this
   folder**; or paste a path into the field. If the folder has no `.register/`,
   or has an older `.memory/` folder, or is a Git work tree or has a
   `.gitignore` that does not yet ignore `.register/`, the app shows one page
   listing what applies and changes nothing until you confirm it. The picker is
   plain links and needs no script. It lists folders on the machine the server
   runs on, reads names only and never changes anything.
3. Open the project to see its board, sprints, tasks, memory, mistakes,
   artifacts, search and health warnings. Nothing is imported or copied: every
   page reads the files as they are on disk.

### Bringing a project across

On the confirmation page:

- **Add `.register/` to `.gitignore`** is ticked by default. The register is
  local by default and usually should not be committed; untick it if your team
  commits its register. The line `.register/` is appended to the project's
  `.gitignore` (the file is created if there is none). What is already in it is
  kept exactly, and nothing is added if a line for `.register/` is already there.
- **Move `.memory/` into `.register/`** is not ticked by default. It moves every
  file in the project's `.memory/` folder, keeping the folders, to
  `.register/artifacts/imported-memory/`, and gives each an artifacts index line
  so the health page does not report it. A name that is already taken keeps both
  files (`notes (2).md`). Links and anything that is not a plain file are
  skipped and reported, and `.memory/` is removed only when it is empty
  afterwards. The files go under artifacts and not under `memory/` because
  `memory/` holds one file per task in a fixed format, and old session notes
  would show there as malformed; under artifacts they are kept as they are, show
  in the artifacts grid and in search, and agents can find them. Moving files
  means `.memory/` is gone from the project root, so if it was committed to Git
  the files show there as deleted.

A project already in the list that still has a `.memory/` folder shows a quiet
link on its Overview page to the same move, on its own confirmation page.

The project list and your identity are saved in `~/.agent-register/projects.json`
(set `AGENT_REGISTER_HOME` to keep them in another folder). Removing a project
only takes it off that list.

## Board

A project opens on its board: a column for each stage, in the order open, in
progress, in review, blocked, done. Dropped cards are hidden until you ask for
them.

- A card shows its ID, title, who holds it and whether that lock is live or
  expired, its tags, its priority when that is not normal, its sprint, and how
  many of its subtasks are done and blocked.
- A subtask with its own file is a card too, marked with its parent's ID. While
  its parent is blocked it sits in the blocked column, marked "blocked by
  parent", with its own status shown. Nothing is written to its file, so it goes
  back to its own column when the parent is unblocked. A subtask with no sprint
  of its own is shown in its parent's.
- Within a column, cards are ordered by priority (high, normal, low) and then by
  the most recent update.
- Filter by sprint (or the backlog), tag and holder, hide subtasks or show
  dropped cards. Filters are in the address, so a filtered board can be
  bookmarked.
- Move a card with the Move control at the foot of it (it opens a list of stages
  and a button), or by dragging it to another column; the columns it can go to
  are outlined while you drag. A move is an edit of the card's status and follows the same rules: it
  is refused when it would mark a card done while a subtask is unfinished, and it
  asks first when someone else holds a live lock on the card. A refusal is shown
  above the board.
- Tasks the board cannot place (a malformed file, or a status it does not know)
  are listed under it.

## Sprints

The Sprints page lists the active, planned and closed sprints with their dates
and a count of cards per stage, and the backlog: tasks in no sprint. Create a
sprint with a name, start and end dates and a goal; it starts planned. Edit one
to change those or its status. One sprint is active at a time, so the active one
must be closed before another is started. A sprint's own page shows its goal and
its cards by stage. Put a task in a sprint, and set its priority, on the task's
form.

## Cards and history

A task's page is its card. Beside what it always showed, it has the sprint and
priority, a link to the parent for a subtask, the subtasks as small cards (a
child that is only a line in the parent, with no file, is shown as a plain line),
a note when the card is blocked by its parent, and its history: every recorded
change, newest first, in plain words.

History is kept in `.register/history/<task id>.ndjson`. It has two sources:

- Changes made in the app are recorded as they are made, under your name.
- Agents change the files directly. While the app runs it watches each project's
  `.register/` folder, and when a file changes it compares the register with what
  it last saw and records the difference: a claim, a release, a changed field, a
  new memory file, a mistake, a subtask, a change of sprint. The actor is whoever
  holds the card's claim, or `unknown`.

What the watcher last saw is saved in `~/.agent-register/snapshots/`, beside the
project list and never inside `.register/`. When the app starts again it records
what changed while it was not running. The first time it sees a project it takes
the register as it is and records nothing. A change that is undone before the
watcher looks, or several changes to one field in quick succession, are recorded
as the one difference it sees. Set `AGENT_REGISTER_WATCH=0` to run without the
watcher; pages still show the files as they are when loaded and changes made in
the app are still recorded, but nothing updates live.

## Live updates

`GET /p/<project>/events` is a server-sent events stream of the project's history
events, each one a line of JSON. The board, sprint, task and overview pages
listen to it and show a change within a moment of it being made, by you or by an
agent, without a reload. A page is left alone while you are typing in it or
dragging a card. When it does refresh, it keeps your scroll position, the control
you had focused and any open Move form, and a card that changed is outlined for a
moment.

## Look and feel

One style block in every page, system fonts only (a humanist sans stack, with
monospace only for IDs, agent names, commit hashes and paths), no images and no icon
files (the few icons are inline SVG). Light and dark follow the system setting, and each
is designed on its own: the light page is a soft cool grey with white cards, and the dark
one is a deep teal-black with a sidebar darker than the content. Every text pair is at
least 4.5:1 in both.

- **Colours.** Teal is the main colour: the primary button, links, focus rings and the
  chips. Orange is for what needs attention: high priority, blocked, expired locks and
  warning counts. Green is a live lock and finished work, red is for errors. A stage has
  one colour, used as the left rail of its cards and the dot in its column heading and in
  its status chips: open grey, in progress blue, in review violet, blocked orange, done
  green. A subtask that is blocked only because its parent is blocked has a dashed
  border and a striped rail as well as the words "blocked by parent".
- **Sidebar.** A deep teal column on the left is the main navigation: the project
  switcher, then Board, Sprints, Tasks, Memory, Mistakes, Artifacts, Health and
  Overview (with the number of cards on the board, active mistakes and health warnings),
  the active sprint with its day count, and at the foot who you are, linking to the
  settings. A slim bar above the page holds the project and section, the search box and
  the page's main action, such as New task.
- **Project switcher.** The top of the sidebar shows the current project. It opens a list
  of every project with its cards in progress and, if it has any, its warnings; the
  current one is ticked. Choosing a project goes to the same section there (from a board
  to its board, from the sprints to its sprints); from a page about one thing, such as a
  task, it goes to the board. The list ends with All projects and Add a project. A project
  whose folder or register is missing or unreadable is listed as unavailable and cannot be
  chosen, and does not affect the page. The counts for other projects are read from their
  files on each page load, without the git check, so they can differ from that project's
  own Health page by the stale-memory warnings. The list is a `<details>` of plain links;
  the script only adds Escape, a click outside and the arrow keys.
- **Board.** Five columns from about 1200 pixels wide, three below that, two from 460
  pixels and one below. Below 900 pixels the sidebar becomes a top bar with the switcher
  and a menu button, and on a phone a row of jump links goes to each stage. Cards are
  tight so five columns fit beside the sidebar.
- **Motion.** The only animation is the outline on a card that just changed. It, and
  the small turn of a Move arrow, stop when the system asks for reduced motion. Touch
  screens get 44 pixel targets.

## What you can change

- **Tasks:** create, edit the title, status, tags, sprint, priority and body,
  move between stages, add a child, claim and release. A new task starts `open` and unclaimed. Claiming an open task
  makes it `in progress`. A child added here is a subtask with its own file. A
  task cannot be saved as `done` while a subtask is unfinished, and a subtask
  cannot be claimed while its parent is `blocked`.
- **Sprints:** create, and edit the name, dates, status and goal.
- **Memory:** write or edit a task's memory file, including the agent, the
  commit and the optional phase.
- **Mistakes:** record one for a task, and edit its status, tags,
  `superseded_by`, `promoted_to` and body. The first sentence under "Rule for
  next time" becomes the mistake's line in `mistakes/index`, so a new mistake
  must have one.
- **Artifacts:** read-only. The list is a grid of cards grouped by task, each with
  a preview: the image itself, the first lines of a text or markdown file, a
  small live copy of an HTML page (for the first 12 HTML files on the page; the
  rest get an icon), or a file icon. The artifact page uses the full width of the
  content area. Markdown is shown rendered, images inline, text as text, and an
  HTML file rendered in a sandboxed frame, with a Rendered / Source switch. The
  rendered page is only served into that frame: opening its address directly
  leads back to the artifact page, because a sandboxed page that fills a whole
  tab could still send the tab to another site. An HTML file over 2 MB opens as
  source first.

Saving writes that one file and updates only its own line in the folder's
`index`; other lines and their order are left alone. Nothing can be deleted from
the app: set a task to `dropped` or a mistake to `superseded` instead.

Because agents write the same files:

- A save is refused if the file changed on disk after you opened the form. The
  form comes back with the file as it is now and the text you typed beside it.
- Saving a task, or releasing its claim, asks for a tick first when someone else
  holds a live claim on it. A claim is live for 4 hours after the latest of
  `claimed_at` and the last change to the task or its memory file. You cannot
  claim a task while someone else's claim is live; you can take over an expired
  one, and the app then adds a line to the task's memory file under Done (SPEC.md
  section 6): who took over, from whom, and the date of the expired claim.

## Health

The Health page lists expired claims, index lines that point at missing files,
files with no index line, index lines that disagree with their file, broken and
one-way links, duplicate IDs, malformed files, active mistakes with no rule,
memory written more than 20 commits behind HEAD (not for a task that is done or
dropped), a task that is in review or done whose memory file does not exist, tasks that name a parent or a
sprint that does not exist, more than one active sprint, and a parent marked done
while a subtask is unfinished.

## Safety

The server listens on `127.0.0.1` only and refuses requests for any other host
name. It reads and writes only inside each project's `.register/` (and its own
folder, `~/.agent-register/`), with two exceptions, each made only after you
confirm it on a page that says what it will do: it can append a `.register/`
line to the project's `.gitignore`, and it can move the project's `.memory/`
folder into `.register/artifacts/imported-memory/`. It never follows a link out
of the project for either. It sanitises rendered markdown, and rejects form
posts that do not come from its own origin. It has no accounts: anyone who can
reach the port on your machine can use it.

The pages load exactly one script, `/static/board.js`, served by the app itself.
The content security policy allows scripts from the app's own origin only and
nothing inline, and lets the script talk to nothing but the app. The script does
three things: it closes and moves around the menus, it listens to the events stream and fetches the current page again
when something changes, and it lets a card be dragged to another column, which
submits the form the card already has. Every action works as a link or a plain
form with scripts turned off. An HTML artifact is
agent-written and may contain any script, so it is never put in the app's pages.
It is served from `/p/<project>/render/...` with its own policy: `sandbox
allow-scripts` (no `allow-same-origin`, so it has an opaque origin even when the
address is opened directly in a tab, and cannot reach the register or act as the
app), `connect-src 'none'`, no forms, and images and fonts only from `data:` or
`blob:`. The app's own pages gain only `frame-src 'self'` so the frame may load.
The app makes no outbound requests and loads no
fonts, styles or scripts from anywhere else.

## Server mode

Local mode (everything above) is one person on one machine, with plain files. Server mode is for a team: the
projects, their register files and the people who may use them live in a SQL database, and the same board is
served over it to people who sign in. A JSON API is there for a sync client that does not exist yet. Nothing about
local mode changes; it needs no database and does not load a database driver.

### Start it on SQLite in three commands

SQLite needs Node 22.5 or later (it uses the `node:sqlite` module that comes with Node).

    cd app && npm install
    export AGENT_REGISTER_DB=./team.db
    npm run -s register-server -- user add "Your Name"          # prints your code and a token, once
    npm run -s register-server -- project add web-app "Web app"
    npm run -s register-server -- project member add web-app <your code>
    npm run -s register-server -- project import web-app /path/to/project/.register
    npm run -s register-server -- serve

Open http://localhost:4747, paste the token, and the project is on the board. (`npm run -s register-server` is
the same program as the `register-server` command that `package.json` declares as a `bin`.) The database is
created and brought up to date by any command; `migrate` does only that and says what it applied.

### Commands

| Command | What it does |
| --- | --- |
| `migrate` | Bring the schema up to date. |
| `serve` | Start the server. |
| `user add <name>` | Add a person. Prints their code and a first token, once. |
| `user list`, `user disable <code>` | List people. Disabling refuses their tokens and sessions from then on; what they wrote keeps their name. |
| `token add <code> [label]` | Another token for a person, printed once. `token list [code]` shows IDs, labels and last use, never tokens. |
| `token revoke <token id>` | Refuse a token from now on. |
| `project add <id> <name>` | Add an empty project. The ID is lowercase letters, digits and hyphens. |
| `project list` | Projects, their revision and members. |
| `project member add\|remove <project> <code>` | Who may see a project. |
| `project import <id> <folder>` | Copy a `.register/` folder (or a project root that has one) into a project, made if missing. The project must have no files yet. |
| `project export <id> <folder>` | Write a project out as a `.register/` folder. The folder must be empty. |

Exit codes: 0 done, 1 failed (the reason is on stderr), 2 used wrongly.

### Environment

| Variable | Meaning |
| --- | --- |
| `AGENT_REGISTER_DB` | Required. A SQLite file path, or a `postgres://` URL. |
| `PORT` | Default 4747. |
| `HOST` | Default `127.0.0.1`. A team sets `0.0.0.0` on purpose to listen on every interface. |
| `AGENT_REGISTER_ALLOWED_HOSTS` | Comma-separated host names the server answers to, besides `localhost`, `127.0.0.1` and `[::1]`, with no ports (`board.example.com`). Required when `HOST` is not loopback. A request for any other host name is refused, which is what stops another site pointing a name at the server. |
| `AGENT_REGISTER_PUBLIC_URL` | The address people use, for example `https://board.example.com`, when a reverse proxy ends TLS in front. Its host must be in the allowed list. Cookies are marked `Secure` when it is https, and the same-origin check accepts that origin. |
| `AGENT_REGISTER_TRUST_PROXY` | `1` to take the client address (for rate limiting) from the last `X-Forwarded-For` entry. Only behind a proxy of your own; otherwise anyone could choose their own address. |

Every value is checked when the server starts, and a wrong one stops it with a message that says which and why.
The server does not terminate TLS. Over plain http, tokens and cookies cross the network readable: put a proxy
with https in front of it before anyone uses it beyond a trusted network.

### People, tokens and projects

- A **person** has a name and a short **code** of 2 to 8 lowercase letters or digits, worked out from the name's
  initials and made unique by adding a digit (`sz`, then `sz2`). The code takes the place of initials in the IDs
  of tasks and mistakes people create and in claims, which are written `<name>/<code>`, for example
  `salman-zafar/sz`. An agent's identity is `<agent>/<code>`, for example `claude-code/sz`.
- A **token** is `agr_` and 43 URL-safe characters (32 random bytes). It is shown once, when made; only its
  SHA-256 is stored, and it is compared in constant time. It signs in on the web and is sent as
  `Authorization: Bearer` to the API. A person may have several, one per tool or machine, and each can be
  revoked alone. Tokens are never written to a log.
- A person sees and may use only the projects they are a **member** of. A project they are not in is answered
  exactly as one that does not exist.
- The web sign-in exchanges a token for a **session cookie**: `HttpOnly`, `SameSite=Strict`, `Path=/`, and
  `Secure` when the public address is https. A session ends after 7 days unused, is renewed while in use, and
  never lasts more than 30 days. Because the cookie is `SameSite=Strict`, opening a link to the board from
  another site (a chat message, say) shows the sign-in page once; signing in goes on to the page linked.
- Failed sign-ins (10 in 15 minutes) and failed API tokens (20 in 15 minutes) from one address are refused
  with 429 until the oldest ages out. The counters are in memory and restart with the server.

### What is different from local mode

- Pages that only make sense on one machine are not there and nothing links to them: the folder picker, adding
  a project by folder, creating `.register/`, the `.gitignore` and `.memory/` steps, taking a project off the
  list, and the "You" form. Projects are made with `register-server`; a person's name and code are theirs from
  `user add`.
- Every page and every POST needs a session. An unsigned page request goes to the sign-in page; an unsigned POST
  gets 401. The host check, the same-origin check on POSTs, the content security policy and the one script all
  apply as before. The pages are sent with `Cache-Control: no-store`.
- Writes made in the app are recorded in the file rows under the person (`salman-zafar/sz`) and in the card's
  history.
- There is no file watcher, because every change goes through the server, and no Git stale-memory check, because
  there is no project folder to ask. The Overview page shows `database project <id>` where it shows a folder.
- A page is drawn from a consistent read of the project that takes no write lock: it notes the project's
  revision, reads, and reads again if a write landed in between (after a few tries it waits its turn as a unit of
  work). A slow page never holds up a writer, and a writer never shows a page half a change.
- The board's Claim, Release and "Take over expired claim" buttons use the same operations as the API (below), so a
  lock is granted by the server and two people cannot both take a card. The card page lists who is watching it, and
  has Watch and Stop watching buttons.
- An open board hears of other people's changes at once: the browser's event stream reads the project's event log,
  so a move by one person or agent appears on another person's board without a reload, and a stream that was cut
  resumes from the last event it had.

### The JSON API

Versioned under `/api/v1`, for a sync client. Send `Authorization: Bearer <token>` and name the agent in
`X-Agent` (letters, digits and hyphens, up to 40; default `agent`; lowercased); the author recorded is
`<agent>/<code>`. Every error is `{"error": {"code": "...", "message": "..."}}`. The API reads no cookies and
sends no CORS headers, so a page on another site cannot use it. Paths are canonicalised (`normalizePath`); one
that leaves the register is `bad_path`. A project the caller is not in is `project_not_found`.

| Route | Answer |
| --- | --- |
| `GET /me` | 200 `{person: {name, code}, agent, by}` |
| `GET /projects` | 200 `{projects: [{id, name, rev}]}` |
| `GET /p/:p/rev` | 200 `{rev}` |
| `GET /p/:p/changes?since=N&limit=M` | 200 `{project_rev, changes: [{path, rev, deleted, by, hash, size}], more, next_since}`, oldest first, at most 1000 (default 500) |
| `GET /p/:p/files/<path>` | 200 the bytes, with `X-Register-Rev` and `X-Register-Hash`; 404 `file_not_found` when missing or deleted |
| `POST /p/:p/files:read` `{paths}` | 200 `{project_rev, files: [{path, rev, hash, size, content_base64}], missing, next}`; at most 100 paths and about 8 MB of content per call; `next` is the paths still to ask for, or null |
| `PUT /p/:p/files/<path>` with `If-Match-Rev: N` | 201 created (N = 0) or 200 replaced: `{path, rev, hash, size}` |
| `DELETE /p/:p/files/<path>` with `If-Match-Rev: N` | 200 `{path, rev, deleted}`; 404 `file_not_found` |
| `POST /p/:p/batch` `{ops: [{op: "put", path, content \| content_base64, if_rev}, {op: "delete", path, if_rev}]}` | 200 `{results, project_rev}`; all of it happens or none |
| `POST /p/:p/cards/:id/take` | 200 `{card, rules, rev}`; 409 `held`, `blocked_by_parent`, `finished`; 404 `card_not_found` |
| `POST /p/:p/cards/:id/release` `{status?, keep_watching?}` | 200 `{card, rules, rev}`; 403 `not_holder`; 422 `bad_status`; 409 `unfinished_children` |
| `POST /p/:p/cards/:id/refresh` | 200 `{card, rules, rev}`; 403 `not_holder` |
| `POST /p/:p/next` `{tags?, sprint?, include_subtasks?, parent?}` | 200 like `take`, or 204 when nothing is free |
| `POST /p/:p/cards/:id/subscribe`, `.../unsubscribe` | 200 `{subscribed, card}`; 404 `card_not_found` |
| `GET /p/:p/cards/:id/subscribers` | 200 `{card, subscribers: [{person, code, agent, by, cursor, since}]}` |
| `GET /p/:p/inbox?limit=N` | 200 `{events, more, ack_through}`: what changed on the cards the caller watches |
| `POST /p/:p/inbox/ack` `{through}` | 200 `{acknowledged, subscriptions_moved}`; 400 `bad_request` |
| `GET /p/:p/events?since=N&limit=M` | 200 `{events, more, next_since, last_event_id, project_rev}`, at most 500 (default 100) |
| `GET /p/:p/events/stream` | server-sent events, resumable with `Last-Event-ID` or `?since=` |

`If-Match-Rev` is the file's revision when the caller read it, `0` meaning "the file must not exist". A write
that finds another revision is `409 conflict`, with `current_rev` (0 if the file is missing), `current_hash` and
`project_rev` beside the error, and writes nothing. In a batch the error also says which operation failed
(`failed: {index, path}`) and nothing in the batch is applied. A file may not be larger than 5 MB, a batch
carries at most 8 MB and 100 operations, and a path may not repeat in one batch.

Other codes: 400 `bad_request`, `bad_path`, `bad_agent`, `too_many_paths`, `too_many_ops`, `duplicate_path`;
401 `unauthorized` (no token) and `invalid_token` (unknown, revoked, or the person is disabled: the answer is the
same); 403 for a write the server refuses (the write rule, below); 404 `project_not_found`, `file_not_found`,
`card_not_found`, `not_found`; 409 `conflict`, `path_conflict` (a file under a file, or on a folder); 413
`too_large`; 422 `malformed`; 428 `rev_required`; 429 `rate_limited`; 500 `server_error`.

### Locks and card operations

An agent should send the same `X-Agent` on every call: a lock belongs to the exact `<agent>/<code>`, so `claude-code` and
`claude-code-2` are two holders. A lock is still `claimed_by` and `claimed_at` in the task file, so every mirror of the register shows it. What the
server adds is that taking it is **atomic and enforced**. The four operations run as one unit of work on the
project, with the server's clock.

- **`take`** succeeds only if the card exists, is not `done` or `dropped`, is not blocked through its parent, and
  is unheld or its lock has expired (4 hours since the latest of `claimed_at` and the last change to the task or
  its memory; the same rule as the health page). It writes `claimed_by` as `<agent>/<code>` and `claimed_at`; a
  card that was `open` becomes `in progress`; taking over an expired lock writes the takeover note into the memory
  file; holding the card already is a success that refreshes the lock. It also subscribes the caller to the card.
  The answer carries the card (`id`, `title`, `status`, `tags`, `sprint`, `parent`, `claimed_by`, `claimed_at`,
  `task_path`, `memory_path` (the card's own, or its parent's for a subtask with none) and `memory_exists`), the
  project `rev`, and the **active mistake rules** that share a tag with the card (`id`, `rule`, `tags`, `path`), so an
  agent is handed its lessons with the card. A superseded or promoted mistake is not one. Matching ignores case; a
  card with no tags gets no rules. Twenty parallel `take` calls give one 200 and nineteen `409 held`, each naming
  the holder, since and when the lock runs out (`held_by`, `since`, `expires_at`).
- **`release`** is for the holder. `status` sets the status in the same step (`in review`, `done`, `open` ...; a
  parent cannot be `done` with an unfinished subtask). It ends the caller's subscription unless `keep_watching` is
  true.
- **`refresh`** extends the holder's lock.
- **`next`** picks the best free card for the caller and takes it in the same step. Free means `open` or
  `in progress` with no lock or an expired one, and not blocked through its parent: cards that are `in review`, or
  blocked in their own right, are not offered. Order: cards in the **active sprint** first, then the **backlog**;
  within each, the board's order (priority, then most recently updated). A card in a sprint that is not active is
  offered only when `sprint` names that sprint. `tags` **requires** a match: only cards carrying at least one of
  the tags (ignoring case) are considered, and there is no fallback to others. `include_subtasks: false` leaves
  subtasks out; `parent` offers only subtasks of that card. 204 means nothing is free.

A subtask blocked through its parent is worked out, never written: unblocking the parent makes it takeable with no
change to its file.

### The write rule

For writes through the API (`PUT`, `DELETE`, `batch`), decided inside the unit of work that makes the write, so the
check and the write cannot be separated (`src/team/write-guard.ts`):

- A card's **task file** and **memory file** may be changed only by the holder of its lock (the exact
  `<agent>/<code>`). Nobody may change them while the card is unheld; take it first. A holder of a subtask that has
  no memory file of its own may write its parent's memory file. Otherwise `403 not_holder`, naming the card and the
  holder. A card file cannot be deleted (`cannot_delete_card`); set it to `dropped`.
- `claimed_by` and `claimed_at` change only through take, release and refresh (`403 use_card_operations`), so a
  lock cannot be forged or stolen by editing the file.
- Any member may **create** a task file. The file name starts with the card's ID, `T-<YYYYMMDD>-<your code>-<n>`, or
  `<parent id>.<n>` for a subtask of an existing card that is not itself a subtask; the ID must be free (`409
  id_taken`), the file must parse, and it must be `open` and unheld (a new card is taken afterwards).
- Any member may add or change a **mistake** (its `task` must exist, `404 card_not_found`), a **sprint** (one
  active at a time, `409 active_sprint`) and **artifacts**.
- **Index files and everything under `history/`** are made by the server and cannot be written or deleted
  (`403 generated_file`). After every accepted change the index lines of the files it changed are brought up to
  date inside the same unit, so a write to a card also changes `tasks/index` and the project revision moves by more
  than the one file. Any path outside `tasks/`, `memory/`, `mistakes/`, `artifacts/` and `sprints/` is refused
  (`not_a_register_path`).
- A task, memory, mistake or sprint file whose front matter does not parse, lacks a required field or has an
  unknown status is refused with `422 malformed` and the reason.
- A refusal changes nothing: no file, no revision, no history line, no event. In a batch, one refused write refuses
  the whole batch.

The board keeps its rule: a person editing, moving or releasing a card someone else holds with a live lock must
confirm, and the events that change makes carry `override: "<the holder>"` in their data (also in the card's history
file), so the record shows whose lock was overridden.

### The event log, subscriptions and streams

Every accepted change is **one unit of work**: lock the project, read the register, run the checks and the writes,
bring the index lines up to date, diff the register with the snapshot code the history already uses, append the
differences to each card's `history/<id>.ndjson`, store them as rows with the project's next event ID, and commit.
Only after the commit are the events published on the in-process bus. If anything fails, none of it happened. The
card operations, the API writes and batches and the board's forms all go through the same wrapper
(`ProjectFiles` in `src/team/project-files.ts`), which is the only way the server touches a project's files; a test
checks that.

An **event** has an `id` (1, 2, 3 ... per project, with no gap), `at`, `actor` (`<agent>/<code>` for the API,
`<name>/<code>` for the board), `type` (`created`, `changed`, `claimed`, `released`, `memory`, `mistake`, `child`,
`sprint`), `task`, `data` (the same shapes as a line of the history file) and `rev` (the project revision after the
change). `GET events` lists them after an ID in pages; `GET events/stream` sends them as server-sent events, the
event ID as the SSE `id`, with a comment line as a heartbeat (every 20 seconds, which also looks at the log again).
A client that reconnects with `Last-Event-ID` (or `?since=`) gets exactly the events it missed; with neither it
starts at the end. The board's own stream (`/p/:p/events`, session cookie) reads the same log.

**Subscriptions** are per person, agent and card. Taking a card subscribes the caller; releasing ends it unless
`keep_watching`; `subscribe` and `unsubscribe` watch without holding. A subscription to a parent covers its
subtasks, including ones made later. The **inbox** is every event on the caller's watched cards (and their
subtasks) after each subscription's cursor, **leaving out the caller's own actions**, oldest first, each with a
one-line `text`. Reading it does not move the cursor: send the highest ID you read to `inbox/ack`, which moves the
cursors (never back, never past the last event). That is what a hook or an MCP tool will call, so that an agent
learns at its next step what changed on the cards it cares about.


### Not built yet

- Delivery across several server processes. The wake-up for an open stream is the in-process bus; a second server
  process on the same database would not tell the first about a change until the first looks at the log again
  (the heartbeat does, every 20 seconds). PostgreSQL `LISTEN/NOTIFY` and polling are part 4.
- Webhooks (part 4).
- The sync client, the offline queue and the generated-index handling on the client side (part 5), the hook that
  prints unseen events and the MCP tools `next_card`, `take`, `release`, `changes`, `subscribe` (part 5).
- Skills and blocks for team mode, the Dockerfile, and the backup guide.

## Try it with demo data

    npm run demo -- /path/to/an/empty/folder

This writes a made-up project register into `<folder>/.register`: two sprints (one
active, one closed), about 25 tasks in every stage with tags and priorities,
subtasks in mixed states, one blocked card with subtasks, live and expired claims
held by different agents, memory files, a few mistakes with rules, a card with a
very long title and enough history to fill a timeline. It goes through the same
write functions the app uses, then moves the history times and the files' modified
times back so the claims and the timeline look lived in. Add the folder as a
project on the Projects page to look at it. It refuses a folder that already has
tasks. The expired claims are meant to show up as health warnings; there are no
others, and a test checks that.

## Develop

    npm test
    npm run typecheck

`src/core/` has no web code, timers or folder watching, so a command-line tool
can reuse it. `src/server/` is a Hono app that renders pages on the server;
`src/server/static/board.js` is the one script. `src/watcher.ts` decides when to
look at a register; what counts as a change is in `src/core/snapshot.ts`.
`src/core/bus.ts` is the `EventBus` interface and its in-process implementation.
`src/projects.ts` keeps the project list.

### How storage is layered

Core never touches the disk. It reads and writes a register through one interface,
`RegisterFiles` in `src/core/files.ts`: paths relative to the register root with
forward slashes, and methods to list a folder, read text or bytes, stat, check
existence, write a whole file, append text and remove. Every method is async, so an
implementation over a network database fits. Every core function that reads or writes
a register takes a `RegisterFiles` first; `Register.files` carries it for checks that
need a file.

Beyond reading and writing, the interface has four things a database needs:

- **Revisions.** Where `files.revisions` is true, a register has one counter that goes up
  by one for every file a write, append or remove changes, and each file remembers the
  revision at which it last changed (`stat(path).rev`). `currentRev()` and
  `changedSince(n)` (path, revision, deleted) let a mirror ask what changed. A write can
  be conditional on the revision (`ifRev`, with 0 meaning "must not exist yet") as well
  as on the content hash (`ifHash`); both throw `ConflictError`.
- **Who.** `write`, `append` and `remove` take an optional `by` identity that an
  implementation may record.
- **Units of work.** `files.exclusive(fn)` runs `fn` so that no other writer on the
  register runs between its first and last step. Core's read-then-write operations use it.
  Nesting is supported: a call made inside `fn` joins the running unit.
- **Remove.** Core never deletes, but a mirror must be able to say a file an agent
  deleted is gone.

The implementations:

- `DiskFiles` (`src/core/disk-files.ts`) is a `.register/` folder. It is where path
  confinement lives (`resolveInside` in `src/core/paths.ts`: no `..`, no link out of
  the folder), and where a file is written by a temp file and a rename. `diskFiles(root)`
  gives one shared instance per folder, which the server and the watcher both use. It has
  no revisions (`revisions` is false; the revision calls throw `UnsupportedError`) and does
  not record `by`: a folder has nowhere to keep them. `exclusive` is an in-process queue; it
  does not guard against another process and cannot roll back.
- `MemoryFiles` (`test/memory-files.ts`) keeps files in a Map. It exists for tests: the
  core suites run on all the implementations, so core is shown not to depend on the disk.
  It numbers changes and records `by`. Tests of the disk itself (links, escapes, rename,
  permissions) run on `DiskFiles` only.
- `SqlFiles` (`src/sql/sql-files.ts`) is one project's register as rows in a database.
  It lives outside core, with the thin database layer (`src/sql/db.ts`: `run`, `get`,
  `all`, `transaction`), a SQLite driver on Node's built-in `node:sqlite` and a PostgreSQL
  driver on `pg` (loaded only when a PostgreSQL connection is asked for), and numbered
  migrations (`src/sql/migrations/`, recorded in `schema_migrations`). Every write is one
  transaction that takes the project's write lock, checks its conditions and bumps the
  revision, so two writers with the same expectation cannot both succeed; `exclusive` holds
  that transaction open for a whole unit of work and rolls everything back if it throws.
  Nothing opens a database unless you ask for one: plain-file use is unchanged.

`npm run sql:import -- <register folder> <sqlite file> <project id>` and
`npm run sql:export -- <sqlite file> <project id> <folder>` copy a register into a SQLite
database and back, for trying `SqlFiles` by hand. They are developer tools; `register-server project import` and `export` do the same for a server.

The shared core suites run on disk, memory and SQLite in every run. Set
`TEST_POSTGRES_URL` (a connection string to a throwaway database) to run them, and the
SQL tests, on PostgreSQL too; each file of tests makes a schema of its own and drops it.

`src/core/` imports nothing from `node:fs`, `node:path`, `node:os`, web code or a database
driver, except `disk-files.ts`, `paths.ts` and `git.ts` (which asks the project's Git
repository); `test/core-isolation.test.ts` fails if that changes. What happens outside the
register (the project list, the folder picker, `.gitignore`, `.memory`) stays on plain `fs`.
