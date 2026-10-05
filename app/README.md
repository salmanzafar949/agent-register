# Agent Register viewer

A local web app for browsing and editing a project's `.register/` folder. It is
optional: the convention is plain files and works without it.

## Run it

    cd app
    npm install
    npm start

Open http://localhost:4747. Set `PORT` to use another port. Node 20 or later.

## Use it

1. Under **You**, enter your initials and, if you like, a name. The initials go
   into new task and mistake IDs. Claims you make are written as
   `<name>/<initials>`, with the name in lowercase and hyphens for spaces, or
   `viewer/<initials>` when no name is saved. Without initials you can read and
   edit, but not create a task, record a mistake or claim.
2. Under **Add a project**, give a name and the path to a project folder. If the
   folder has no `.register/`, the app asks before creating one.
3. Open the project to see its tasks, memory, mistakes, artifacts, search and
   health warnings. Nothing is imported or copied: every page reads the files as
   they are on disk, so a refresh shows what agents last wrote.

The project list and your identity are saved in `~/.agent-register/projects.json`
(set `AGENT_REGISTER_HOME` to keep them in another folder). Removing a project
only takes it off that list.

## What you can change

- **Tasks:** create, edit the title, status, tags and body, add a child, claim
  and release. A new task starts `open` and unclaimed. Claiming an open task
  makes it `in progress`. A child added here is a subtask with its own file. A
  task cannot be saved as `done` while a subtask is unfinished, and a subtask
  cannot be claimed while its parent is `blocked`.
- **History:** every change made here is added to
  `.register/history/<task id>.ndjson`, under your name and initials.
- **Memory:** write or edit a task's memory file, including the agent, the
  commit and the optional phase.
- **Mistakes:** record one for a task, and edit its status, tags,
  `superseded_by`, `promoted_to` and body. The first sentence under "Rule for
  next time" becomes the mistake's line in `mistakes/index`, so a new mistake
  must have one.
- **Artifacts:** read-only.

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
  one.

## Health

The Health page lists expired claims, index lines that point at missing files,
files with no index line, index lines that disagree with their file, broken and
one-way links, duplicate IDs, malformed files, active mistakes with no rule, and
memory written more than 20 commits behind HEAD.

## Safety

The server listens on `127.0.0.1` only and refuses requests for any other host
name. It reads and writes only inside each project's `.register/`, sends no
JavaScript to the browser, sanitises rendered markdown, and rejects form posts
that do not come from its own origin. It has no accounts: anyone who can reach
the port on your machine can use it.

## Develop

    npm test
    npm run typecheck

`src/core/` has no web code, so a command-line tool can reuse it. `src/server/`
is a Hono app that renders pages on the server; `src/projects.ts` keeps the
project list.
