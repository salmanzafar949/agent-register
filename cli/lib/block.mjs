// Fills the block with a project's initials and sync, and adds it to AGENTS.md.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { readSource } from './source.mjs'
import { linksOutside } from './inside.mjs'

/**
 * Replaces the block's `Initials:`, `Sync:`, `Board:` and `Project:` lines. Done by line, not with
 * String.replace, so `$&` or `$1` in a sync command stays as the person typed it.
 */
export function fillBlock(block, { initials, sync, board = 'none', project = 'code, in Git' }) {
  return block.split('\n').map((line) => {
    if (line.startsWith('Initials:')) return `Initials: ${initials}`
    if (line.startsWith('Sync:')) return `Sync: ${sync}`
    if (line.startsWith('Board:')) return `Board: ${board}`
    if (line.startsWith('Project:')) return `Project: ${project}`
    return line
  }).join('\n')
}

/** Whether a file already has the block: `none`, `current`, or `older` (written before learnings, the templates folder, the Board line or the quick path for small changes). */
export function findBlock(agentsText) {
  if (!/^## Agent Register\b/m.test(agentsText)) return 'none'
  const current = agentsText.includes('learnings/index') && agentsText.includes('.register/templates/') && agentsText.includes('.register/log') && /^Board:/m.test(agentsText) && /^Project:/m.test(agentsText)
  return current ? 'current' : 'older'
}

/** Whether a file already has the optional documentation block. */
export function hasDocsBlock(agentsText) {
  return /^## Product documentation\b/m.test(agentsText)
}

async function blockText({ initials, sync, board, project, workflow, docs }) {
  let text = fillBlock(await readSource('AGENTS-BLOCK.md'), { initials, sync, board, project }).trimEnd() + '\n'
  if (workflow) text += '\n' + (await readSource('WORKFLOW-BLOCK.md')).trimEnd() + '\n'
  if (docs) text += '\n' + (await readSource('DOCS-BLOCK.md')).trimEnd() + '\n'
  return text
}

/** Appends `block` to the end of a file's text, after one blank line, in the file's own line endings. */
function append(existing, block) {
  const eol = existing.includes('\r\n') ? '\r\n' : '\n'
  const body = existing.replace(/[\r\n]+$/, '')
  return (body ? body + eol + eol : '') + block.split('\n').join(eol)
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
    return { file: 'AGENTS.md', action: 'created', ...(opts.docs ? { docsBlock: 'added' } : {}) }
  }
  const found = findBlock(existing)
  if (found === 'none') {
    await writeFile(file, append(existing, await blockText(opts)))
    return { file: 'AGENTS.md', action: 'appended', ...(opts.docs ? { docsBlock: 'added' } : {}) }
  }
  // The main block is never touched. The documentation block can be switched on later, by adding it.
  const action = found === 'current' ? 'kept' : 'kept-older'
  if (!opts.docs) return { file: 'AGENTS.md', action }
  if (hasDocsBlock(existing)) return { file: 'AGENTS.md', action, docsBlock: 'kept' }
  await writeFile(file, append(existing, (await readSource('DOCS-BLOCK.md')).trimEnd() + '\n'))
  return { file: 'AGENTS.md', action, docsBlock: 'added' }
}
