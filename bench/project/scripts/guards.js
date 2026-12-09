// House rules, checked on every verify. Each prints the rule and where it was broken.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { render } from './gen-tax.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = path.join(dir, n)
  return statSync(p).isDirectory() ? walk(p) : [p]
})
const src = walk(path.join(root, 'src')).filter((f) => f.endsWith('.js'))
const rel = (f) => path.relative(root, f)
const problems = []
const scan = (rule, files, pattern) => {
  for (const f of files) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (pattern.test(line)) problems.push(`${rule}: ${rel(f)}:${i + 1}`)
    })
  }
}
const except = (...names) => src.filter((f) => !names.includes(rel(f)))

scan('R1 rounding', except('src/money.js'), /Math\.(round|floor|ceil|trunc)\(|\.toFixed\(/)
scan('R2 clock', except('src/clock.js'), /new Date\(|Date\.now\(/)
scan('R3 layering', src.filter((f) => rel(f).startsWith('src/domain/')), /from\s+['"][^'"]*\/http\//)
scan('R4 responses', src.filter((f) => rel(f).startsWith('src/http/') && rel(f) !== 'src/http/respond.js'), /status:\s*\d/)

if (readFileSync(path.join(root, 'src/generated/tax-rates.json'), 'utf8') !== render()) problems.push('R5 generated: src/generated/tax-rates.json')

const { routes } = await import('../src/http/routes.js')
const doc = readFileSync(path.join(root, 'docs/api.md'), 'utf8')
const documented = [...doc.matchAll(/^\|\s*(GET|POST|PUT|PATCH|DELETE)\s*\|\s*`([^`]+)`\s*\|/gm)].map((m) => `${m[1]} ${m[2]}`)
const declared = routes.map((r) => `${r.method} ${r.path}`)
for (const r of declared) if (!documented.includes(r)) problems.push(`R6 api table: ${r}`)
for (const r of documented) if (!declared.includes(r)) problems.push(`R6 api table: ${r}`)

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log('guards ok')
