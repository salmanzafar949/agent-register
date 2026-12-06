// `register mcp`: the card operations as MCP tools, over standard input and output. The protocol is JSON-RPC 2.0, one
// message per line, written here directly: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`.
// That is all a tool server needs, so no SDK is added.
import readline from 'node:readline'
import { AuthError, OfflineError } from './api'
import {
  ackInbox, inboxLine, nextCard, problemLines, readInbox, refreshCards, refusalText, releaseCard, renderCard, takeCard, watch,
} from './cards'
import { reportLines } from './report'
import { type Host, type Session, type SessionOptions, UsageError, openSession } from './session'
import { sync } from './sync'

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const FILES = 'The content of cards is in plain files under `.register/` in the project folder: read and write the task file, the memory file and artifacts there directly. These tools only do what files cannot: pick, lock and release cards, and tell you what changed.'

interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  run(s: Session, args: Record<string, any>): Promise<string[]>
}

const idArg = { type: 'object', properties: { id: { type: 'string', description: 'The card ID, for example T-20261008-sz-3.' } }, required: ['id'], additionalProperties: false }

function need(args: Record<string, any>, key: string): string {
  const v = args[key]
  if (typeof v !== 'string' || !v.trim()) throw new UsageError(`"${key}" is required.`)
  return v.trim()
}

const TOOLS: Tool[] = [
  {
    name: 'next_card',
    description: `Take the best free card for you and lock it. Call this when you are asked to pick up work, or when you have finished a card and need another. When it returns, the card is yours: it gives the task file, the memory file and the mistake rules that apply to the card, which you must follow. ${FILES} Optional \`tags\` limits the choice to cards with one of those tags; \`sprint\` names a sprint ID or "backlog".`,
    inputSchema: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' } }, sprint: { type: 'string' } }, additionalProperties: false },
    async run(s, a) {
      const r = await nextCard(s, { ...(Array.isArray(a.tags) ? { tags: a.tags.map(String) } : {}), ...(typeof a.sprint === 'string' ? { sprint: a.sprint } : {}) })
      return [...renderCard('Took', r), ...problemLines(r.sync)]
    },
  },
  {
    name: 'take',
    description: `Lock one particular card for you, when you were told which card to work on. Fails if someone else holds it; the answer says who and until when, and you should then pick another card instead of editing its files. Returns the card's files and the mistake rules that apply. ${FILES}`,
    inputSchema: idArg,
    async run(s, a) {
      const r = await takeCard(s, need(a, 'id'))
      return [...renderCard('Took', r), ...problemLines(r.sync)]
    },
  },
  {
    name: 'release',
    description: `Let go of a card you hold. Call it when you stop working on the card: when it is finished (status "done"), when it needs review (status "in review"), or when you give it up (status "open"). Write your memory notes in the memory file BEFORE you release; after release you can no longer change the card's files. Anything you changed is sent first.`,
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string', enum: ['open', 'in progress', 'in review', 'blocked', 'done', 'dropped'], description: 'The status to leave the card in.' } }, required: ['id'], additionalProperties: false },
    async run(s, a) {
      const r = await releaseCard(s, need(a, 'id'), typeof a.status === 'string' ? a.status : undefined)
      return r.card ? [`Released ${r.card.id}; its status is ${r.card.status}.`, ...r.notes] : reportLines(r.sync)
    },
  },
  {
    name: 'refresh',
    description: 'Extend the lock on a card you hold (or, with no id, on every card you hold) so that nobody takes it over while you are still working. A lock runs out four hours after the last activity on the card; call this during a long step that writes no files.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: false },
    async run(s, a) {
      const r = await refreshCards(s, typeof a.id === 'string' && a.id ? a.id : undefined)
      return [r.refreshed.length ? `Refreshed the lock on ${r.refreshed.join(', ')}.` : 'You hold no card, so there was nothing to refresh.', ...r.notes]
    },
  },
  {
    name: 'subscribe',
    description: 'Watch a card you do not hold, to be told through `changes` when someone changes it. Taking a card already watches it.',
    inputSchema: idArg,
    async run(s, a) { await watch(s, need(a, 'id'), true); return [`You are now watching ${a.id}.`] },
  },
  {
    name: 'unsubscribe',
    description: 'Stop watching a card you no longer need news about, so that its changes stop appearing in `changes`. Releasing a card you hold also stops watching it, so you rarely need this.',
    inputSchema: idArg,
    async run(s, a) { const r = await watch(s, need(a, 'id'), false); return [r.was ? `You are no longer watching ${a.id}.` : `You were not watching ${a.id}.`] },
  },
  {
    name: 'changes',
    description: 'What other people or agents changed on the cards you hold or watch since you last looked: status changes, moves, notes. Call it at the start of a task and before a big step. With `ack` true the changes are marked as read, so the next call shows only newer ones. Your own changes are not listed.',
    inputSchema: { type: 'object', properties: { ack: { type: 'boolean', description: 'Mark what is returned as read.' } }, additionalProperties: false },
    async run(s, a) {
      const inbox = await readInbox(s)
      if (a.ack === true) await ackInbox(s, inbox.ack_through)
      const lines = inbox.events.map(inboxLine)
      const problems = problemLines(await sync(s))
      if (problems.length) return [...(lines.length ? lines : ['No changes on the cards you watch.']), ...problems]
      return lines.length ? [...lines, ...(inbox.more ? ['(more changes are waiting; call again)'] : [])] : ['No changes on the cards you watch.']
    },
  },
  {
    name: 'sync',
    description: `Bring \`.register/\` up to date with the team server and send what you changed in it. Call it after you edit files in \`.register/\`, and before you read a card someone else may have changed. The answer lists anything the server refused. ${FILES}`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(s) { return reportLines(await sync(s)) },
  },
]

