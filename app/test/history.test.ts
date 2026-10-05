import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { appendEvent, historyPath, readHistory } from '../src/core/history'
import { TASK_ID, fixtureV2, makeProject, tempDir } from './helpers'

const file = (root: string, id = TASK_ID) => path.join(root, 'history', `${id}.ndjson`)

describe('history', () => {
  it('reads nothing when there is no history folder or no file for the task', () => {
    const { root } = makeProject(fixtureV2())
    expect(readHistory(root, TASK_ID)).toEqual([])
    expect(fs.existsSync(path.join(root, 'history'))).toBe(false)
    fs.mkdirSync(path.join(root, 'history'))
    expect(readHistory(root, TASK_ID)).toEqual([])
  })

  it('appends one JSON object per line, with a counter for an ID and a UTC time', () => {
    const { root } = makeProject(fixtureV2())
    const at = new Date('2026-10-06T09:00:02.123Z')
    const first = appendEvent(root, TASK_ID, { type: 'created', actor: 'salman/sz', at, data: { title: 'Flaky e2e login test' } })
    expect(first).toEqual({
      id: '1', at: '2026-10-06T09:00:02Z', actor: 'salman/sz', type: 'created', task: TASK_ID, data: { title: 'Flaky e2e login test' },
    })
    const second = appendEvent(root, TASK_ID, { type: 'claimed', actor: 'codex/sz', data: { by: 'codex/sz' } })
    expect(second.id).toBe('2')
    expect(second.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    const raw = fs.readFileSync(file(root), 'utf8')
    expect(raw.endsWith('\n')).toBe(true)
    const lines = raw.trimEnd().split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe(
      `{"id":"1","at":"2026-10-06T09:00:02Z","actor":"salman/sz","type":"created","task":"${TASK_ID}","data":{"title":"Flaky e2e login test"}}`,
    )
    expect(readHistory(root, TASK_ID)).toEqual([first, second])
    expect(historyPath(TASK_ID)).toBe(`history/${TASK_ID}.ndjson`)
  })

  it('records unknown for a missing actor, flattens an actor to one line and gives data an empty object', () => {
    const { root } = makeProject()
    expect(appendEvent(root, 'T-1', { type: 'memory' })).toMatchObject({ actor: 'unknown', data: {} })
    expect(appendEvent(root, 'T-1', { type: 'memory', actor: ' a\nb ' }).actor).toBe('a b')
  })

  it('keeps a subtask in its own file', () => {
    const { root } = makeProject()
    appendEvent(root, 'T-1', { type: 'child', data: { child: 'T-1.1' } })
    appendEvent(root, 'T-1.1', { type: 'created' })
    expect(readHistory(root, 'T-1').map((e) => e.type)).toEqual(['child'])
    expect(readHistory(root, 'T-1.1').map((e) => [e.id, e.task])).toEqual([['1', 'T-1.1']])
  })

  it('skips a line cut short by a partial write and starts the next event on its own line', () => {
    const { root } = makeProject()
    appendEvent(root, 'T-1', { type: 'created' })
    appendEvent(root, 'T-1', { type: 'claimed' })
    fs.appendFileSync(file(root, 'T-1'), '{"id":"3","at":"2026-10-06T09:0')
    expect(readHistory(root, 'T-1').map((e) => e.id)).toEqual(['1', '2'])
    expect(appendEvent(root, 'T-1', { type: 'released' }).id).toBe('3')
    expect(readHistory(root, 'T-1').map((e) => [e.id, e.type])).toEqual([['1', 'created'], ['2', 'claimed'], ['3', 'released']])
    expect(fs.readFileSync(file(root, 'T-1'), 'utf8').split('\n')).toHaveLength(5)
  })

  it('skips lines that are not events and numbers past the highest ID', () => {
    const { root } = makeProject()
    fs.mkdirSync(path.join(root, 'history'))
    fs.writeFileSync(file(root, 'T-1'), '[1]\n"x"\n\n{"id":"7","at":"x","actor":"a","type":"created","task":"T-1","data":{}}\n{"id":7}\n')
    expect(readHistory(root, 'T-1').map((e) => e.id)).toEqual(['7'])
    expect(appendEvent(root, 'T-1', { type: 'claimed' }).id).toBe('8')
  })

  it('refuses a task ID that is not a file name', () => {
    const { root } = makeProject()
    for (const id of ['', '../tasks/x', 'a/b', '.hidden', 'a\\b', 'x\0']) {
      expect(() => appendEvent(root, id, { type: 'created' })).toThrow(/task ID/)
      expect(() => readHistory(root, id)).toThrow(/task ID/)
    }
    expect(fs.existsSync(path.join(root, 'history'))).toBe(false)
  })

  it('does not write or read through a history folder linked out of the register', () => {
    const { root } = makeProject()
    const outside = tempDir()
    fs.symlinkSync(outside, path.join(root, 'history'))
    expect(() => appendEvent(root, 'T-1', { type: 'created' })).toThrow(/outside the register/)
    expect(fs.readdirSync(outside)).toEqual([])
    fs.writeFileSync(path.join(outside, 'T-1.ndjson'), '{"id":"1","at":"x","actor":"a","type":"created","task":"T-1","data":{}}\n')
    expect(() => readHistory(root, 'T-1')).toThrow(/outside the register/)
  })
})
