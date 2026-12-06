// A sync report as words for a person, or as JSON for a tool, and the exit code that stands for it.
import { type SyncReport } from './sync'

/** Exit codes. 3 is "the server refused something", 4 "the server cannot be reached", 5 "this folder is not linked". */
export const EXIT = { ok: 0, failed: 1, usage: 2, refused: 3, offline: 4, notLinked: 5 } as const

export function exitFor(r: SyncReport): number {
  if (r.status === 'in-sync') return EXIT.ok
  if (r.status === 'refused') return EXIT.refused
  if (r.status === 'offline') return EXIT.offline
  return EXIT.failed
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export function reportLines(r: SyncReport): string[] {
  if (r.status === 'offline') return [`Offline: ${r.message ?? 'the server cannot be reached'} Your files were not touched; the next sync sends what you changed.`]
  if (r.status === 'error') return [`Sync did not finish: ${r.message ?? 'unknown problem'}`]
  const parts = [r.pulled.length ? `${plural(r.pulled.length, 'file')} received` : '', r.pushed.length ? `${plural(r.pushed.length, 'file')} sent` : '', r.removed.length ? `${plural(r.removed.length, 'file')} removed` : '']
  const done = parts.filter(Boolean)
  const lines = [`${r.refusals.length + r.unpushed.length ? 'Synced, with problems' : 'In sync'} with ${r.server} (project ${r.project}, revision ${r.rev})${done.length ? `: ${done.join(', ')}` : ''}.`]
  for (const a of r.actions) lines.push(`  ${a[0]!.toUpperCase()}${a.slice(1)}.`)
  for (const x of r.refusals) {
    lines.push(`Refused: ${x.message}`)
    if (x.saved) lines.push(`  Your version is saved in .register/${x.saved}; ${x.path} is back to the server's version.`)
  }
  for (const x of r.unpushed) lines.push(`Not sent: ${x.message}`)
  if (r.refusals.length + r.unpushed.length) lines.push('  The same notes are in .register/SYNC-NOTES.md. Delete that file once you have read it.')
  return lines
}

/** What `--json` prints. Nothing secret is in a report, but the shape is chosen here so it stays so. */
export function reportJson(r: SyncReport): Record<string, unknown> {
  return {
    status: r.status, ...(r.message ? { message: r.message } : {}), server: r.server, project: r.project, ...(r.by ? { by: r.by } : {}), rev: r.rev,
    pulled: r.pulled, removed: r.removed, pushed: r.pushed, actions: r.actions, refusals: r.refusals, unpushed: r.unpushed,
  }
}
