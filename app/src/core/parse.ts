import crypto from 'node:crypto'
import { parseDocument, visit } from 'yaml'

// A byte order mark, which some editors put first, is allowed before the opening line.
export const FRONT_MATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/

export interface Parsed {
  data: Record<string, unknown>
  body: string
  error?: string
}

export function parseDoc(raw: string): Parsed {
  const m = FRONT_MATTER.exec(raw)
  if (!m) return { data: {}, body: raw, error: 'no front matter' }
  try {
    const doc = parseDocument(m[1])
    if (doc.errors.length) throw doc.errors[0]
    // YAML reads `commit: 0123456` or `1234e56` as a number and loses the text.
    // Register fields are text, so keep what was written.
    visit(doc, {
      Scalar(_key, node) {
        if ((typeof node.value === 'number' || typeof node.value === 'bigint') && node.source) {
          node.value = node.source
        }
      },
    })
    const data = doc.toJS()
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      return { data: {}, body: m[2], error: 'front matter is not a list of fields' }
    }
    return { data: data as Record<string, unknown>, body: m[2] }
  } catch (e) {
    const reason = (e as Error).message.split('\n')[0]
    return { data: {}, body: m[2], error: `front matter cannot be parsed: ${reason}` }
  }
}

/** The SHA-256 of a text, in hex. With `empty` given, that is returned for an empty text. */
export const hashOf = (raw: string, empty?: string): string =>
  raw === '' && empty !== undefined ? empty : crypto.createHash('sha256').update(raw).digest('hex')

export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim())

export const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : []

// An index field is one line and pipe-separated, so it can contain neither.
export const oneLine = (s: string): string => s.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim()

export interface IndexLine {
  id: string
  title: string
  status: string
  updated: string
  path: string
}

export function parseIndex(raw: string): IndexLine[] {
  const out: IndexLine[] = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('- ')) continue
    const p = line.slice(2).split('|').map((s) => s.trim())
    if (p.length < 5) continue
    out.push({ id: p[0], title: p[1], status: p[2], updated: p[3], path: p.slice(4).join('|') })
  }
  return out
}

export const formatIndexLine = (l: IndexLine): string =>
  `- ${l.id} | ${l.title} | ${l.status} | ${l.updated} | ${l.path}`

// A tasks index status may be `in progress (codex/sz)` and a mistakes index status
// `active [auth, e2e]`. The status itself is the part before the ` (` or ` [`.
export function statusWord(status: string): string {
  const at = status.search(/\s[([]/)
  return (at < 0 ? status : status.slice(0, at)).trim()
}

const HEADING = /^(#{1,6})\s+(.*?)\s*$/

// The text under a markdown heading, up to the next heading of the same or a higher level.
export function sectionOf(body: string, heading: string): string {
  const lines = body.split(/\r?\n/)
  const want = heading.trim().toLowerCase()
  let level = 0
  const out: string[] = []
  for (const line of lines) {
    const h = HEADING.exec(line)
    if (level === 0) {
      if (h && h[2].toLowerCase() === want) level = h[1].length
      continue
    }
    if (h && h[1].length <= level) break
    out.push(line)
  }
  return out.join('\n').trim()
}

const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/

// The first sentence of a block of markdown, on one line with no pipe. HTML comments
// (the templates use them for hints) do not count as text.
export function firstSentence(text: string): string {
  const para = text.replace(/<!--[\s\S]*?-->/g, '').trim().split(/\r?\n[ \t]*\r?\n/)[0]
  const lines = para.split(/\r?\n/)
  const kept = [lines[0].replace(LIST_MARKER, '')]
  for (const line of lines.slice(1)) {
    if (LIST_MARKER.test(line)) break
    kept.push(line)
  }
  const flat = oneLine(kept.join(' '))
  // A sentence ends at . ! or ? followed by the end or by something that is not a
  // lowercase letter, so "e.g. before" and "AGENTS.md" do not end it.
  const m = /^.*?[.!?](?=$|\s+[^a-z\s])/.exec(flat)
  return m ? m[0] : flat
}

