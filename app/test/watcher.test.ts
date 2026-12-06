import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEventBus } from '../src/core/bus'
import { type HistoryEvent, readHistory } from '../src/core/history'
import { saveConfig } from '../src/projects'
import { createApp } from '../src/server/app'
import { type Watcher, type WatcherOptions, createWatcher, stateFile } from '../src/watcher'
import { CHILD_FILE, CHILD_ID, TASK_FILE, TASK_ID, disk, fixtureV3, makeProject, tempDir } from './helpers'

let root: string
let project: string
let home: string
let bus: ReturnType<typeof createEventBus>
let seen: HistoryEvent[]
const running: Watcher[] = []

const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const write = (rel: string, text: string) => fs.writeFileSync(path.join(root, rel), text)
const swap = (rel: string, from: string, to: string) => write(rel, read(rel).replace(from, to))
const brief = (events: HistoryEvent[]) => events.map((e) => [e.task, e.type, e.actor, e.data])
// Timers and fs.watch are off unless a test asks for them: `check` is called by hand.
const watcher = (opts: Partial<WatcherOptions> = {}): Watcher => {
  const w = createWatcher({ bus, fsWatch: false, pollMs: 0, ...opts })
  running.push(w)
  return w
}
const agentTakes = (id = CHILD_ID, file = CHILD_FILE) =>
  swap(file, 'status: open\nclaimed_by:\nclaimed_at:', 'status: in progress\nclaimed_by: kimi/ak\nclaimed_at: 2026-10-06T10:00:00Z')
const TAKEN = [
  [CHILD_ID, 'claimed', 'kimi/ak', { by: 'kimi/ak' }],
  [CHILD_ID, 'changed', 'kimi/ak', { field: 'status', from: 'open', to: 'in progress' }],
]

