// Local mode (`npm start`) needs no database, and loads neither the SQLite module nor the PostgreSQL driver.
import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { saveConfig } from '../src/projects'
import { fixtureV3, makeProject, tempDir } from './helpers'

vi.setConfig({ testTimeout: 60_000 })
const APP = path.join(import.meta.dirname, '..')

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo
      s.close(() => resolve(port))
    })
  })

let child: ChildProcess | undefined
afterAll(() => { child?.kill('SIGKILL') })

describe('local mode', () => {
  it('starts with no database configured, serves the board from plain files, and loads no database driver', async () => {
    const home = tempDir()
    const { project } = makeProject(fixtureV3())
    const prior = process.env.AGENT_REGISTER_HOME
    process.env.AGENT_REGISTER_HOME = home
    saveConfig({ initials: 'sz', name: 'Salman', projects: [{ id: 'demo', name: 'Demo', path: project }] })
    process.env.AGENT_REGISTER_HOME = prior
    const trace = path.join(tempDir(), 'trace.json')
    const port = await freePort()
    const env: NodeJS.ProcessEnv = { ...process.env, AGENT_REGISTER_HOME: home, AGENT_REGISTER_WATCH: '0', PORT: String(port), TRACE_OUT: trace }
    delete env.AGENT_REGISTER_DB
    delete env.TEST_POSTGRES_URL
    child = spawn(process.execPath, ['--import', 'tsx', '--import', path.join(APP, 'test/fixtures/trace-imports.mjs'), 'src/main.ts'], { cwd: APP, env, stdio: 'ignore' })

    const base = `http://127.0.0.1:${port}`
    const deadline = Date.now() + 30_000
    let res: Response | undefined
    while (!res) {
      try {
        res = await fetch(`${base}/p/demo/board`)
      } catch {
        if (Date.now() > deadline) throw new Error('the local app did not start')
        await new Promise((r) => setTimeout(r, 100))
      }
    }
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Flaky e2e login test')
    // no sign-in in local mode, and the pages that belong to one machine are there
    expect((await fetch(`${base}/`)).status).toBe(200)
    expect((await fetch(`${base}/browse`)).status).toBe(200)
    expect((await fetch(`${base}/api/v1/me`)).status).toBe(404)
    expect((await fetch(`${base}/sign-in`)).status).toBe(404)

    child.kill('SIGTERM')
    await new Promise((r) => child!.once('exit', r))
    const seen: string[] = JSON.parse(fs.readFileSync(trace, 'utf8'))
    expect(seen).toContain('hono') // the trace works
    expect(seen.filter((s) => /sqlite|^pg(\/|$)|\/pg\//.test(s))).toEqual([])
  })
})
