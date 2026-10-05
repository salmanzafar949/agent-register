import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { INTENDED_WARNINGS, seedDemo } from '../scripts/seed-demo'
import { buildBoard } from '../src/core/board'
import { claimState, checkHealth } from '../src/core/health'
import { readHistory } from '../src/core/history'
import { loadRegister, memoryOf } from '../src/core/register'
import { tempDir } from './helpers'

const folders: string[] = []
const seed = () => {
  const folder = path.join(tempDir(), 'demo')
  folders.push(folder)
  const now = new Date()
  const root = seedDemo(folder, now)
  return { folder, root, now, reg: loadRegister(root) }
}
afterEach(() => {
  for (const f of folders.splice(0)) fs.rmSync(path.dirname(f), { recursive: true, force: true })
})

describe('the demo register', () => {
  it('has no health warnings except the expired claims it is meant to have', () => {
    const { reg, now } = seed()
    const kinds = new Set(checkHealth(reg, { now }).map((w) => w.kind))
    expect([...kinds].filter((k) => !INTENDED_WARNINGS.includes(k))).toEqual([])
    expect(kinds.has('expired-claim')).toBe(true)
  })

  it('has two sprints, one active and one closed, and cards in every stage', () => {
    const { reg } = seed()
    expect(reg.sprints.map((s) => s.data.status).sort()).toEqual(['active', 'closed'])
    const board = buildBoard(reg, { dropped: true })
    for (const col of board.columns) expect(col.cards.length, col.stage).toBeGreaterThan(0)
    expect(reg.tasks.length).toBeGreaterThanOrEqual(25)
    expect(board.off).toEqual([])
  })

  it('has live and expired locks held by different agents, and subtasks in mixed states', () => {
    const { reg, now } = seed()
    const states = reg.tasks.map((t) => [String(t.data.claimed_by ?? ''), claimState(t, memoryOf(reg, t), now)] as const).filter(([who]) => who)
    expect(states.some(([, s]) => s === 'live')).toBe(true)
    expect(states.some(([, s]) => s === 'expired')).toBe(true)
    expect(new Set(states.map(([who]) => who.split('/')[0])).size).toBeGreaterThanOrEqual(4)
    const children = reg.tasks.filter((t) => t.data.parent)
    expect(new Set(children.map((c) => c.data.status)).size).toBeGreaterThanOrEqual(3)
    const blocked = reg.tasks.filter((t) => t.data.status === 'blocked' && reg.tasks.some((c) => c.data.parent === t.id))
    expect(blocked.length).toBeGreaterThanOrEqual(1)
  })

  it('has memory, mistakes with rules, a very long title and history across several days', () => {
    const { reg, root } = seed()
    expect(reg.memory.length).toBeGreaterThan(10)
    expect(reg.mistakes.length).toBeGreaterThanOrEqual(3)
    expect(reg.mistakes.some((m) => m.data.status === 'active')).toBe(true)
    expect(Math.max(...reg.tasks.map((t) => t.title.length))).toBeGreaterThan(150)
    const days = new Set(reg.tasks.flatMap((t) => readHistory(root, t.id).map((e) => e.at.slice(0, 10))))
    expect(days.size).toBeGreaterThanOrEqual(5)
  })

  it('refuses a folder that already has tasks', () => {
    const { folder } = seed()
    expect(() => seedDemo(folder)).toThrow(/already has/)
  })
})