beforeEach(() => {
  home = tempDir()
  process.env.AGENT_REGISTER_HOME = home
  ;({ root, project } = makeProject(fixtureV3()))
  saveConfig({ initials: 'sz', name: 'salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
  bus = createEventBus()
  seen = []
  bus.subscribe('demo', (e) => seen.push(e))
})

afterEach(() => {
  for (const w of running.splice(0)) w.stop()
})

describe('the watcher, checked by hand', () => {
  it('takes the register as it is the first time, with no events, and keeps its snapshot outside the register', async () => {
    await watcher().start()
    expect(seen).toEqual([])
    expect(fs.existsSync(path.join(root, 'history'))).toBe(false)
    expect(stateFile('demo')).toBe(path.join(home, 'snapshots', 'demo.json'))
    const saved = JSON.parse(fs.readFileSync(stateFile('demo'), 'utf8'))
    expect(saved.root).toBe(root)
    expect(Object.keys(saved.snapshot)).toEqual([TASK_ID, CHILD_ID])
    expect(fs.readdirSync(root).sort()).toEqual(['artifacts', 'memory', 'mistakes', 'sprints', 'tasks'])
  })

  it('records and publishes what an agent changed directly in a file', async () => {
    const w = watcher()
    await w.start()
    agentTakes()
    const events = await w.check('demo')
    expect(brief(events)).toEqual(TAKEN)
    expect(await readHistory(disk(root), CHILD_ID)).toEqual(events)
    expect(seen).toEqual(events)
    expect(await w.check('demo')).toEqual([])
    expect(seen).toHaveLength(2)
  })

  it('publishes the app\'s own writes once and never records them a second time', async () => {
    const w = watcher()
    await w.start()
    const app = createApp({ now: () => new Date(), bus, watcher: w })
    const res = await app.request(`/p/demo/tasks/${CHILD_ID}/move`, {
      method: 'POST', body: new URLSearchParams({ status: 'in review' }), headers: { origin: 'http://localhost' },
    })
    expect(res.status).toBe(302)
    const expected = [[CHILD_ID, 'changed', 'salman/sz', { field: 'status', from: 'open', to: 'in review' }]]
    expect(brief(seen)).toEqual(expected)
    expect(brief(await readHistory(disk(root), CHILD_ID))).toEqual(expected)
    expect(await w.check('demo')).toEqual([])
    expect(await readHistory(disk(root), CHILD_ID)).toHaveLength(1)
    expect(seen).toHaveLength(1)
  })

  it('records an agent\'s edit that landed just before an app write, once each', async () => {
    const w = watcher()
    await w.start()
    agentTakes()
    const app = createApp({ now: () => new Date(), bus, watcher: w })
    await app.request(`/p/demo/tasks/${TASK_ID}/move`, {
      method: 'POST', body: new URLSearchParams({ status: 'in review', confirm: '1' }), headers: { origin: 'http://localhost' },
    })
    // The agent's edit came first, and is published first.
    expect(brief(seen)).toEqual([
      ...TAKEN,
      [TASK_ID, 'changed', 'salman/sz', { field: 'status', from: 'in progress', to: 'in review' }],
    ])
    expect(await readHistory(disk(root), TASK_ID)).toHaveLength(1)
    expect(await readHistory(disk(root), CHILD_ID)).toHaveLength(2)
  })

  it('records an agent\'s change to a field, then an app write to the same field, as two steps', async () => {
    const w = watcher()
    await w.start()
    const swap = (from: string, to: string) => fs.writeFileSync(path.join(root, TASK_FILE), fs.readFileSync(path.join(root, TASK_FILE), 'utf8').replace(from, to))
    swap('status: in progress', 'status: blocked')
    const app = createApp({ now: () => new Date(), bus, watcher: w })
    await app.request(`/p/demo/tasks/${TASK_ID}/move`, {
      method: 'POST', body: new URLSearchParams({ status: 'in review', confirm: '1' }), headers: { origin: 'http://localhost' },
    })
    expect(brief(await readHistory(disk(root), TASK_ID)).map(([, , actor, data]) => [actor, data])).toEqual([
      ['codex/sz', { field: 'status', from: 'in progress', to: 'blocked' }],
      ['salman/sz', { field: 'status', from: 'blocked', to: 'in review' }],
    ])
  })

  it('records on start what changed while it was not running', async () => {
    const first = watcher()
    await first.start()
    first.stop()
    agentTakes()
    expect(seen).toEqual([])
    const second = watcher()
    await second.start()
    expect(brief(seen)).toEqual(TAKEN)
    expect(brief(await readHistory(disk(root), CHILD_ID))).toEqual(TAKEN)
    second.stop()
    await watcher().start()
    expect(await readHistory(disk(root), CHILD_ID)).toHaveLength(2)
  })

  it('baselines silently when the saved snapshot is unreadable or belongs to another folder', async () => {
    fs.mkdirSync(path.dirname(stateFile('demo')), { recursive: true })
    fs.writeFileSync(stateFile('demo'), '{"root": "/somewhere/else", "snapshot": {}, "seen": {}}')
    await watcher().start()
    expect(seen).toEqual([])
    fs.writeFileSync(stateFile('demo'), '{"root": ')
    await watcher().start()
    expect(seen).toEqual([])
    fs.writeFileSync(stateFile('demo'), JSON.stringify({ root, snapshot: 'nonsense', seen: [] }))
    await watcher().start()
    expect(seen).toEqual([])
    expect(fs.existsSync(path.join(root, 'history'))).toBe(false)
    expect(JSON.parse(fs.readFileSync(stateFile('demo'), 'utf8')).root).toBe(root)
  })

  it('survives a half-written and a malformed file, and reports the change once the file is whole', async () => {
    const w = watcher()
    await w.start()
    const whole = read(CHILD_FILE)
    write(CHILD_FILE, whole.slice(0, 30))
    expect(await w.check('demo')).toEqual([])
    write(CHILD_FILE, '---\ntags: [unclosed\n---\n')
    expect(await w.check('demo')).toEqual([])
    write(CHILD_FILE, '')
    expect(await w.check('demo')).toEqual([])
    write(CHILD_FILE, whole.replace('status: open', 'status: done'))
    expect(brief(await w.check('demo'))).toEqual([[CHILD_ID, 'changed', 'unknown', { field: 'status', from: 'open', to: 'done' }]])
    expect(await readHistory(disk(root), CHILD_ID)).toHaveLength(1)
  })

  it('survives a project whose folder has disappeared, and carries on when it is back', async () => {
    const w = watcher()
    await w.start()
    const kept = `${project}-kept`
    fs.renameSync(project, kept)
    expect(await w.check('demo')).toEqual([])
    expect(await w.check('demo')).toEqual([])
    fs.renameSync(kept, project)
    agentTakes()
    expect(brief(await w.check('demo'))).toEqual(TAKEN)
  })

  it('starts with a project whose folder is missing, and with a project list that cannot be read', async () => {
    saveConfig({ initials: 'sz', name: '', projects: [{ id: 'gone', name: 'Gone', path: path.join(home, 'nowhere') }, { id: 'demo', name: 'Demo', path: project }] })
    const w = watcher()
    await expect(w.start()).resolves.toBeUndefined()
    expect(await w.check('gone')).toEqual([])
    agentTakes()
    expect(await w.check('demo')).toHaveLength(2)
    fs.writeFileSync(path.join(home, 'projects.json'), '{ not json')
    await expect(w.refresh()).resolves.toBeUndefined()
    await expect(watcher().start()).resolves.toBeUndefined()
  })

  it('picks up a project added to the list and lets go of one taken off it', async () => {
    const other = makeProject(fixtureV3())
    const w = watcher()
    await w.start()
    expect(await w.check('other')).toEqual([])
    saveConfig({ initials: 'sz', name: '', projects: [{ id: 'other', name: 'Other', path: other.project }] })
    await w.refresh()
    const got: HistoryEvent[] = []
    bus.subscribe('other', (e) => got.push(e))
    const file = path.join(other.root, CHILD_FILE)
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('status: open', 'status: done'))
    expect(await w.check('other')).toHaveLength(1)
    expect(got).toHaveLength(1)
    agentTakes()
    expect(await w.check('demo')).toEqual([])
    expect(seen).toEqual([])
  })

  it('does nothing after it is stopped', async () => {
    const w = watcher()
    await w.start()
    w.stop()
    w.stop()
    agentTakes()
    expect(await w.check('demo')).toEqual([])
    expect(await readHistory(disk(root), CHILD_ID)).toEqual([])
  })

  it('is off unless it is started: an app with no watcher records only its own writes', async () => {
    agentTakes()
    await createApp({ now: () => new Date() }).request('/p/demo/board')
    expect(await readHistory(disk(root), CHILD_ID)).toEqual([])
    expect(fs.existsSync(path.join(home, 'snapshots'))).toBe(false)
  })
})

describe('the watcher, watching', () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  it('notices a direct edit through fs.watch within a couple of seconds', async () => {
    await watcher({ fsWatch: true, debounceMs: 40, pollMs: 0 }).start()
    await wait(150)
    agentTakes()
    await vi.waitFor(async () => expect(brief(await readHistory(disk(root), CHILD_ID))).toEqual(TAKEN), { timeout: 2500, interval: 25 })
    expect(brief(seen)).toEqual(TAKEN)
    await wait(300)
    expect(await readHistory(disk(root), CHILD_ID)).toHaveLength(2)
    expect(seen).toHaveLength(2)
  })

  it('notices a direct edit through the slow poll alone', async () => {
    await watcher({ fsWatch: false, pollMs: 60 }).start()
    agentTakes()
    await vi.waitFor(async () => expect(brief(seen)).toEqual(TAKEN), { timeout: 2500, interval: 25 })
    await wait(200)
    expect(await readHistory(disk(root), CHILD_ID)).toHaveLength(2)
  })

  it('records an app write once even though the folder watcher sees the files change', async () => {
    const w = watcher({ fsWatch: true, debounceMs: 40, pollMs: 80 })
    await w.start()
    await wait(150)
    const app = createApp({ now: () => new Date(), bus, watcher: w })
    await app.request(`/p/demo/tasks/${CHILD_ID}/move`, {
      method: 'POST', body: new URLSearchParams({ status: 'in review' }), headers: { origin: 'http://localhost' },
    })
    await wait(500)
    expect(await readHistory(disk(root), CHILD_ID)).toHaveLength(1)
    expect(seen).toHaveLength(1)
  })

  it('keeps an unbroken chain through rapid successive edits', async () => {
    await watcher({ fsWatch: true, debounceMs: 40, pollMs: 100 }).start()
    await wait(150)
    const steps = ['in progress', 'in review', 'blocked', 'in progress', 'in review', 'done']
    let was = 'open'
    for (const next of steps) {
      swap(CHILD_FILE, `status: ${was}`, `status: ${next}`)
      was = next
      await wait(15)
    }
    await vi.waitFor(async () => expect((await readHistory(disk(root), CHILD_ID)).at(-1)?.data.to).toBe('done'), { timeout: 2500, interval: 25 })
    await wait(300)
    const changes = (await readHistory(disk(root), CHILD_ID)).map((e) => e.data as { from: string; to: string })
    expect(changes[0].from).toBe('open')
    expect(changes.at(-1)!.to).toBe('done')
    // Steps made between two looks are seen as one change; what is recorded never contradicts itself.
    for (let i = 1; i < changes.length; i++) expect(changes[i].from).toBe(changes[i - 1].to)
    expect(seen).toEqual(await readHistory(disk(root), CHILD_ID))
  })

  it('stops cleanly: nothing is recorded after stop', async () => {
    const w = watcher({ fsWatch: true, debounceMs: 40, pollMs: 60 })
    await w.start()
    await wait(150)
    w.stop()
    agentTakes()
    await wait(400)
    expect(await readHistory(disk(root), CHILD_ID)).toEqual([])
    expect(seen).toEqual([])
  })

  it('goes on watching after the folder is taken away and put back', async () => {
    await watcher({ fsWatch: true, debounceMs: 40, pollMs: 60 }).start()
    await wait(150)
    const kept = `${project}-kept`
    fs.renameSync(project, kept)
    await wait(250)
    fs.renameSync(kept, project)
    await wait(250)
    agentTakes()
    await vi.waitFor(async () => expect(brief(seen)).toEqual(TAKEN), { timeout: 2500, interval: 25 })
  })
})
