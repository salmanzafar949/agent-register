#!/usr/bin/env node
import { createInterface } from 'node:readline/promises'
import { readFileSync } from 'node:fs'
import { parseArgs, UsageError } from './lib/args.mjs'
import { init, report } from './lib/init.mjs'
import { TOOLS } from './tools.mjs'

const HELP = `Usage: agent-register init [options]

Sets up Agent Register in the current folder: creates .register/ with the file
formats in .register/templates/, adds the block to AGENTS.md, writes the pointer
files other tools need and copies the skills in. It never replaces a
file that exists, so it is safe to run again.

Options:
  --initials <xx>   Your initials, lowercase (for example sz). Asked for if left out.
  --sync <text>     How .register/ is shared: none, a command, or a sentence saying
                    which tool to use. Default: none (local to this machine).
  --commit          The register is committed to Git; .gitignore is left alone.
  --tools <ids>     Also write pointers for these tools, comma separated.
                    Known: ${TOOLS.map((t) => t.id).join(', ')}
  --workflow        Add the optional work loop to AGENTS.md.
  --docs            Add product documentation: docs/product/ with a page per feature
                    in plain English, a feature graph and a glossary, kept up to
                    date by agents. Can be added later by running init again.
  --project <text>  What this folder holds, when it is not what the installer finds:
                    for example "research notes". Default: found by looking (code or
                    not). Whether it is in Git is always found by looking.
  --board <text>    The board your team tracks work on and what its ids look like,
                    for example "Jira, ids like SHOP-123". Default: none.
  --import-memory <names>
                    Move an older memory folder into .register/artifacts/imported-memory/:
                    .memory, memory, or both separated by a comma. Without this you
                    are asked at a terminal, and nothing moves when there is none.
  --keep-memory     Leave .memory/ and memory/ alone and do not ask.
  --no-skills       Do not copy the skills into .claude/skills/ and .agents/skills/.
  --yes             Do not ask about anything that has a default.
  --help, --version
`

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.command === 'help') return process.stdout.write(HELP)
  if (opts.command === 'version') {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    return process.stdout.write(pkg.version + '\n')
  }
  const isTTY = Boolean(process.stdin.isTTY && process.stdout.isTTY)
  const rl = isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : undefined
  try {
    const result = await init(process.cwd(), opts, {
      isTTY,
      ask: (question) => rl.question(question),
      log: (line) => console.log(line),
    })
    console.log(report(result).join('\n'))
  } finally {
    rl?.close()
  }
}

main().catch((err) => {
  if (err instanceof UsageError) {
    process.stderr.write(`${err.message}\n\n${HELP}`)
    process.exitCode = 2
  } else {
    process.stderr.write(`${err.message}\n`)
    process.exitCode = 1
  }
})
