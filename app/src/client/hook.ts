// `register hook`: one command a tool runs at the start of a session and before each step. It brings the folder up to
// date, then prints what the agent should know and has not been told: changes to the cards it watches, and anything it
// wrote that the server refused. When there is nothing, it prints nothing. It never fails the step it is run for: every
// path ends in exit code 0.
import { openSession, type Host, type SessionOptions, NotLinkedError, NotLoggedInError } from './session'
import { sync, takeUnreported } from './sync'
import { ackInbox, inboxLine, readInbox } from './cards'

export async function runHook(host: Host, o: SessionOptions = {}): Promise<number> {
  const say = (line: string) => host.io.out(line)
  try {
    const s = openSession(host, { ...o, timeoutMs: o.timeoutMs ?? 4000 })
    const report = await sync(s, { lockWaitMs: 2000 })
    if (report.status === 'offline') {
      say('register: the team server cannot be reached. Working from the local files; changes are sent by the next sync.')
      return 0
    }
    if (report.status === 'error' && !report.busy) say(`register: sync did not finish: ${report.message}`)
    const lines: string[] = []
    let ack = 0
    try {
      const inbox = await readInbox(s)
      for (const e of inbox.events) lines.push(inboxLine(e))
      ack = inbox.ack_through
      for (const c of await takeUnreported(s)) lines.push(`${c.kind === 'unpushed' ? 'Not sent' : 'Refused'}: ${c.message}${c.saved ? ` (your version: .register/${c.saved})` : ''}`)
      for (const l of lines) say(l)
      await ackInbox(s, ack).catch(() => undefined)
    } catch {
      // The hook is advice. A server that stops answering between two calls is not worth stopping a step for.
    }
  } catch (e) {
    if (e instanceof NotLinkedError) return 0
    if (e instanceof NotLoggedInError) say(`register: ${e.message}`)
    else say(`register: ${(e as Error).message}`)
  }
  return 0
}
