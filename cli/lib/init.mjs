// Sets a project up: asks what it must, then creates what is missing, in order.
import { checkBoard, checkInitials, checkSync, syncLine, UsageError } from './args.mjs'
import { ensureDocs } from './docs.mjs'
import { detectProject, projectLine } from './detect.mjs'
import { ensureRegister } from './register.mjs'
import { ensureBlock } from './block.mjs'
import { ensurePointers, checkTools } from './pointers.mjs'
import { ensureIgnored, gitTracks } from './gitignore.mjs'
import { findMemoryFolders, importMemory, IMPORT_FOLDER } from './memory.mjs'
import { ensureSkills } from './skills.mjs'

/** Asks until the answer passes `check`, printing why it did not. */
async function askUntil(io, question, check) {
  for (;;) {
    try {
      return check(await io.ask(question))
    } catch (err) {
      if (!(err instanceof UsageError)) throw err
      io.log(err.message)
    }
  }
}

/** Fills in whatever the flags left out, by asking when there is a terminal. */
async function answers(opts, io) {
  const out = { ...opts }
  if (out.initials === undefined) {
    if (!io.isTTY) throw new UsageError('No initials given. Pass --initials, for example: agent-register init --initials sz')
    out.initials = await askUntil(io, 'Your initials (lowercase, for example sz): ', checkInitials)
  }
  const ask = io.isTTY && !out.yes
  if (ask && out.sync === undefined && !out.commit) {
    const choice = await askUntil(io, 'How is .register/ shared?\n  1) Not shared, local only\n  2) A sync command or tool\n  3) Committed to Git\nChoose [1]: ', (a) => {
      const c = a.trim() || '1'
      if (!['1', '2', '3'].includes(c)) throw new UsageError('Type 1, 2 or 3.')
      return c
    })
    if (choice === '2') out.sync = await askUntil(io, 'Sync command, or a sentence saying which tool to use: ', checkSync)
    if (choice === '3') out.commit = true
  }
  if (ask && out.board === undefined) {
    const answer = (await io.ask('Does your team track work on a board (Jira, Linear, Azure DevOps, GitHub issues)?\nName it and show what an id looks like, for example "Jira, ids like SHOP-123". Press Enter for none: ')).trim()
    out.board = answer ? checkBoard(answer) : 'none'
  }
  if (ask && !opts.workflow) {
    out.workflow = /^y(es)?$/i.test((await io.ask('Add the optional work loop to AGENTS.md? [y/N]: ')).trim())
  }
  if (ask && !opts.docs) {
    out.docs = /^y(es)?$/i.test((await io.ask('Add product documentation pages in docs/product/, kept up to date by agents? [y/N]: ')).trim())
  }
  return out
}

const files = (n) => `${n} file${n === 1 ? '' : 's'}`

/**
 * Which older memory folders to move. Nothing moves unless the person said so:
 * by naming the folder with --import-memory, or by answering yes at a terminal.
 * A plain `memory/` may be unrelated to agents, so its question defaults to no.
 */
async function memoryChoices(projectDir, opts, io) {
  if (opts.keepMemory) return []
  const out = []
  for (const found of await findMemoryFolders(projectDir)) {
    let move = opts.importMemory?.includes(found.name) ?? false
    if (!opts.importMemory && io.isTTY && !opts.yes) {
      const yes = found.name === '.memory'
      const answer = (await io.ask(`Found ${found.name}/ (${files(found.files)}). Move it into .register/artifacts/${IMPORT_FOLDER}/? ${yes ? '[Y/n]' : '[y/N]'}: `)).trim()
      move = answer === '' ? yes : /^y(es)?$/i.test(answer)
    }
    out.push({ ...found, move })
  }
  return out
}

/**
 * `io` is `{ isTTY, ask(question) -> Promise<string>, log(line) }`.
 * Everything is checked before the first write, so a bad answer changes nothing.
 */
export async function init(projectDir, opts, io) {
  checkTools(opts.tools)
  const a = await answers(opts, io)
  const sync = syncLine(a)
  const found = await detectProject(projectDir)
  const choices = await memoryChoices(projectDir, a, io)

  const register = await ensureRegister(projectDir)
  const block = await ensureBlock(projectDir, { initials: a.initials, sync, board: a.board ?? 'none', project: projectLine(found, a.project), workflow: a.workflow, docs: a.docs })
  const docs = a.docs ? await ensureDocs(projectDir) : undefined
  const pointers = await ensurePointers(projectDir, { tools: a.tools })
  const skills = a.noSkills ? undefined : await ensureSkills(projectDir)
  const gitignore = await ensureIgnored(projectDir, { commit: a.commit })
  const memory = []
  const today = new Date().toISOString().slice(0, 10)
  for (const c of choices) {
    if (!c.move) { memory.push({ name: c.name, action: 'left', files: c.files }); continue }
    const tracked = await gitTracks(projectDir, c.name) // asked before the move, while the files are still there
    memory.push({ name: c.name, tracked, ...(await importMemory(projectDir, today, c.name)) })
  }
  return { register, block, pointers, gitignore, memory, skills, docs, found: { ...found, said: a.project } }
}

