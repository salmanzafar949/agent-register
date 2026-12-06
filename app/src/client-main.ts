// The `register` command. All the work is in src/client/cli.ts.
import { runClient } from './client/cli'

process.exitCode = await runClient(process.argv.slice(2), {
  env: process.env,
  cwd: process.cwd(),
  io: { out: (line) => console.log(line), err: (line) => console.error(line) },
  stdin: process.stdin,
})
