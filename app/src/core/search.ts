import fs from 'node:fs'
import { resolveInside } from './paths'
import type { Register } from './register'

export interface Hit { path: string; line: number; snippet: string }

export const TEXT_FILE = /\.(md|txt|json|ya?ml|csv|log|html?|xml|js|ts|py|sh)$/i
const MAX_BYTES = 1_000_000

/** Case-insensitive plain-text search over tasks, memory, mistakes, sprints and text artifacts, one hit per matching line. */
export function search(reg: Register, query: string, limit = 200): Hit[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const hits: Hit[] = []
  const scan = (path: string, text: string): boolean => {
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].toLowerCase().includes(q)) continue
      hits.push({ path, line: i + 1, snippet: lines[i].trim().slice(0, 200) })
      if (hits.length >= limit) return true
    }
    return false
  }
  for (const e of [...reg.tasks, ...reg.memory, ...reg.mistakes, ...reg.sprints]) {
    if (scan(e.path, e.raw)) return hits
  }
  for (const a of reg.artifacts) {
    if (!TEXT_FILE.test(a.path) || a.size > MAX_BYTES) continue
    let text: string
    try {
      text = fs.readFileSync(resolveInside(reg.root, a.path), 'utf8')
    } catch {
      continue // removed, or replaced by a link out of the register, since the register was loaded
    }
    if (scan(a.path, text)) return hits
  }
  return hits
}
