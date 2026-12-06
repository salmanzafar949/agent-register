import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const CORE = path.join(import.meta.dirname, '..', 'src', 'core')

// The only core files that may touch the disk or a process: the disk implementation, its path
// confinement, and the stale-memory check, which asks the project's Git repository.
const DISK_ONLY = ['disk-files.ts', 'paths.ts', 'git.ts']

const importsOf = (source: string): string[] =>
  [...source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)]
    .map((m) => m[1] ?? m[2] ?? m[3])

describe('app/src/core', () => {
  const files = fs.readdirSync(CORE).filter((f) => f.endsWith('.ts'))

  it('has the files this test expects, so that it cannot pass by scanning nothing', () => {
    expect(files).toEqual(expect.arrayContaining(['files.ts', 'register.ts', 'write.ts', 'disk-files.ts']))
    for (const f of DISK_ONLY) expect(files).toContain(f)
  })

  it('does not use the file system, the operating system or a process, except in the disk-only files', () => {
    const offenders: string[] = []
    for (const f of files.filter((name) => !DISK_ONLY.includes(name))) {
      for (const spec of importsOf(fs.readFileSync(path.join(CORE, f), 'utf8'))) {
        if (/^(node:)?(fs|path|os|child_process|worker_threads|net|http|https|stream)(\/.*)?$/.test(spec)) offenders.push(`${f} imports ${spec}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('does not import web code, the app outside core, or a database driver', () => {
    const offenders: string[] = []
    for (const f of files) {
      for (const spec of importsOf(fs.readFileSync(path.join(CORE, f), 'utf8'))) {
        const outsideCore = spec.startsWith('../') || spec.startsWith('/')
        const web = /^(hono|@hono)(\/|$)/.test(spec) || /server\//.test(spec)
        const driver = /^(pg|pg-.*|mysql2?|tedious|better-sqlite3|sqlite3?|node:sqlite|postgres|knex|kysely|drizzle-orm)(\/|$)/.test(spec)
        if (outsideCore || web || driver) offenders.push(`${f} imports ${spec}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('finds an import when there is one (a check of this test)', () => {
    expect(importsOf("import fs from 'node:fs'\nimport { a } from './a'\nexport { b } from '../b'\nconst x = await import('node:os')")).toEqual([
      'node:fs', './a', '../b', 'node:os',
    ])
    expect(importsOf("import {\n  a,\n  b,\n} from 'node:path'")).toEqual(['node:path'])
  })
})
