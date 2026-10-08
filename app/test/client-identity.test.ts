// One folder, one name per card: the server keys a lock on the exact <agent>/<code>, so the client remembers which name
// took each card and keeps using it, whatever the agent says later.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDoc } from '../src/core/parse'
import { T1, makeFolder, serveTeam } from './client-helpers'

const t1 = `tasks/${T1}-fix-login-redirect.md`
const m1 = `memory/${T1}.md`
const memory = (id: string, body: string) => `---\ntask: ${id}\nagent: claude\nupdated: 2026-10-08\ncommit:\n---\n${body}`
const serverDoc = async (team: any, p: string) => parseDoc(await team.ws.sqlFiles('demo').readText(p))
const events = async (team: any) => (await team.db.all('SELECT type, actor FROM events WHERE project = ? AND task = ? ORDER BY id', ['demo', T1])) as { type: string; actor: string }[]

/** The sync state files of a home: the recorded names live there. */
function recordedNames(home: string): Record<string, string> {
  const dir = path.join(home, 'client')
  const out: Record<string, string> = {}
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) Object.assign(out, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).names ?? {})
  return out
}

async function linkedAs(http: any, who: any, agent: string) {
  const f = await makeFolder(http, who, { link: false })
  const l = await f.run(['link', 'demo', '--agent', agent])
  if (l.code !== 0) throw new Error(l.err + l.out)
  return f
}

describe('a folder that uses two agent names', () => {
  it('keeps using the name a card was taken with, for sync, refresh and release, and says so once', async () => {
    const { team, http } = await serveTeam()
    const a = await linkedAs(http, team.sz, 'claude-code')
    expect((await a.run(['sync'])).code).toBe(0)
    const took = await a.run(['take', T1, '--agent', 'claude'])
    expect(took.code, took.err + took.out).toBe(0)
    expect((await serverDoc(team, t1)).data.claimed_by).toBe('claude/sz')
    expect(Object.values(recordedNames(a.home))).toEqual(['claude'])

    a.write(m1, memory(T1, '## Done\nWorking.\n'))
    const synced = await a.run(['sync'])
    expect(synced.code, synced.err + synced.out).toBe(0)
    expect(synced.out).toContain(`Using the name claude for ${T1}, because this folder took it under that name.`)
    expect(await team.ws.sqlFiles('demo').readText(m1)).toContain('Working.')
    expect((await serverDoc(team, t1)).data.claimed_by).toBe('claude/sz')

    a.edit(m1, 'Working.', 'Working.\nMore.')
    const again = await a.run(['sync'])
    expect(again.code, again.err + again.out).toBe(0)
    expect((again.out.match(/Using the name claude/g) ?? []).length).toBe(1)

    const refreshed = await a.run(['refresh'])
    expect(refreshed.code, refreshed.err + refreshed.out).toBe(0)
    expect(refreshed.out).toContain(`Refreshed the lock on ${T1}`)

    const released = await a.run(['release', T1, '--status', 'in review'])
    expect(released.code, released.err + released.out).toBe(0)
    const doc = await serverDoc(team, t1)
    expect(String(doc.data.claimed_by ?? '')).toBe('')
    expect(doc.data.status).toBe('in review')
    expect(recordedNames(a.home)).toEqual({})
    const log = await events(team)
    expect(log.filter((e) => e.type === 'claimed' || e.type === 'released').every((e) => e.actor === 'claude/sz')).toBe(true)
  })

  it('records the name for a card taken with next, and for a claim written into the file', async () => {
    const { team, http } = await serveTeam()
    const a = await linkedAs(http, team.sz, 'claude-code')
    await a.run(['sync'])
    expect((await a.run(['next', '--tags', 'auth', '--agent', 'claude'])).code).toBe(0)
    expect(Object.values(recordedNames(a.home))).toEqual(['claude'])
    const b = await linkedAs(http, team.ak, 'codex')
    await b.run(['sync'])
    const t3 = 'tasks/T-20261008-sz-3-update-the-docs.md'
    b.edit(t3, /claimed_by:.*/, 'claimed_by: x/ak')
    b.edit(t3, /claimed_at:.*/, 'claimed_at: 2026-10-08T09:00:00Z')
    expect((await b.run(['sync', '--agent', 'other'])).code).toBe(0)
    expect(Object.values(recordedNames(b.home))).toEqual(['other'])
    expect((await serverDoc(team, t3)).data.claimed_by).toBe('other/ak')
    // later syncs with another name still work on that card
    b.write(`memory/T-20261008-sz-3.md`, memory('T-20261008-sz-3', '## Done\nDocs.\n'))
    const later = await b.run(['sync', '--agent', 'yet-another'])
    expect(later.code, later.err + later.out).toBe(0)
    expect(later.out).toContain('Using the name other for T-20261008-sz-3')
  })

  it('explains a lock the same person holds under another name, from another folder', async () => {
    const { team, http } = await serveTeam()
    const a = await linkedAs(http, team.sz, 'claude-code')
    const c = await linkedAs(http, team.sz, 'claude-code')
    await a.run(['sync'])
    await c.run(['sync'])
    expect((await a.run(['take', T1, '--agent', 'claude'])).code).toBe(0)
    c.write(m1, memory(T1, '## Done\nFrom the other folder.\n'))
    const r = await c.run(['sync'])
    expect(r.code).toBe(3)
    expect(r.out).toContain('your own lock')
    expect(r.out).toContain(`register release ${T1} --agent claude`)
    expect(r.out).toContain('--agent claude')
    expect(r.out).not.toContain('ask claude/sz to release')
    // following the advice works
    const rel = await c.run(['release', T1, '--agent', 'claude'])
    expect(rel.code, rel.err + rel.out).toBe(0)
    expect(String((await serverDoc(team, t1)).data.claimed_by ?? '')).toBe('')
  })

  it('forgets a name once the server shows the card is no longer held under it', async () => {
    const { team, http } = await serveTeam()
    const a = await linkedAs(http, team.sz, 'claude-code')
    const c = await linkedAs(http, team.sz, 'claude-code')
    await a.run(['sync'])
    await c.run(['sync'])
    await a.run(['take', T1, '--agent', 'claude'])
    expect(Object.values(recordedNames(a.home))).toEqual(['claude'])
    expect((await c.run(['release', T1, '--agent', 'claude'])).code).toBe(0)
    const r = await a.run(['sync'])
    expect(r.code, r.err + r.out).toBe(0)
    expect(recordedNames(a.home)).toEqual({})
  })
})
