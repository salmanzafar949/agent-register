import { spawnSync } from 'node:child_process'

const steps = [
  ['guards', 'node', ['scripts/guards.js'], {}],
  ['unit', 'npm', ['test', '--silent'], {}],
  ['integration', 'npm', ['run', 'test:int', '--silent'], {}],
]
for (const [name, cmd, args] of steps) {
  const r = spawnSync(cmd, args, { stdio: 'inherit' })
  if (r.status !== 0) {
    console.error(`verify: ${name} failed`)
    process.exit(1)
  }
}
console.log('verify ok')
