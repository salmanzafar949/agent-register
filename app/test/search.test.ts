import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadRegister } from '../src/core/register'
import { search } from '../src/core/search'
import { MISTAKE_ID, TASK_ID, fixture, makeProject } from './helpers'

describe('search', () => {
  it('finds text across tasks, memory, mistakes and text artifacts', () => {
    const { root } = makeProject(fixture())
    const hits = search(loadRegister(root), 'TOKEN')
    expect(hits.map((h) => h.path)).toEqual([
      `mistakes/${MISTAKE_ID}-token-expiry.md`,
      `mistakes/${MISTAKE_ID}-token-expiry.md`,
    ])
    expect(hits[0]).toEqual({ path: `mistakes/${MISTAKE_ID}-token-expiry.md`, line: 11, snippet: 'The token expired mid-test.' })
    expect(search(loadRegister(root), '48 of 50')[0].path).toBe(`artifacts/${TASK_ID}/retry-report.md`)
  })

  it('returns nothing for an empty query and respects the limit', () => {
    const { root } = makeProject(fixture())
    expect(search(loadRegister(root), '  ')).toEqual([])
    expect(search(loadRegister(root), 'e', 3)).toHaveLength(3)
  })

  it('skips binary and oversized artifacts', () => {
    const { root } = makeProject(fixture())
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'shot.png'), 'needle')
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'big.log'), 'needle\n'.padEnd(1_100_000, 'x'))
    expect(search(loadRegister(root), 'needle')).toEqual([])
  })

  it('carries on when an artifact has gone since the register was loaded', () => {
    const { root } = makeProject(fixture())
    fs.writeFileSync(path.join(root, 'artifacts', TASK_ID, 'z.txt'), 'needle')
    const reg = loadRegister(root)
    fs.rmSync(path.join(root, 'artifacts', TASK_ID, 'retry-report.md'))
    expect(search(reg, 'needle').map((h) => h.path)).toEqual([`artifacts/${TASK_ID}/z.txt`])
  })
})
