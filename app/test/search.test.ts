import { describe, expect, it } from 'vitest'
import { loadRegister } from '../src/core/register'
import { search } from '../src/core/search'
import { BACKENDS, MISTAKE_ID, TASK_ID, fixture, makeFx } from './helpers'
import { learningFile } from './cards-helpers'

describe.each(BACKENDS)('search on %s', (backend) => {
  it('finds text across tasks, memory, mistakes and text artifacts', async () => {
    const { files } = makeFx(backend, fixture())
    const hits = await search(await loadRegister(files), 'TOKEN')
    expect(hits.map((h) => h.path)).toEqual([
      `mistakes/${MISTAKE_ID}-token-expiry.md`,
      `mistakes/${MISTAKE_ID}-token-expiry.md`,
    ])
    expect(hits[0]).toEqual({ path: `mistakes/${MISTAKE_ID}-token-expiry.md`, line: 11, snippet: 'The token expired mid-test.' })
    expect((await search(await loadRegister(files), '48 of 50'))[0].path).toBe(`artifacts/${TASK_ID}/retry-report.md`)
  })

  it('finds text in a learning', async () => {
    const p = 'learnings/L-20261206-sz-1-zebra.md'
    const { files } = makeFx(backend, { ...fixture(), [p]: learningFile('L-20261206-sz-1', TASK_ID, ['auth'], 'Zebra crossings need a refresh.') })
    expect((await search(await loadRegister(files), 'zebra crossings')).map((h) => h.path)).toEqual([p])
  })

  it('returns nothing for an empty query and respects the limit', async () => {
    const { files } = makeFx(backend, fixture())
    expect(await search(await loadRegister(files), '  ')).toEqual([])
    expect(await search(await loadRegister(files), 'e', 3)).toHaveLength(3)
  })

  it('skips binary and oversized artifacts', async () => {
    const fx = makeFx(backend, fixture())
    await fx.put(`artifacts/${TASK_ID}/shot.png`, 'needle')
    await fx.put(`artifacts/${TASK_ID}/big.log`, 'needle\n'.padEnd(1_100_000, 'x'))
    expect(await search(await loadRegister(fx.files), 'needle')).toEqual([])
  })

  it('carries on when an artifact has gone since the register was loaded', async () => {
    const fx = makeFx(backend, fixture())
    await fx.put(`artifacts/${TASK_ID}/z.txt`, 'needle')
    const reg = await loadRegister(fx.files)
    await fx.remove(`artifacts/${TASK_ID}/retry-report.md`)
    expect((await search(reg, 'needle')).map((h) => h.path)).toEqual([`artifacts/${TASK_ID}/z.txt`])
  })
})
