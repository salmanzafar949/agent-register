// The `register-server` command line. All the work is in src/team/cli.ts.
import { runCli } from './team/cli'

process.exitCode = await runCli(process.argv.slice(2), process.env, {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
})