export const toolNames = TOOLS.map((t) => t.name)

type Json = Record<string, any>

export async function runMcp(host: Host, o: SessionOptions, input: NodeJS.ReadableStream, write: (line: string) => void): Promise<void> {
  let session: Session | undefined
  const sessionOf = () => (session ??= openSession(host, o))
  const reply = (id: unknown, result: unknown) => write(JSON.stringify({ jsonrpc: '2.0', id, result }))
  const fail = (id: unknown, code: number, message: string) => write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }))

  const call = async (name: string, args: Json): Promise<Json> => {
    const tool = TOOLS.find((t) => t.name === name)
    if (!tool) return { isError: true, content: [{ type: 'text', text: `There is no tool called ${name}.` }] }
    try {
      return { content: [{ type: 'text', text: (await tool.run(sessionOf(), args)).join('\n') }] }
    } catch (e) {
      const why = refusalText(e, typeof args.id === 'string' ? args.id : '')
        ?? (e instanceof OfflineError ? `${e.message} Your files are untouched; try again when the server is back.`
          : e instanceof AuthError || e instanceof UsageError || (e as Error).name === 'NotLinkedError' || (e as Error).name === 'NotLoggedInError' ? (e as Error).message
            : `Something went wrong: ${(e as Error).message}`)
      return { isError: true, content: [{ type: 'text', text: why }] }
    }
  }

  const handle = async (msg: Json): Promise<void> => {
    const { id, method } = msg
    const isRequest = id !== undefined && id !== null
    switch (method) {
      case 'initialize': {
        const asked = msg.params?.protocolVersion
        return reply(id, {
          protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'agent-register', version: '0.1.0' },
          instructions: `Cards, locks and news for an Agent Register project on a team server. ${FILES}`,
        })
      }
      case 'ping': return isRequest ? reply(id, {}) : undefined
      case 'tools/list': return reply(id, { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
      case 'tools/call': {
        const name = msg.params?.name
        if (typeof name !== 'string') return fail(id, -32602, 'tools/call needs a tool name.')
        return reply(id, await call(name, (msg.params?.arguments && typeof msg.params.arguments === 'object' ? msg.params.arguments : {}) as Json))
      }
      default:
        // Notifications (no id) are never answered, whether or not they are known.
        if (isRequest) fail(id, -32601, `Method not found: ${String(method)}`)
    }
  }

  const rl = readline.createInterface({ input, crlfDelay: Infinity })
  const running: Promise<void>[] = []
  rl.on('line', (line) => {
    if (!line.trim()) return
    let msg: Json
    try {
      msg = JSON.parse(line)
    } catch {
      return fail(null, -32700, 'Parse error')
    }
    if (Array.isArray(msg) || msg === null || typeof msg !== 'object') return fail(null, -32600, 'Invalid request')
    running.push(handle(msg).catch((e) => { if (msg.id !== undefined) fail(msg.id, -32603, (e as Error).message) }))
  })
  await new Promise<void>((resolve) => rl.once('close', resolve))
  await Promise.allSettled(running)
}
