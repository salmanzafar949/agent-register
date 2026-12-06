// Writes the small file a tool needs when it does not read AGENTS.md itself.
import { readFile, writeFile, lstat, access } from 'node:fs/promises'
import path from 'node:path'
import { TOOLS } from '../tools.mjs'
import { UsageError } from './args.mjs'
import { realTarget, linksOutside } from './inside.mjs'

const exists = (file) => access(file).then(() => true, () => false)
// "@AGENTS.md" or "@./AGENTS.md", not part of a longer path or name.
const IMPORTS_AGENTS = /(^|[\s(])@(\.\/)?AGENTS\.md(?![\w.\/-])/m

/** Which tools get a pointer: those marked `always`, those asked for, and those whose marker files exist. */
async function wanted(projectDir, asked) {
  const out = []
  for (const tool of TOOLS) {
    if (!tool.pointer) continue
    let use = tool.when === 'always' || asked.includes(tool.id)
    for (const marker of tool.markers ?? []) use ||= await exists(path.join(projectDir, marker))
    if (use) out.push(tool)
  }
  return out
}

/** True when `file` and the project's AGENTS.md are one file, through a link in either direction. */
async function isAgentsFile(projectDir, file) {
  const info = await lstat(file).catch(() => undefined)
  if (!info) return false
  return (await realTarget(file)) === (await realTarget(path.join(projectDir, 'AGENTS.md')))
}

/** Throws when a tool id is not in the table. */
export function checkTools(tools) {
  const known = TOOLS.map((t) => t.id)
  for (const id of tools ?? []) {
    if (!known.includes(id)) throw new UsageError(`Unknown tool: ${id}. Known: ${known.join(', ')}`)
  }
}

export async function ensurePointers(projectDir, { tools } = {}) {
  const asked = tools ?? []
  checkTools(asked)

  const written = []
  const kept = []
  const skipped = [] // links that lead outside the project: never written through
  for (const tool of await wanted(projectDir, asked)) {
    const { file: name, line } = tool.pointer
    const file = path.join(projectDir, name)
    if (await isAgentsFile(projectDir, file)) { kept.push(name); continue }
    if (await linksOutside(projectDir, file)) { skipped.push(name); continue }
    const existing = await readFile(file, 'utf8').catch((err) => {
      if (err.code === 'ENOENT') return undefined
      throw err
    })
    if (existing !== undefined && IMPORTS_AGENTS.test(existing)) { kept.push(name); continue }
    if (existing === undefined || existing.trim() === '') {
      await writeFile(file, line + '\n')
    } else {
      const eol = existing.includes('\r\n') ? '\r\n' : '\n'
      await writeFile(file, existing.replace(/[\r\n]+$/, '') + eol + eol + line + eol)
    }
    written.push(name)
  }
  return { written, kept, skipped }
}