const BLOCK_URL = 'https://github.com/salmanzafar949/agent-register/blob/main/AGENTS-BLOCK.md'

/** The lines printed after a run. */
export function report({ register, block, pointers, gitignore, memory = [], skills, docs, found }) {
  // The templates are one line, not one each.
  const isTemplate = (f) => f.startsWith('.register/templates/')
  const created = register.created.filter((f) => !isTemplate(f)).map((f) => (f === '.register/log' ? '.register/log (one line per small change)' : f))
  if (register.created.some(isTemplate)) created.push('.register/templates/ (the file formats, for agents to copy)')
  const kept = []
  if (block.action === 'created') created.push('AGENTS.md')
  else if (block.action === 'appended') created.push('AGENTS.md (block added at the end)')
  else if (block.action !== 'outside') kept.push('AGENTS.md')
  if (block.docsBlock === 'added' && block.action !== 'created' && block.action !== 'appended') created.push('AGENTS.md (documentation block added at the end)')
  created.push(...pointers.written)
  if (docs) created.push(...docs.created)
  kept.push(...pointers.kept)
  if (gitignore.action === 'added') created.push('.gitignore (.register/ added)')
  if (gitignore.action === 'kept') kept.push('.gitignore')

  const lines = []
  if (created.length) lines.push('Created:', ...created.map((f) => `  ${f}`))
  else lines.push('Nothing to create: this project is already set up.')
  const folders = (list) => list.map((f) => `${f}/`).join(' and ')
  if (skills?.installed.length) lines.push('', `Skills installed in ${folders(skills.installed)}: ${skills.names.join(', ')}.`)
  const left = kept.length + register.kept.length + (skills?.kept ?? 0)
  if (left) lines.push(`Left alone: ${left} file${left === 1 ? '' : 's'} that already existed.`)
  if (block.action === 'kept-older') {
    lines.push('', 'AGENTS.md has an older Agent Register block. Agents will not use learnings/ or the',
      `quick path for small changes until it is replaced with the block in AGENTS-BLOCK.md: ${BLOCK_URL}`)
  }
  if (docs?.memoryTemplate === 'kept' && !docs.kept.includes('.register/templates/memory.md')) {
    lines.push('', '.register/templates/memory.md was changed by hand, so it was left alone. Add a "## Docs" section to it, so agents say which pages they changed.')
  }
  const outside = [...pointers.skipped, ...(register.skipped ?? []), ...(skills?.skipped ?? []), ...(docs?.skipped ?? [])]
  if (block.action === 'outside') outside.unshift('AGENTS.md')
  if (outside.length) {
    lines.push('', `Skipped, because each is a link that leaves this folder, or a file is in the way: ${outside.join(', ')}.`)
    if (block.action === 'outside') lines.push(`Add the block to that file yourself: ${BLOCK_URL}`)
  }
  if (gitignore.action === 'outside') lines.push('', '.gitignore is a link to a file outside this folder, so .register/ was not added to it.')
  if (register.linkedTo) lines.push('', `.register is a link to ${register.linkedTo}; the register files are there.`)
  for (const m of memory) {
    const to = `.register/artifacts/${IMPORT_FOLDER}/`
    if (m.action === 'moved') {
      lines.push('', `Moved ${files(m.moved)} from ${m.name}/ into ${to}${m.removed ? `, and removed the empty ${m.name}/.` : '.'}`)
      if (m.renamed) lines.push(`${files(m.renamed)} got a new name, with (2) added, because the name was taken.`)
      if (m.skipped.length) lines.push(`Left in ${m.name}/ because they are links or not ordinary files: ${m.skipped.join(', ')}`)
      if (m.tracked) lines.push(`Git tracks ${m.name}/, so it now shows those files as deleted. Committing that removes them from the repository for everyone; the files themselves are in ${to}`)
    }
    if (m.action === 'left') lines.push('', `Found ${m.name}/ (${files(m.files)}). It was left where it is. To move it into ${to}:`, `  agent-register init --import-memory ${m.name}`)
    if (m.action === 'destination-outside') lines.push('', `${m.name}/ was not moved: ${to} is a link to a folder outside this project.`)
  }
  if (gitignore.action === 'tracked') lines.push('', 'Git already tracks .register/, so it was not added to .gitignore.')
  if (gitignore.action === 'committed') lines.push('', '.register/ is committed to Git, so it was not added to .gitignore.')
  if (found && !found.said && (block.action === 'created' || block.action === 'appended')) {
    const git = found.git ? 'in Git' : 'not in Git'
    lines.push('', found.code
      ? `This looks like a code project (${found.signs.join(', ')}), ${git}. AGENTS.md says so on its Project line.`
      : `This looks like it is not a code project, and ${git}. AGENTS.md says so on its Project line, so agents do not look for tests${found.git ? '' : ' or commits'}. If that is wrong, edit the line, or set it with --project.`)
  }
  lines.push('', 'Next: ask any agent to do something. The block makes it create the first task.')
  return lines
}
