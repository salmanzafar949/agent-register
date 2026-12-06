import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { INTENDED_WARNINGS, seedDemo } from '../scripts/seed-demo'
import { buildBoard } from '../src/core/board'
import { claimState, checkHealth } from '../src/core/health'
import { readHistory } from '../src/core/history'
import { loadRegister, memoryOf } from '../src/core/register'
import { tempDir, disk } from './helpers'

// Building the demo takes a few seconds, and every test here only reads it, so it is
// built once and shared. The time limit is generous because the build writes hundreds of
// files and the suite runs beside thirty others.
type Seeded = { folder: string; root: string; now: Date; reg: Awaited<ReturnType<typeof loadRegister>> }
let seeded: Promise<Seeded> | undefined
const seed = (): Promise<Seeded> => (seeded ??= (async () => {
  const folder = path.join(tempDir(), 'demo')
  const now = new Date()
  const root = await seedDemo(folder, now)
  return { folder, root, now, reg: await loadRegister(disk(root)) }
})())
afterAll(async () => {
  if (seeded) fs.rmSync(path.dirname((await seeded).folder), { recursive: true, force: true })
})
vi.setConfig({ testTimeout: 60_000 })

describe('the demo register', () => {
  it('has no health warnings except the expired claims it is meant to have', async () => {
    const { reg, now } = await seed()
    const kinds = new Set((await checkHealth(reg, { now })).map((w) => w.kind))
    expect([...kinds].filter((k) => !INTENDED_WARNINGS.includes(k))).toEqual([])
    expect(kinds.has('expired-claim')).toBe(true)
  })

  it('has two sprints, one active and one closed, and cards in every stage', async () => {
    const { reg } = await seed()
    expect(reg.sprints.map((s) => s.data.status).sort()).toEqual(['active', 'closed'])
    const board = buildBoard(reg, { dropped: true })
    for (const col of board.columns) expect(col.cards.length, col.stage).toBeGreaterThan(0)
    expect(reg.tasks.length).toBeGreaterThanOrEqual(25)
    expect(board.off).toEqual([])
  })

  it('has live and expired locks held by different agents, and subtasks in mixed states', async () => {
    const { reg, now } = await seed()
    const states = reg.tasks.map((t) => [String(t.data.claimed_by ?? ''), claimState(t, memoryOf(reg, t), now)] as const).filter(([who]) => who)
    expect(states.some(([, s]) => s === 'live')).toBe(true)
    expect(states.some(([, s]) => s === 'expired')).toBe(true)
    expect(new Set(states.map(([who]) => who.split('/')[0])).size).toBeGreaterThanOrEqual(4)
    const children = reg.tasks.filter((t) => t.data.parent)
    expect(new Set(children.map((c) => c.data.status)).size).toBeGreaterThanOrEqual(3)
    const blocked = reg.tasks.filter((t) => t.data.status === 'blocked' && reg.tasks.some((c) => c.data.parent === t.id))
    expect(blocked.length).toBeGreaterThanOrEqual(1)
  })

  it('has memory, mistakes with rules, a very long title and history across several days', async () => {
    const { reg, root } = await seed()
    expect(reg.memory.length).toBeGreaterThan(10)
    expect(reg.mistakes.length).toBeGreaterThanOrEqual(3)
    expect(reg.mistakes.some((m) => m.data.status === 'active')).toBe(true)
    expect(Math.max(...reg.tasks.map((t) => t.title.length))).toBeGreaterThan(150)
    const days = new Set<string>()
    for (const t of reg.tasks) for (const e of await readHistory(disk(root), t.id)) days.add(e.at.slice(0, 10))
    expect(days.size).toBeGreaterThanOrEqual(5)
  })

  it('refuses a folder that already has tasks', async () => {
    const { folder } = await seed()
    await expect(seedDemo(folder)).rejects.toThrow(/already has/)
  })
})
