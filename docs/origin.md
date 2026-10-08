# Where this came from

Agent Register was not designed on paper. It is a pattern I proved on real work
first, alone and then with a team, and only then turned into a project.

## Working alone

Every coding agent I used started each session knowing nothing about the last
one. So I added a `.memory` folder to the project and told the agent, in
`AGENTS.md`, to write each session into it in a fixed format: what was done, what
was decided, what comes next. The next session read the folder before doing
anything else.

To keep it off a single machine, I had the agent use an MCP server to sync the
folder to Google Drive or OneDrive.

## Working with a team

This was not a small project. It was an enterprise product with several people
working on it, which is where an agent with no memory costs the most: there is
too much for anyone to re-explain each session.

We kept the same pattern. Each person had the folder on their own machine, and it
synced to shared blob storage, so everyone's agent started from the same,
current picture of the project.

We were not using the same tools. I was on Claude Code, one teammate on Cursor
and another on Antigravity, and over time the same projects were also worked on
with Codex and DeepSeek. All of them followed the same instructions and wrote
the same files.

What made it work was not the tool. It was a clear `AGENTS.md`: where the memory
lives, what to read before starting and what to write before stopping. Given
that, every agent we tried did the same thing.

## The test that convinced me

I opened the project with DeepSeek, a model that had never worked on it, and
asked what we had been working on. From the folder and `AGENTS.md` alone it
answered correctly: what had been done, where things stood and what was next.

The context was no longer in any one tool. It was in the project.

## Why make it a project

Two reasons.

- **Cost and control.** Memory for agents is sold as a service, priced per call
  and stored on someone else's servers. A folder of files costs nothing and
  never leaves your own machines or your own storage.
- **It should work for anyone.** The pattern held across different people,
  different tools and different models, without anyone agreeing on a product.
  Agent Register is that pattern made precise: `.memory` became `.register/`,
  with tasks, artifacts, memory and mistakes, and the rules that let many agents
  share it without stepping on each other.

Everything added since (the skills, the board, the optional server) is there to
make the same pattern faster and safer. None of it changes the starting point:
plain files that any agent can read.
