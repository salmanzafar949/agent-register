// Fills the block with a project's initials and sync, and adds it to AGENTS.md.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { readSource } from './source.mjs'
import { linksOutside } from './inside.mjs'

/**
 * Replaces the block's `Initials:` and `Sync:` lines. Done by line, not with
 * String.replace, so `$&` or `$1` in a sync command stays as the person typed it.
 */
export function fillBlock(block, { initials, sync }) {
  return block.split('\n').map((line) => {
    if (line.startsWith('Initials:')) return `Initials: ${initials}`
    if (line.startsWith('Sync:')) return `Sync: ${sync}`
    return line
  }).join('\n')
}

/** Whether a file already has the block: `none`, `current`, or `older` (written before learnings and the templates folder). */
export function findBlock(agentsText) {
  if (!/^## Agent Register\b/m.test(agentsText)) return 'none'
  return agentsText.includes('learnings/index') && agentsText.includes('.register/templates/') ? 'current' : 'older'
}

async function blockText({ initials, sync, workflow }) {
  let text = fillBlock(await readSource('AGENTS-BLOCK.md'), { initials, sync }).trimEnd() + '\n'
  if (workflow) text += '\n' + (await readSource('WORKFLOW-BLOCK.md')).trimEnd() + '\n'
  return text
}

/** Adds the block to the end of AGENTS.md, or creates the file. An existing block is never touched. */
export async function ensureBlock(projectDir, opts) {
  const file = path.join(projectDir, 'AGENTS.md')
  if (await linksOutside(projectDir, file)) return { file: 'AGENTS.md', action: 'outside' }
  const existing = await readFile(file, 'utf8').catch((err) => {
    if (err.code === 'ENOENT') return undefined
    throw err
  })
  if (existing === undefined) {
    await writeFile(file, await blockText(opts), { flag: 'wx' })
    return { file: 'AGENTS.md', action: 'created' }
  }
  const found = findBlock(existing)
  if (found === 'current') return { file: 'AGENTS.md', action: 'kept' }
  if (found === 'older') return { file: 'AGENTS.md', action: 'kept-older' }

  const eol = existing.includes('\r\n') ? '\r\n' : '\n'
  const body = existing.replace(/[\r\n]+$/, '')
  const block = (await blockText(opts)).split('\n').join(eol)
  await writeFile(file, (body ? body + eol + eol : '') + block)
  return { file: 'AGENTS.md', action: 'appended' }
}
