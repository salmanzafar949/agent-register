# Register Viewer — Design

Date: 2026-10-03 · Status: approved

## Purpose

Agent Register stores tasks, artifacts, memory and mistakes as plain files in a
project's `.register/` folder ([SPEC.md](../../../SPEC.md)). Reading them today
means opening files by hand. The viewer is a local web app where a developer adds
a project by pointing at its folder and can then list, open, search and edit
everything in its register.

Success: after `npm start`, a developer adds a project path and, without any
import step, sees its tasks, memory, mistakes and artifacts, can follow the links
between them, sees what is wrong with the register, and can create or edit tasks
and mistakes without breaking the rules agents rely on.

## Decisions

| Question | Decision |
| --- | --- |
| Where it lives | `app/` in this repo |
| Stack | TypeScript, Hono on Node, server-rendered Hono JSX, no frontend build step |
| Where it runs | Locally, bound to `127.0.0.1`, default port 4747 |
| What "import" means | Nothing is copied. A project is a name plus a path; every request reads `.register/` from disk |
| First version scope | List and view, linked navigation, filter and search, health warnings, editing |

## Architecture

```
app/
├── package.json
├── src/
│   ├── core/          # read, validate and write a .register/ folder; no web code
│   ├── projects.ts    # the project list
│   ├── server/        # Hono routes and JSX views
│   └── main.ts        # starts the server
└── test/
```

### core

Pure functions over a register path. No dependency on Hono, so the Phase 2 CLI
can import it.

- **Parse:** read a markdown file into front matter plus body; read an `index`
  file into lines of `id | title | status | last updated | path`.
- **Load:** given a register path, return its tasks, memory files, mistakes and
  artifacts. A file with malformed front matter is returned with an error flag
  and its raw text, never thrown.
- **IDs:** produce the next task or mistake ID for a date and initials
  (`T-<YYYYMMDD>-<initials>-<n>`), and the next child ID (`<parent>.<n>`).
- **Write:** create or update a task, mistake or memory file, then update that
  entry's index line. Writes go to a temp file and are renamed into place.
- **Health:** return the list of warnings described below.
- **Search:** plain-text, case-insensitive search across a register's files,
  returning file, line number and a snippet.

Files are the source of truth. Lists are built from front matter; `index` files
are read only to compare against the files in health checks, and written only to
keep an entry's own line current.

### projects

The project list is stored in `~/.agent-register/projects.json` as an array of
`{ id, name, path }`, where `id` is a slug of the name and `path` is the
project's root folder. The same file holds the user's `initials` and display
name, used for new IDs and for claims made from the UI. The location can be
overridden with the `AGENT_REGISTER_HOME` environment variable, which tests use.

- **Add:** validate that the path exists and is a directory. If it contains
  `.register/`, add it. If not, show a confirmation offering to create the four
  folders and their `index` files; add the project only after that.
- **Remove:** delete the entry from the list. Files on disk are never touched.

### server

Routes, all under one Hono app:

| Route | Page |
| --- | --- |
| `GET /` | Projects with task and warning counts; add-project form |
| `POST /projects`, `POST /projects/:p/remove` | Add and remove a project |
| `POST /settings` | Save the user's initials and name |
| `GET /p/:p` | Overview: tasks by status, live claims, recently updated, warnings |
| `GET /p/:p/tasks` | Task table, filtered by `status`, `tag`, `claimed_by` query params |
| `GET /p/:p/tasks/:id` | Task detail: fields, rendered body, children, links to memory, artifacts and mistakes |
| `GET /p/:p/memory`, `/memory/:taskId` | Memory list and detail, linked to the task |
| `GET /p/:p/mistakes`, `/mistakes/:id` | Mistake table filtered by `status` and `tag`; detail linked to its task and to `superseded_by` |
| `GET /p/:p/artifacts`, `/artifacts/*` | Artifacts grouped by task; one file |
| `GET /p/:p/search?q=` | Search results |
| `GET /p/:p/health` | All warnings |
| `GET`/`POST` `.../new` and `.../edit` | Create and edit forms for tasks, mistakes and memory |
| `POST /p/:p/tasks/:id/claim`, `/release` | Claim and release a task |

Artifact display by type: markdown is rendered, other text is shown as
preformatted text, images are shown inline, anything else is offered as a
download.

## Editing

- **Tasks:** create (ID generated from today's date, the user's initials and the
  next number), edit front-matter fields and body, add a child, claim, release.
- **Mistakes:** create and edit, including `status`, `superseded_by` and
  `promoted_to`.
- **Memory:** create or edit the memory file of a task.
- **Artifacts:** read-only.
- **No delete.** A task is set to `dropped`; a mistake is set to `superseded`.

Forms have inputs for front-matter fields and a textarea for the markdown body.
Every save sets `updated` to today, writes the file, and rewrites only that
entry's line in the relevant index, leaving other lines and their order alone.

Because agents write the same files:

- **Stale-edit check.** Each edit form carries a hash of the file as it was
  loaded. A save whose hash no longer matches the file on disk is rejected, and
  the form is shown again with the current content and the user's unsaved text.
- **Claim warning.** Editing a task with a live claim held by someone else needs
  an explicit confirmation. A claim is live for 4 hours after `claimed_at` or the
  last update, as in SPEC.md section 6.

## Health warnings

| Warning | Condition |
| --- | --- |
| Expired claim | `claimed_by` is set and the claim is older than 4 hours |
| Missing file | An index line's path does not exist |
| Not indexed | A file has no line in its folder's index |
| Index out of date | An index line's title or status differs from the file |
| Broken link | A task's `memory`, `artifacts` or `mistakes` entry does not exist, or a mistake's `task` or `superseded_by` does not exist. A task's memory file is only expected once the task has left `open` |
| Stale memory | A memory file's `commit` is more than 20 commits behind HEAD, or is not in the repository. Skipped when the project is not a Git repository |
| Malformed file | Front matter is missing or cannot be parsed, or a required field is absent |

Warnings appear on the health page, as a count on the project list and
overview, and beside the affected entry in lists.

## Safety

- The server binds to `127.0.0.1` only and rejects requests whose host name is
  not `localhost` or a loopback address.
- Pages send no JavaScript to the browser; filters are GET forms and edits are
  POST forms.
  (Replaced by the script rule in `2026-10-06-live-board-design.md`: one first-party script, and every action still a plain form.)
- Every file path from a request is resolved and must stay inside the project's
  `.register/`; otherwise the request is rejected with 400.
- Rendered markdown is sanitised before it is sent to the browser.
- POST requests are rejected unless their `Origin` matches the server's own.

## Error handling

- Unknown project, task or file: 404 page with a link back.
- A project whose path or `.register/` no longer exists: shown in the project
  list with an error state and still removable.
- Malformed files: listed with a warning and viewable as raw text.
- Write failures: the form is shown again with the error and the user's input.

## Testing

Vitest, written test-first.

- **core:** unit tests against fixture registers built in temp folders, covering
  parsing, loading, ID generation, each write operation and its index update,
  each health warning, the stale-edit check and search.
- **projects:** add, remove and init against a temp `AGENT_REGISTER_HOME`.
- **server:** route tests through Hono's in-process `app.request()`, covering
  each page, filters, form submissions, path-confinement rejection and the origin
  check.

## Dependencies

`hono`, `@hono/node-server`, a YAML front-matter parser, a markdown renderer and
an HTML sanitiser at runtime; `typescript`, `tsx` and `vitest` for development.

## Out of scope

Accounts and multi-user access, running the storage sync command, live updates
without a page refresh, search over MCP, hosted deployment, deleting files, and
editing artifacts.
