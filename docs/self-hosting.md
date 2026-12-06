# Running a team server

This guide takes a team lead from nothing to a shared board that several people and
their coding agents use. It is optional. The convention works with folders and
markdown alone, and a team can share `.register/` through storage it already has
(see [`SPEC.md`](../SPEC.md), section 2). Run a server when you want locks that are
enforced, live updates on a board, and news that reaches an agent at its next step.

Everything here runs on your own machine. The server makes no outbound calls except
to webhook addresses you give it, and it has no telemetry.

The reference for every command, route and setting is [`app/README.md`](../app/README.md).
This guide is the path through it.

## What you need

- A Linux, macOS or Windows machine that stays on and that your team can reach: a
  small virtual machine is enough. (Windows has not been tested.)
- Docker with Compose v2 (`docker compose version`). Without Docker, see "Without
  Docker" at the end.
- A host name for it, such as `board.example.com`, and a reverse proxy that ends
  HTTPS in front of it. The server does not do TLS itself.
- On each teammate's machine: Node 20 or later, and a clone of this repository for
  the `register` command.

## 1. Start it

```bash
git clone <this repository> agent-register
cd agent-register/app
cp .env.example .env
```

Open `.env` and change it:

- `POSTGRES_PASSWORD`: a long random password. `openssl rand -hex 24` makes one.
  Keep to letters and digits.
- `AGENT_REGISTER_ALLOWED_HOSTS`: the host name people will use, such as
  `board.example.com`. The server refuses a request for any other name (this stops
  another website from pointing a name at it). `localhost` is always allowed.
- `AGENT_REGISTER_PUBLIC_URL`: `https://board.example.com`. Leave it empty to try
  the server on `http://localhost:4747` first.

Then start it:

```bash
docker compose up -d --build
docker compose ps
curl http://localhost:4747/healthz
```

`docker compose ps` shows `db` and `server` as `healthy`, and `/healthz` answers
`{"status":"ok"}`. That answer needs no sign-in and says nothing about your
projects. It is `503` when the database does not answer.

What this started: the server, and PostgreSQL 16 on a private network with no route
out and no port on the host. The server listens on port 4747 of the host's
loopback address only (`REGISTER_BIND` and `REGISTER_PORT` in `.env` change that).
Both restart unless you stop them. The database lives in the `db-data` volume.

If you would rather use SQLite and a single container, the comment at the top of
`compose.yaml` shows the `docker run` command. Everything below works the same;
replace `docker compose exec server` with `docker exec agent-register`.

## 2. The first person, a project and its members

The `register-server` command runs inside the container:

```bash
docker compose exec server register-server user add "Your Name"
```

It prints a **code** (for example `yn`) and a **token**. The token is shown once.
Copy it now: only its hash is stored. The code stands in for initials in the IDs of
that person's cards and in their locks.

```bash
docker compose exec server register-server project add web-app "Web app"
docker compose exec server register-server project member add web-app yn
docker compose exec server register-server project list
```

A project ID is lowercase letters, digits and hyphens. A person sees only the
projects they are a member of. Add the rest of the team the same way
(`user add`, then `project member add`) and give each person their token privately.
Make another token for the same person with `token add <code> <label>`, and stop one
with `token revoke <token id>`. `user disable <code>` ends a person's access.

## 3. Bring an existing register across

If the project already has a `.register/` folder, import it once, before anyone
links to it. The project must have no files yet.

```bash
chmod -R a+rX /path/to/project/.register
docker compose run --rm -v /path/to/project/.register:/import:ro \
  server project import web-app /import
```

The container runs as an unprivileged user (user ID 1000), so the folder must be
readable by it; the `chmod` does that. You may also point at the project's root
folder, and the command finds `.register/` in it. Files that a sync client keeps
(names starting with a dot, and `SYNC-NOTES.md`) are left out. Each file keeps its
modified time, because the age of a claim is worked out from it.

Open `http://localhost:4747` on the server machine, paste the token, and check that
the project is there. (Step 4 puts it behind HTTPS for everyone else.)

## 4. Put HTTPS in front

