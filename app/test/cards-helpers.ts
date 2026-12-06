// A small register of cards, a server over it with a clock the test moves, and calls to the JSON API, for the tests of
// locks, the write rule, the event log and the inbox.
import { type Backend, HEADER, SQL_BACKENDS } from './helpers'
import { type Team, type Who, addPersonTo, makeTeam } from './team-helpers'

export { SQL_BACKENDS }
export type { Backend }

export interface CardSpec {
  id: string
  title?: string
  status?: string
  by?: string
  at?: string
  tags?: string[]
  parent?: string
  sprint?: string
  priority?: string
  updated?: string
  memory?: boolean
}

export const taskPath = (id: string, title = 'card'): string => `tasks/${id}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`

export function cardFile(c: CardSpec): string {
  const lines = [
    '---', `id: ${c.id}`, `title: ${c.title ?? `Card ${c.id}`}`, ...(c.parent ? [`parent: ${c.parent}`] : []), `status: ${c.status ?? 'open'}`,
    `claimed_by: ${c.by ?? ''}`, `claimed_at: ${c.at ?? ''}`, `tags: [${(c.tags ?? []).join(', ')}]`, `updated: ${c.updated ?? '2026-10-01'}`,
    ...(c.priority ? [`priority: ${c.priority}`] : []), ...(c.sprint ? [`sprint: ${c.sprint}`] : []),
    `memory: memory/${c.parent ?? c.id}.md`, 'artifacts: []', 'mistakes: []', '---', '## Goal', 'Do the thing.', '', '## Children', '',
  ]
  return lines.join('\n')
}

export const memoryFile = (id: string): string => `---\ntask: ${id}\nagent: claude-code\nupdated: 2026-10-01\ncommit:\n---\n## Done\nStarted.\n\n## Next step\nContinue.\n`

export const sprintFile = (id: string, status = 'active'): string => `---\nid: ${id}\nname: Sprint ${id}\nstart: 2026-10-01\nend: 2026-10-14\nstatus: ${status}\n---\n## Goal\nShip.\n`
export const mistakeFile = (id: string, task: string, tags: string[], status = 'active', rule = 'Always check the lock first.'): string =>
  `---\nid: ${id}\ntask: ${task}\ntags: [${tags.join(', ')}]\ndate: 2026-09-28\nstatus: ${status}\nsuperseded_by:\npromoted_to:\n---\n## What happened\nIt went wrong.\n\n## Rule for next time\n${rule}\n`

/** A learning file. `supersedes` may be a list of IDs, or a string to write the field exactly as given. */
export const learningFile = (id: string, task: string, tags: string[], sentence = 'Tokens rotate hourly.', supersedes: string[] | string = [], date = '2026-12-06'): string =>
  `---\nid: ${id}\ntask: ${task}\ntags: [${tags.join(', ')}]\ndate: ${date}\nsupersedes: ${typeof supersedes === 'string' ? supersedes : `[${supersedes.join(', ')}]`}\nrelated: []\n---\n## What is true\n${sentence} More detail follows.\n\n## How we know\nMeasured.\n\n## See also\n`

/** The files of a register with these cards, their memory files and indexes. */
export function register(cards: CardSpec[], extra: Record<string, string> = {}): Record<string, string> {
  const f: Record<string, string> = {
    'tasks/index': HEADER, 'memory/index': HEADER, 'mistakes/index': HEADER, 'artifacts/index': HEADER, 'sprints/index': HEADER,
  }
  for (const c of cards) {
    f[taskPath(c.id, c.title ?? 'card')] = cardFile(c)
    f['tasks/index'] += `- ${c.id} | ${c.title ?? `Card ${c.id}`} | ${c.status ?? 'open'}${c.by ? ` (${c.by})` : ''} | ${c.updated ?? '2026-10-01'} | ${taskPath(c.id, c.title ?? 'card')}\n`
    if (c.memory) {
      f[`memory/${c.id}.md`] = memoryFile(c.id)
      f['memory/index'] += `- ${c.id} | ${c.title ?? `Card ${c.id}`} | claude-code | 2026-10-01 | memory/${c.id}.md\n`
    }
  }
  return { ...f, ...extra }
}

export interface World {
  t: Team
  /** The server's clock, in ms. Move it to expire a lock. */
  clock: { t: number }
  /** Call the JSON API as a person's token. */
  api(who: Who, url: string, init?: RequestInit & { agent?: string; json?: unknown }): Promise<Response>
  /** Read a file straight from the database. */
  read(path: string): Promise<string>
  files: ReturnType<Team['ws']['sqlFiles']>
  /** Events in the log, oldest first. */
  events(): Promise<{ id: number; actor: string; type: string; task: string; data: Record<string, unknown> }[]>
  rev(): Promise<number>
}

export async function world(cards: CardSpec[], opts: { backend?: Backend; extra?: Record<string, string> } = {}): Promise<World> {
  const clock = { t: Date.now() }
  const backend = opts.backend === 'postgres' ? 'postgres' : 'sqlite'
  const t = await makeTeam({ now: () => clock.t, files: register(cards, opts.extra), backend })
  const files = t.ws.sqlFiles('demo')
  return {
    t, clock, files,
    api: async (who, url, init = {}) => {
      const { agent, json, ...rest } = init
      return await t.app.request(`/api/v1${url}`, {
        ...rest, ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
        headers: { authorization: `Bearer ${who.token}`, ...(agent ? { 'x-agent': agent } : {}), ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(rest.headers as Record<string, string> | undefined) },
      })
    },
    read: (p) => files.readText(p),
    events: async () => (await t.db.all<{ id: number; actor: string; type: string; task: string; data: string }>('SELECT id, actor, type, task, data FROM events WHERE project = ? ORDER BY id', ['demo']))
      .map((r) => ({ id: Number(r.id), actor: r.actor, type: r.type, task: r.task, data: JSON.parse(r.data) as Record<string, unknown> })),
    rev: () => files.currentRev(),
  }
}

export const P = '/p/demo'
export { addPersonTo }

/** An open server-sent events stream, read as text. */
export async function openStream(res: Response) {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  /** Read until the text so far contains `want`, or fail after three seconds. */
  const until = async (want: string): Promise<string> => {
    const deadline = Date.now() + 3000
    while (!text.includes(want)) {
      const left = deadline - Date.now()
      if (left <= 0) throw new Error(`never saw ${JSON.stringify(want)} in ${JSON.stringify(text)}`)
      const chunk = await Promise.race([reader.read(), new Promise<undefined>((resolve) => setTimeout(resolve, left))])
      if (!chunk) continue
      if (chunk.done) throw new Error(`stream ended before ${JSON.stringify(want)}: ${JSON.stringify(text)}`)
      text += decoder.decode(chunk.value, { stream: true })
    }
    return text
  }
  /** The messages received so far: { id, data }. */
  const messages = () => text.split('\n\n').filter((m) => m.includes('data: ')).map((m) => ({
    id: /^id: (.*)$/m.exec(m)?.[1] ?? '', data: JSON.parse(/^data: (.*)$/m.exec(m)![1]!) as Record<string, unknown>,
  }))
  return { res, until, text: () => text, messages, close: () => reader.cancel() }
}
