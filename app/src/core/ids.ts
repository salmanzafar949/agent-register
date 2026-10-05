import { escapeRe } from './parse'

export const INITIALS = /^[a-z0-9]{1,8}$/

export function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  return slug || 'untitled'
}

/** The next task or mistake ID for a date (YYYY-MM-DD) and initials, after the highest one in `existing`. */
export function nextId(prefix: 'T' | 'M', date: string, initials: string, existing: string[]): string {
  const stem = `${prefix}-${date.replaceAll('-', '')}-${initials.toLowerCase()}-`
  let max = 0
  for (const id of existing) {
    if (!id.startsWith(stem)) continue
    const n = Number.parseInt(id.slice(stem.length), 10)
    if (n > max) max = n
  }
  return `${stem}${max + 1}`
}


/** The next sprint ID for the day the sprint starts (YYYY-MM-DD), after the highest one in `existing`. */
export function nextSprintId(start: string, existing: string[]): string {
  const stem = `S-${start.replaceAll('-', '')}-`
  let max = 0
  for (const id of existing) {
    if (!id.startsWith(stem)) continue
    const n = Number.parseInt(id.slice(stem.length), 10)
    if (n > max) max = n
  }
  return `${stem}${max + 1}`
}

/**
 * The next child ID: one past the highest `<parent id>.<n>` among the
 * `### <parent id>.<n>` headings in the parent's body and the IDs in `existing`
 * (children that have a file or an index line).
 */
export function nextChildId(parentId: string, body: string, existing: string[] = []): string {
  const re = new RegExp(`^###\\s+${escapeRe(parentId)}\\.(\\d+)\\b`, 'gm')
  let max = 0
  for (const m of body.matchAll(re)) max = Math.max(max, Number(m[1]))
  const own = new RegExp(`^${escapeRe(parentId)}\\.(\\d+)$`)
  for (const id of existing) {
    const m = own.exec(id)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `${parentId}.${max + 1}`
}
