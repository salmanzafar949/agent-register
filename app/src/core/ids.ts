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

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The next child ID, from the `### <parent id>.<n>` headings in a task body. */
export function nextChildId(parentId: string, body: string): string {
  const re = new RegExp(`^###\\s+${escapeRe(parentId)}\\.(\\d+)\\b`, 'gm')
  let max = 0
  for (const m of body.matchAll(re)) max = Math.max(max, Number(m[1]))
  return `${parentId}.${max + 1}`
}
