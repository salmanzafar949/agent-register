// Preloaded into a child process by test/local-mode.test.ts: records every module specifier the process resolves,
// and writes the list to the file named by TRACE_OUT when the process exits.
import fs from 'node:fs'
import { registerHooks } from 'node:module'

const seen = new Set()
registerHooks({
  resolve(specifier, context, nextResolve) {
    seen.add(specifier)
    return nextResolve(specifier, context)
  },
})
process.on('exit', () => fs.writeFileSync(process.env.TRACE_OUT, JSON.stringify([...seen])))