Tokens and session cookies cross the network, so do not let anyone use the server
beyond a trusted network over plain `http`. The simplest reverse proxy is
[Caddy](https://caddyserver.com/docs/install), which gets and renews a certificate
by itself. With DNS for `board.example.com` pointing at this machine and ports 80 and
443 open, a `Caddyfile` of three lines is enough:

```
board.example.com {
    reverse_proxy 127.0.0.1:4747
}
```

Run `caddy run` (or the service from Caddy's installer). Then tell the server its
public address, and that a proxy of your own is in front, in `.env` and
`compose.yaml`:

- In `.env`: `AGENT_REGISTER_ALLOWED_HOSTS=board.example.com` and
  `AGENT_REGISTER_PUBLIC_URL=https://board.example.com`. The public address marks
  cookies `Secure` and is the origin the server accepts for form posts.
- In `compose.yaml`, under `server: environment:`, uncomment
  `AGENT_REGISTER_TRUST_PROXY: "1"`. The server then takes the client address, for
  its limit on failed sign-ins, from the proxy's `X-Forwarded-For` header. Do this
  only when a proxy of your own is in front, and not otherwise: anyone could then
  choose their own address.

Apply it with `docker compose up -d`. Open `https://board.example.com`, paste the
token and the project is on the board. If your proxy runs in a container, put it on
the `edge` network and point it at `server:4747` instead.

## 5. What each teammate does

Once, on their machine:

1. Install the command. In the `app/` folder of a clone of this repository:
   `npm install && npm link`. That puts `register` on the PATH.
2. Log in: `register login https://board.example.com`. The token is read from the
   `AGENT_REGISTER_TOKEN` variable or typed on standard input, never taken from an
   argument, so it does not land in shell history. It is stored in
   `~/.agent-register/credentials.json`, readable by the user only.
3. In the project folder: `register link web-app`. This records the server and
   project in `.register/.link.json` (no token in it) and prints the person's code.
4. In the project's `AGENTS.md`, from the block in
   [`AGENTS-BLOCK.md`](../AGENTS-BLOCK.md), set `Initials:` to **that code**. The
   server refuses a new card whose ID carries another code. Set `Sync:` to
   `register sync`.
5. Run `register sync`. The folder is now a mirror of the project.

Each day: leave `register sync --watch` running in a terminal beside the agents, or
let the agents run `register sync` as the block tells them. Optionally add the hook
that tells an agent at the start of each step what others changed
([`app/hooks/`](../app/hooks/)). An agent that has never heard of the server and only
follows the block still works: it edits files, and the client turns an edit of
`claimed_by` into taking the card.

Two rules for agents, both in the skills: use the same agent name for the whole of a
task (a lock belongs to the exact `<agent>/<code>`), and read
`.register/SYNC-NOTES.md` if it exists. It is how an agent learns that the server
refused something it did.

## 6. Webhooks (optional)

A webhook posts a project's events to an address, so that a chat bot or a CI job
hears of a change at once. They are added on the command line, because giving the
server an address to call is a decision about your network:

```bash
docker compose exec server register-server webhook add web-app https://hooks.example.com/register --types created,changed
docker compose exec server register-server webhook test <webhook id>
```

The command prints a signing secret once. Every request is signed with it; the
receiver should check the signature, and treat the event ID as the key so that a
repeated delivery is ignored (the app README has an example). A delivery is retried
for up to 24 hours.

By default the server refuses to send to a loopback, private, link-local or similar
address, so that a webhook cannot be used to reach into your network. If your
receivers are on your own network, add `AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE: "1"`
to the server's environment in `compose.yaml`. That lifts the rule for every
webhook, so whoever can add one can then make the server call anything it can
reach.

## 7. More than one server process

Several server processes can share one PostgreSQL database, for example behind a
load balancer. Every write is already safe between them; the processes tell each
other about new events through PostgreSQL `LISTEN/NOTIFY`. Each runs a webhook worker,
and a delivery is taken by exactly one of them. Start another with the same
environment on another machine, or another container with no host port of its own
behind your proxy. The compose file runs one, because one is enough for a team.

SQLite is one file on one machine. Several processes on that machine can share it
(they notice each other's changes by looking about once a second), but processes on
different machines cannot.

## 8. Backup, restore and upgrade

### Backup

```bash
umask 077
docker compose exec -T server register-server backup - > backup-$(date +%F).arbak
```

One file, the same for SQLite and PostgreSQL, holds every project and every file with
its revision, the people, token hashes, project membership, the event log,
subscriptions, webhooks and their deliveries. It leaves out browser sessions
(everyone signs in again after a restore; tokens still work). The command's own
account of what it wrote goes to standard error.

The file contains the signing secrets of your webhooks in the clear and the hashes
of tokens. Keep it as private as the database: encrypt it before it leaves the
machine, and keep it somewhere other than the machine it came from. Make backups on
a schedule (a nightly `cron` job running the command above is enough) and try a
restore on a spare machine now and then. A backup you have not restored is a hope.

On SQLite a backup holds the database's write lock while it runs, which is seconds
for a typical register; writers wait. On PostgreSQL it reads a consistent snapshot
and blocks nobody.

### Restore

A restore refuses a database that already has anything in it. To restore into a new
server, start the stack (step 1) and run:

```bash
docker compose stop server
docker compose run --rm -T server restore - < backup-2026-10-08.arbak
docker compose start server
```

To replace what an existing server holds, add `--force` (`restore - --force`). That
deletes everything in it first. The whole restore is one transaction: a damaged or
cut-short file changes nothing. A file made by a newer version of the server is
refused; upgrade the server first.

The same file restores into SQLite or into PostgreSQL, whichever made it, so this is
also how a team moves from one to the other.

### Leaving with all your files

`project export` writes a project out as a complete `.register/` folder, every file
in it, ready to commit to Git or to put in shared storage. The target folder must be
empty:

```bash
mkdir out
docker compose run --rm --user "$(id -u):$(id -g)" -v "$PWD/out:/out" \
  server project export web-app /out
```

### Upgrade

```bash
git pull
docker compose up -d --build
```

Take a backup first. The database schema is brought up to date when the server
starts, and `docker compose logs server` shows it. There is no automatic way back to
an older schema: to go back, restore a backup made before the upgrade into the older
version. Rebuild now and then with `docker compose build --pull` to pick up fixes in
the base image.

## 9. What the server stores, and what it does not do

It stores, in the database: projects; every register file with its content and
revision, who changed it and when; people (name and code); the SHA-256 of each token
and of each session, never the token itself; project membership; the event log;
subscriptions; webhooks, with their signing secrets in the clear because the server
signs with them; and the delivery queue. Nothing is encrypted at rest by the server,
so use disk encryption if you need it.

It does not call anything but the webhook addresses you configured. It has no
telemetry, no update check and no licence check. It never writes a token or a
webhook secret to a log.

## 10. Security checklist

- **Bind address.** Leave `REGISTER_BIND` at `127.0.0.1` so that only the proxy on
  the same machine reaches the server. Never publish the PostgreSQL port.
- **Allowed hosts.** List exactly the names people use. A request for any other name
  is refused.
- **HTTPS.** Always, beyond a trusted network. Set `AGENT_REGISTER_PUBLIC_URL` to the
  `https` address so cookies are `Secure`.
- **Tokens.** One per person per tool or machine, so one can be revoked alone. Never
  put one in `AGENTS.md`, a file in the project, a chat or a shell argument. They are
  shown once.
- **The database password.** Long, random, only in `.env`, which is not committed.
  Make `.env` readable by its owner only (`chmod 600 .env`).
- **Who can run the command.** Anyone who can run `docker compose exec` on the
  host, or who holds the database URL, can add themselves as a person and read
  everything. Treat access to the Docker group and to `.env` as server admin.
- **Webhooks.** Leave the private-address rule on unless your receivers are on your
  own network, and then understand what you have turned off.
- **Proxy trust.** Turn on `AGENT_REGISTER_TRUST_PROXY` only behind a proxy of your
  own.
- **Backups.** They hold webhook secrets and token hashes. Encrypt them, and limit who
  can read them.
- **Updates.** Rebuild the image to take base-image fixes.

## 11. Limits

- No TLS in the server, no sign-up, no passwords, and no permissions finer than
  "this person is a member of this project". Every member can read and write
  everything in it.
- No automatic merge. If a file changed on both sides, the server's version wins and
  the agent's is saved aside with a note.
- One database. There is no replication or failover built in; use PostgreSQL's own
  tools if you need them.
- A file may be at most 5 MB; one request carries at most 8 MB and 100 files.
- The failed-sign-in counters are in memory and start again when the server does.
- A restore should be done with the server stopped; a running server does not know
  its data changed under it.
- It has been tested by the project's own test suite on SQLite and on PostgreSQL 16,
  and by following this guide on one machine. It has not been load-tested or run for
  months with a real team. Windows is untested.

## Without Docker

You need Node 22.5 or later for SQLite (20 or later is enough for the local board).

```bash
cd app
npm install
export AGENT_REGISTER_DB=./team.db        # or a postgres:// address
npm run -s register-server -- user add "Your Name"
npm run -s register-server -- project add web-app "Web app"
npm run -s register-server -- project member add web-app <your code>
HOST=0.0.0.0 AGENT_REGISTER_ALLOWED_HOSTS=board.example.com \
  AGENT_REGISTER_PUBLIC_URL=https://board.example.com \
  npm run -s register-server -- serve
```

Run it under a service manager of your choice so that it restarts, and put the same
reverse proxy in front. The rest of this guide applies unchanged: the commands are
the same without the `docker compose exec server` in front.
