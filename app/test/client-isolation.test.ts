// The client is a separate program from the server: it imports no server code and no database driver.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { tempDir } from './helpers'

vi.setConfig({ testTimeout: 60_000 })
const APP = path.join(import.meta.dirname, '..')
const SRC = path.join(APP, 'src')

const importsOf = (source: string): string[] =>
  [...source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]!)

const DRIVER = /^(pg|pg-.*|mysql2?|tedious|better-sqlite3|sqlite3?|node:sqlite|postgres|knex|kysely|drizzle-orm|hono|@hono\/.*|sanitize-html|marked)(\/|$)/

/** Every source file the client reaches, following relative imports. */
function reach(entry: string): string[] {
  const seen = new Set<string>()
  const todo = [entry]
  while (todo.length) {
    const file = todo.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    for (const spec of importsOf(fs.readFileSync(file, 'utf8'))) {
      if (!spec.startsWith('.')) continue
      const base = path.resolve(path.dirname(file), spec)
      const found = [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')].find((p) => fs.existsSync(p))
      if (!found) throw new Error(`cannot find ${spec} imported by ${file}`)
      todo.push(found)
    }
  }
  return [...seen]
}

describe('the register command', () => {
  it('reaches only client code and core, and no database driver or web library, by its imports', () => {
    const files = reach(path.join(SRC, 'client-main.ts'))
    expect(files.length).toBeGreaterThan(15)
    const offenders: string[] = []
    for (const f of files) {
      const rel = path.relative(SRC, f)
      if (!/^(client-main\.ts|client\/|core\/)/.test(rel)) offenders.push(`${rel} is neither client nor core code`)
      for (const spec of importsOf(fs.readFileSync(f, 'utf8'))) {
        if (!spec.startsWith('.') && DRIVER.test(spec)) offenders.push(`${rel} imports ${spec}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('loads no server module and no database driver when it runs', () => {
    const dir = tempDir()
    const trace = path.join(dir, 'trace.json')
    const env: NodeJS.ProcessEnv = { ...process.env, AGENT_REGISTER_HOME: path.join(dir, 'home'), TRACE_OUT: trace }
    delete env.AGENT_REGISTER_TOKEN
    const run = spawnSync(process.execPath, ['--import', 'tsx', '--import', path.join(APP, 'test/fixtures/trace-imports.mjs'), 'src/client-main.ts', 'help'], { cwd: APP, env, encoding: 'utf8' })
    expect(run.status, run.stderr).toBe(0)
    expect(run.stdout).toContain('register login')
    const resolved: string[] = JSON.parse(fs.readFileSync(trace, 'utf8'))
    expect(resolved.length).toBeGreaterThan(10)
    const bad = resolved.filter((s) => DRIVER.test(s) || /(^|\/)(team|sql|server)\//.test(s) || /server-main|main$/.test(s))
    expect(bad).toEqual([])
  })

  it('is the `register` bin of the package, next to `register-server`', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'))
    expect(pkg.bin.register).toBe('bin/register.mjs')
    expect(pkg.bin['register-server']).toBe('bin/register-server.mjs')
    const run = spawnSync(process.execPath, [path.join(APP, 'bin/register.mjs'), 'help'], { cwd: APP, encoding: 'utf8' })
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('register sync')
    // a bad command is a usage error
    const bad = spawnSync(process.execPath, [path.join(APP, 'bin/register.mjs'), 'frobnicate'], { cwd: APP, encoding: 'utf8' })
    expect(bad.status).toBe(2)
  })
})
