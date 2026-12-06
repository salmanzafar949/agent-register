import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { appendEvent, historyPath, readHistory } from '../src/core/history'
import { BACKENDS, TASK_ID, fixtureV2, makeFx, makeProject, tempDir } from './helpers'

const file = (id = TASK_ID) => `history/${id}.ndjson`

describe.each(BACKENDS)('history on %s', (backend) => {
  it('reads nothing when there is no history folder or no file for the task', async () => {
    const { files } = makeFx(backend, fixtureV2())
    expect(await readHistory(files, TASK_ID)).toEqual([])
    expect(await files.exists('history')).toBe(false)
    if (backend === 'disk') {
      // An empty folder: a memory register has no folders without files in them.
      const fx = makeFx('disk', fixtureV2())
      fs.mkdirSync(path.join(fx.root!, 'history'))
      expect(await readHistory(fx.files, TASK_ID)).toEqual([])
    }
  })

  it('appends one JSON object per line, with a counter for an ID and a UTC time', async () => {
    const fx = makeFx(backend, fixtureV2())
    const at = new Date('2026-10-06T09:00:02.123Z')
    const first = await appendEvent(fx.files, TASK_ID, { type: 'created', actor: 'salman/sz', at, data: { title: 'Flaky e2e login test' } })
    expect(first).toEqual({
      id: '1', at: '2026-10-06T09:00:02Z', actor: 'salman/sz', type: 'created', task: TASK_ID, data: { title: 'Flaky e2e login test' },
    })
    const second = await appendEvent(fx.files, TASK_ID, { type: 'claimed', actor: 'codex/sz', data: { by: 'codex/sz' } })
    expect(second.id).toBe('2')
    expect(second.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    const raw = await fx.read(file())
    expect(raw.endsWith('\n')).toBe(true)
    const lines = raw.trimEnd().split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe(
      `{"id":"1","at":"2026-10-06T09:00:02Z","actor":"salman/sz","type":"created","task":"${TASK_ID}","data":{"title":"Flaky e2e login test"}}`,
    )
    expect(await readHistory(fx.files, TASK_ID)).toEqual([first, second])
    expect(historyPath(TASK_ID)).toBe(`history/${TASK_ID}.ndjson`)
  })

  it('records unknown for a missing actor, flattens an actor to one line and gives data an empty object', async () => {
    const { files } = makeFx(backend)
    expect(await appendEvent(files, 'T-1', { type: 'memory' })).toMatchObject({ actor: 'unknown', data: {} })
    expect((await appendEvent(files, 'T-1', { type: 'memory', actor: ' a\nb ' })).actor).toBe('a b')
  })

  it('keeps a subtask in its own file', async () => {
    const { files } = makeFx(backend)
    await appendEvent(files, 'T-1', { type: 'child', data: { child: 'T-1.1' } })
    await appendEvent(files, 'T-1.1', { type: 'created' })
    expect((await readHistory(files, 'T-1')).map((e) => e.type)).toEqual(['child'])
    expect((await readHistory(files, 'T-1.1')).map((e) => [e.id, e.task])).toEqual([['1', 'T-1.1']])
  })

  it('skips a line cut short by a partial write and starts the next event on its own line', async () => {
    const fx = makeFx(backend)
    await appendEvent(fx.files, 'T-1', { type: 'created' })
    await appendEvent(fx.files, 'T-1', { type: 'claimed' })
    await fx.add(file('T-1'), '{"id":"3","at":"2026-10-06T09:0')
    expect((await readHistory(fx.files, 'T-1')).map((e) => e.id)).toEqual(['1', '2'])
    expect((await appendEvent(fx.files, 'T-1', { type: 'released' })).id).toBe('3')
    expect((await readHistory(fx.files, 'T-1')).map((e) => [e.id, e.type])).toEqual([['1', 'created'], ['2', 'claimed'], ['3', 'released']])
    expect((await fx.read(file('T-1'))).split('\n')).toHaveLength(5)
  })

  it('skips lines that are not events and numbers past the highest ID', async () => {
    const fx = makeFx(backend)
    await fx.put(file('T-1'), '[1]\n"x"\n\n{"id":"7","at":"x","actor":"a","type":"created","task":"T-1","data":{}}\n{"id":7}\n')
    expect((await readHistory(fx.files, 'T-1')).map((e) => e.id)).toEqual(['7'])
    expect((await appendEvent(fx.files, 'T-1', { type: 'claimed' })).id).toBe('8')
  })

  it('refuses a task ID that is not a file name', async () => {
    const { files } = makeFx(backend)
    for (const id of ['', '../tasks/x', 'a/b', '.hidden', 'a\\b', 'x\0']) {
      await expect(appendEvent(files, id, { type: 'created' })).rejects.toThrow(/task ID/)
      await expect(readHistory(files, id)).rejects.toThrow(/task ID/)
    }
    expect(await files.exists('history')).toBe(false)
  })
})

describe('history on a disk with a history folder linked out of the register', () => {
  it('does not write or read through it', async () => {
    const { root, files } = makeProject()
    const outside = tempDir()
    fs.symlinkSync(outside, path.join(root, 'history'))
    await expect(appendEvent(files, 'T-1', { type: 'created' })).rejects.toThrow(/outside the register/)
    expect(fs.readdirSync(outside)).toEqual([])
    fs.writeFileSync(path.join(outside, 'T-1.ndjson'), '{"id":"1","at":"x","actor":"a","type":"created","task":"T-1","data":{}}\n')
    await expect(readHistory(files, 'T-1')).rejects.toThrow(/outside the register/)
  })
})
