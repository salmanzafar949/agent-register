// The client as a real process: the MCP server over a pipe, and stopping `--watch` with a signal.
import { type ChildProcess, spawn } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { parseDoc } from '../src/core/parse'
import { T1, T2, makeFolder, serveTeam, waitFor } from './client-helpers'

vi.setConfig({ testTimeout: 60_000 })
const APP = path.join(import.meta.dirname, '..')
const BIN = path.join(APP, 'bin', 'register.mjs')

function start(args: string[], f: { home: string; root: string }, env: Record<string, string> = {}): ChildProcess {
  return spawn(process.execPath, [BIN, ...args], { cwd: f.root, env: { ...process.env, AGENT_REGISTER_HOME: f.home, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
}

/** A scripted MCP client: sends one message and reads the one answer that has its id. */
function scripted(child: ChildProcess) {
  let buf = ''
  const answers = new Map<number | null, any>()
  const lines: string[] = []
  child.stdout!.on('data', (d) => {
    buf += String(d)
    for (let at = buf.indexOf('\n'); at >= 0; at = buf.indexOf('\n')) {
      const line = buf.slice(0, at)
      buf = buf.slice(at + 1)
      lines.push(line)
      const msg = JSON.parse(line)
      answers.set(msg.id ?? null, msg)
    }
  })
  let n = 0
  return {
    lines,
    notify: (method: string, params?: unknown) => child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) })}\n`),
    raw: (text: string) => child.stdin!.write(`${text}\n`),
    async request(method: string, params?: unknown): Promise<any> {
      const id = ++n
      child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`)
      await waitFor(`an answer to ${method}`, () => answers.has(id), 20_000)
      return answers.get(id)
    },
    async tool(name: string, args: Record<string, unknown> = {}) {
      return (await this.request('tools/call', { name, arguments: args })).result
    },
    async parseError() {
      await waitFor('a parse error', () => answers.has(null), 5000)
      return answers.get(null)
    },
  }
}

describe('register mcp', () => {
  it('speaks MCP over a pipe: initialize, tools/list, tools/call, ping, and errors', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const b = await makeFolder(http, team.ak, { agent: 'codex' })
    await a.run(['sync'])
    await b.run(['sync'])
    const child = start(['mcp', '--agent', 'claude-code'], a)
    const c = scripted(child)
    try {
      const init = await c.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
      expect(init.result.protocolVersion).toBe('2025-06-18')
      expect(init.result.serverInfo.name).toBe('agent-register')
      expect(init.result.capabilities.tools).toBeDefined()
      c.notify('notifications/initialized')
      expect((await c.request('ping')).result).toEqual({})

      const list = (await c.request('tools/list')).result.tools as { name: string; description: string; inputSchema: any }[]
      expect(list.map((t) => t.name).sort()).toEqual(['changes', 'next_card', 'refresh', 'release', 'subscribe', 'sync', 'take', 'unsubscribe'])
      for (const t of list) {
        expect(t.description.length).toBeGreaterThan(60)
        expect(t.inputSchema.type).toBe('object')
      }
      expect(list.find((t) => t.name === 'next_card')!.description).toContain('.register/')

      // next_card takes a card and hands back its files and rules
      const next = await c.tool('next_card', { tags: ['auth'] })
      expect(next.isError).toBeUndefined()
      expect(next.content[0].text).toContain(T1)
      expect(next.content[0].text).toContain('Refresh the token before each login step.')
      expect(parseDoc(await team.ws.sqlFiles('demo').readText(`tasks/${T1}-fix-login-redirect.md`)).data.claimed_by).toBe('claude-code/sz')

      // a refusal is a tool error in words, not a protocol error
      const held = await (async () => { const r = await b.run(['take', T1]); return r })()
      expect(held.code).toBe(3)
      await c.tool('subscribe', { id: T2 })
      b.edit(`tasks/${T2}-add-search-endpoint.md`, /claimed_by:.*/, 'claimed_by: x/ak')
      b.edit(`tasks/${T2}-add-search-endpoint.md`, 'status: open', 'status: in progress')
      await b.run(['sync'])
      const changes = await c.tool('changes', { ack: true })
      expect(changes.content[0].text).toContain(`${T2}:`)
      expect((await c.tool('changes')).content[0].text).toContain('No changes')
      const take = await c.tool('take', { id: T2 })
      expect(take.isError).toBe(true)
      expect(take.content[0].text).toContain('held by codex/ak')
      expect((await c.tool('take', {})).isError).toBe(true)
      expect((await c.tool('no_such_tool')).isError).toBe(true)

      const rel = await c.tool('release', { id: T1, status: 'in review' })
      expect(rel.content[0].text).toContain('in review')
      expect((await c.tool('refresh')).content[0].text).toContain('nothing to refresh')
      expect((await c.tool('sync')).content[0].text).toContain('In sync')

      // protocol errors
      expect((await c.request('resources/list')).error.code).toBe(-32601)
      c.raw('this is not json')
      expect((await c.parseError()).error.code).toBe(-32700)
      // a notification is never answered
      const before = c.lines.length
      c.notify('notifications/cancelled', { requestId: 99 })
      await new Promise((r) => setTimeout(r, 200))
      expect(c.lines.length).toBe(before)
    } finally {
      child.stdin!.end()
      await new Promise((r) => child.once('exit', r))
    }
    expect(child.exitCode).toBe(0)
  })

  it('answers with an error text, not a crash, when the server is down or the folder is not linked', async () => {
    const { team, http } = await serveTeam()
    const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
    const loose = await makeFolder(http, team.sz, { login: false })
    const child = start(['mcp'], loose)
    const c = scripted(child)
    try {
      await c.request('initialize', { protocolVersion: '2024-11-05' })
      const r = await c.tool('sync')
      expect(r.isError).toBe(true)
      expect(r.content[0].text).toContain('register link')
    } finally {
      child.stdin!.end()
      await new Promise((r) => child.once('exit', r))
    }
    const child2 = start(['mcp'], a)
    const c2 = scripted(child2)
    try {
      await a.run(['sync'])
      await http.close()
      await c2.request('initialize', { protocolVersion: '2025-06-18' })
      const r = await c2.tool('next_card')
      expect(r.isError).toBe(true)
      expect(r.content[0].text).toContain('Cannot reach')
    } finally {
      child2.stdin!.end()
      await new Promise((r) => child2.once('exit', r))
    }
  })
})

describe('register sync --watch as a process', () => {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    it(`stops cleanly on ${signal}, after sending what was edited last`, async () => {
      const { team, http } = await serveTeam()
      const a = await makeFolder(http, team.sz, { agent: 'claude-code' })
      const child = start(['sync', '--watch'], a)
      let out = ''
      child.stdout!.on('data', (d) => { out += String(d) })
      await waitFor('the watch to start', () => out.includes('Watching'), 30_000)
      a.write('artifacts/late.txt', 'late')
      child.kill(signal)
      const code = await new Promise<number | null>((r) => child.once('exit', r))
      expect(code).toBe(0)
      await waitFor('the last edit to reach the server', async () => team.ws.sqlFiles('demo').exists('artifacts/late.txt'), 3000)
    })
  }
})
