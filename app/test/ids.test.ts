import { describe, expect, it } from 'vitest'
import { INITIALS, initialsFrom, nextChildId, nextId, nextSprintId, slugify } from '../src/core/ids'

describe('slugify', () => {
  it('makes a short kebab-case slug', () => {
    expect(slugify('Flaky e2e Login Test!')).toBe('flaky-e2e-login-test')
    expect(slugify('  ---  ')).toBe('untitled')
    expect(slugify('a'.repeat(80)).length).toBeLessThanOrEqual(40)
    expect(slugify('../../etc/passwd')).toBe('etc-passwd')
  })
})

describe('nextId', () => {
  it('starts at 1 for a new date and initials', () => {
    expect(nextId('T', '2026-10-03', 'sz', [])).toBe('T-20261003-sz-1')
  })

  it('counts past the highest existing number with the same prefix', () => {
    const existing = ['T-20261003-sz-1', 'T-20261003-sz-4', 'T-20261003-ak-9', 'T-20261002-sz-7', 'M-20261003-sz-8']
    expect(nextId('T', '2026-10-03', 'sz', existing)).toBe('T-20261003-sz-5')
    expect(nextId('M', '2026-10-03', 'SZ', existing)).toBe('M-20261003-sz-9')
  })

  it('ignores IDs whose number is not a number', () => {
    expect(nextId('T', '2026-10-03', 'sz', ['T-20261003-sz-x', 'T-20261003-sz-2.7'])).toBe('T-20261003-sz-3')
  })
})

describe('nextChildId', () => {
  it('numbers children from the headings in the body', () => {
    expect(nextChildId('T-1', '## Children\n')).toBe('T-1.1')
    expect(nextChildId('T-1', '## Children\n### T-1.1 — a\n### T-1.3 — b\n')).toBe('T-1.4')
  })

  it('ignores the commented-out example in the task template', () => {
    expect(nextChildId('T-1', '## Children\n<!-- ### T-1.1 — follow-up title -->\n')).toBe('T-1.1')
  })
})

describe('nextChildId with other known IDs', () => {
  it('counts past children that have a file or an index line but no heading', () => {
    expect(nextChildId('T-1', '## Children\n### T-1.1 — a\n', ['T-1.3', 'T-1', 'T-10.9', 'T-2.7'])).toBe('T-1.4')
  })
})

describe('nextSprintId', () => {
  it('counts the sprints that start on a day', () => {
    expect(nextSprintId('2026-10-06', [])).toBe('S-20261006-1')
    expect(nextSprintId('2026-10-06', ['S-20261006-1', 'S-20261006-3', 'S-20261007-9', 'T-20261006-sz-8'])).toBe('S-20261006-4')
  })
})

describe('INITIALS', () => {
  it('accepts short lowercase initials only', () => {
    expect(INITIALS.test('sz1')).toBe(true)
    expect(INITIALS.test('S Z')).toBe(false)
    expect(INITIALS.test('')).toBe(false)
  })
})

describe('initialsFrom', () => {
  it('takes the first letter of each word of a name', () => {
    expect(initialsFrom('Salman Zafar')).toBe('sz')
    expect(initialsFrom('Mary Jane Watson')).toBe('mjw')
    expect(initialsFrom('Jean-Luc Picard')).toBe('jlp')
  })
  it('takes the first two letters of a one-word name', () => {
    expect(initialsFrom('Salman')).toBe('sa')
    expect(initialsFrom('  ali ')).toBe('al')
    expect(initialsFrom('x')).toBe('x')
  })
  it('ignores what cannot go into an ID and never exceeds eight characters', () => {
    expect(initialsFrom("O'Brien")).toBe('ob')
    expect(initialsFrom('a b c d e f g h i j')).toBe('abcdefgh')
    expect(initialsFrom('R2 D2')).toBe('rd')
  })
  it('gives nothing for a name with no letters or digits it can use', () => {
    expect(initialsFrom('')).toBe('')
    expect(initialsFrom('سلمان')).toBe('')
    expect(initialsFrom('---')).toBe('')
  })
  it('always gives something an ID accepts, or nothing', () => {
    for (const n of ['Salman Zafar', 'x', 'Émile Zola', '李 小龍', 'a.b', '9 lives'])
      expect(initialsFrom(n) === '' || INITIALS.test(initialsFrom(n))).toBe(true)
  })
})
