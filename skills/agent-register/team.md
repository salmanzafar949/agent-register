# Working in a project linked to a team server

Read this when `.register/.link.json` exists. The register is then a mirror of a
project on a server the team runs. The files are still where content is read and
written: you read and edit `.register/` as always. The server adds locks that it
enforces, and a sync client keeps your folder equal to the server's.

A linked project has no quick path for small changes yet: the server does not
carry `.register/log`. Every change is a full task.

You need no tool for this. If the `register` command is on the PATH, it makes
some steps easier; if it is not, the steps in the main skill work as written.
Check with `register status` (it says who you are and what you hold).

## The loop, with a server

1. **Sync.** Run the Sync command from AGENTS.md (it will be `register sync`) at
   the start, at each checkpoint and at the end. A sync pulls other people's
   changes and sends yours.
2. **Read `.register/SYNC-NOTES.md` if it exists**, before anything else, and do
   what it says. It is written when the server refused something you did. Delete
   it when you have read it.
3. **Take a card.**
   - With the command: `register next` takes the best free card for you and
     prints it, the paths of its files and the mistake rules that match its tags.
     `register take <id>` takes a card you already know. Follow every rule
     printed with the card; they are the matching `active` lines of
     `mistakes/index`.
   - Without the command: set `claimed_by` and `claimed_at` in the task file, as in
     the main skill, then **sync at once, before any work**. The client reads that
     as a request to take the card, and the server grants or refuses it then. The
     name you write is replaced by your real one. If the sync restores the file and
     writes `SYNC-NOTES.md`, someone else holds the card: pick another one.
4. **Work, and checkpoint** as in the main skill. Write the memory file at each
   milestone, and sync after it.
5. **Finish.** Write the memory file first, then empty the claim, then sync. A
   card that is no longer held cannot be written to, so memory written after the
   claim is emptied is refused. With the command, `register release <id>
   --status "in review"` does the last step. If you claimed, worked and emptied
   the claim without ever syncing, the client takes the card for you, sends your
   work and releases it ("Took T-..., sent your changes and released it"), unless
   someone else got there first or the card is done or blocked; syncing right after
   the claim avoids finding that out late.

## One agent name

The server records what you do as `<agent>/<code>`, and a lock belongs to that
exact name. `claude-code/sz` and `claude-code-2/sz` are two holders, and the
second cannot write to a card the first holds. Use one name for the whole task and
for every later session on it. The client takes it from `--agent`, then the
`AGENT_REGISTER_AGENT` variable, then the name chosen when the folder was linked.
Whatever name you type into `claimed_by` is replaced by that one. The folder
remembers the name each card was taken with and keeps using it for that card, and
says so ("Using the name claude for T-..."). If a refusal says the card is held by
your own code under another name, release it with `register release <id> --agent
<that name>`, or carry on with that name.

`Initials:` in AGENTS.md is the code the server gave your user. A new card or
mistake must carry it in its ID. The server refuses one that carries another.

## What the server owns

- **Index files and `history/` are made by the server.** If you edit an index line
  by hand it is replaced at the next sync, without a warning. Still keep your own
  task's index line right, as the main skill says, so a mirror that is read
  without the server is correct; just do not rely on your edit staying.
- **Only the holder writes a card's task file and memory file.** Take the card
  first.
- **Names that belong to the client** and are not register content: files and
  folders starting with a dot (`.link.json`, `.conflicts/`) and `SYNC-NOTES.md`.
  Do not edit them, move them or list them in an index.

## When a change is refused

You find out from the output of `register sync` (it exits with 3), from
`SYNC-NOTES.md`, or from a hook that prints it. The file you changed has been put
back to the server's version. What you wrote is saved under
`.register/.conflicts/`. Do not make the same edit again; it will be refused for
the same reason.

| The note says | It means | Do |
| --- | --- | --- |
| held, or not the holder | Someone else holds the card (or you, under another name). | If someone else holds it, pick another card (`register next`) or tell the user and wait. If the note says it is your own lock, release it under that name. |
| done, or blocked through its parent | The card cannot be taken, so your changes to it were not sent. | Pick another card. Open a new card for new work. |
| malformed | The file does not parse, or its `status` is not one of the six. | Fix the file from the format in [formats.md](formats.md) and sync. |
| unfinished children | You set a parent `done` while a subtask is not finished. | Finish or drop the subtask first. |
| ID taken, or wrong initials | Your new card's ID is used, or does not carry your code. | Rename the file and the `id:` inside it with the next free number and your code, and sync. |
| cannot delete a card | Task files are never deleted. | Set `status: dropped`. |
| the file changed on the server while you edited it | Two edits of one file. The server's wins. | Read the server's version, add your change to it again, and sync. Your version is in `.conflicts/`. |

If a refusal is not one of these, or you cannot tell what to do, stop and ask the
user. Do not work around it by writing to files that are not yours.

## Offline

If the server cannot be reached, `register sync` says so and changes nothing.
Carry on in the files. Your edits are sent at the next sync that reaches the
server. A claim you wrote by hand while offline is taken then, if the card is
still free. If it is not, you will be told; do not assume you hold it.

## News

If the project runs `register hook` (or the MCP tool `changes`), you are told at
the start of a step what others changed on cards you watch, such as a status
change or a new mistake. Read it. If it concerns your card, check the file before
you carry on.
