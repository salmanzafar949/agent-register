# Hooks for tools other than Claude Code

`register hook` is one command that does everything a tool needs at the start of a session and before a step:

- brings `.register/` up to date with the team server and sends what was edited,
- prints a few plain lines about what changed on the cards the agent watches, and anything the server refused,
- prints nothing at all when there is nothing new, and always exits 0, so it can never stop a step.

Use the same `--agent` name every time for one tool (a lock belongs to the exact `<agent>/<your code>`, and the news
is kept per agent name). If the tool lets you set the name once at link time, `register link <project> --agent codex`
does that for the folder, and the hook then needs no flag.

## A tool with a hook that can add a command's output to what the model sees

Run `register hook --agent <name>` at session start and, if the tool allows, before each prompt or step.
`claude-code-settings.json` in this folder is the Claude Code form (a `SessionStart` and a `UserPromptSubmit` hook).
Claude Code adds a hook's printed lines to the conversation.

## A tool that only runs one command at the start of a session

Run the same command once, and tell the agent in its instructions to run `register sync` after it edits files in
`.register/` and to read `.register/SYNC-NOTES.md` if that file exists (the client writes it only when the server
refused something; it says what to do and the agent deletes it once read):

    register hook --agent <name>

The folder is also kept current by `register sync --watch` in a terminal beside the tool; with that running, edits
are sent and other people's changes arrive within a couple of seconds and the agent needs no command at all.

## A tool that speaks MCP

`register mcp --agent <name>` is an MCP server (standard input and output) with `next_card`, `take`, `release`,
`refresh`, `subscribe`, `unsubscribe`, `changes` and `sync`. The `mcpServers` entry in `claude-code-settings.json` is
the shape most tools accept; run it from the project folder, or add `--dir <project folder>`.

## `register` must be on the PATH

From the `app/` folder of this repository, `npm install && npm link` makes the `register` and `register-server`
commands available everywhere. Without that, use the full path: `node /path/to/app/bin/register.mjs hook`.
