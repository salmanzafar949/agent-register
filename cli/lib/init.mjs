// Sets a project up: asks what it must, then creates what is missing, in order.
import { checkInitials, checkSync, syncLine, UsageError } from './args.mjs'
import { ensureRegister } from './register.mjs'
import { ensureBlock } from './block.mjs'
import { ensurePointers, checkTools } from './pointers.mjs'
import { ensureIgnored } from './gitignore.mjs'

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
  if (ask && !opts.workflow) {
    out.workflow = /^y(es)?$/i.test((await io.ask('Add the optional work loop to AGENTS.md? [y/N]: ')).trim())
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

  const register = await ensureRegister(projectDir)
  const block = await ensureBlock(projectDir, { initials: a.initials, sync, workflow: a.workflow })
  const pointers = await ensurePointers(projectDir, { tools: a.tools })
  const gitignore = await ensureIgnored(projectDir, { commit: a.commit })
  return { register, block, pointers, gitignore }
}

const BLOCK_URL = 'https://github.com/salmanzafar949/agent-register/blob/main/AGENTS-BLOCK.md'

/** The lines printed after a run. */
export function report({ register, block, pointers, gitignore }) {
  const created = [...register.created]
  const kept = []
  if (block.action === 'created') created.push('AGENTS.md')
  else if (block.action === 'appended') created.push('AGENTS.md (block added at the end)')
  else if (block.action !== 'outside') kept.push('AGENTS.md')
  created.push(...pointers.written)
  kept.push(...pointers.kept)
  if (gitignore.action === 'added') created.push('.gitignore (.register/ added)')
  if (gitignore.action === 'kept') kept.push('.gitignore')

  const lines = []
  if (created.length) lines.push('Created:', ...created.map((f) => `  ${f}`))
  else lines.push('Nothing to create: this project is already set up.')
  const left = kept.length + register.kept.length
  if (left) lines.push(`Left alone: ${left} file${left === 1 ? '' : 's'} that already existed.`)
  if (block.action === 'kept-older') {
    lines.push('', 'AGENTS.md has an older Agent Register block. Agents will not use learnings/',
      `until it is replaced with the block in AGENTS-BLOCK.md: ${BLOCK_URL}`)
  }
  const outside = [...pointers.skipped]
  if (block.action === 'outside') outside.unshift('AGENTS.md')
  if (outside.length) {
    lines.push('', `Skipped, because each is a link to a file outside this folder: ${outside.join(', ')}.`)
    if (block.action === 'outside') lines.push(`Add the block to that file yourself: ${BLOCK_URL}`)
  }
  if (gitignore.action === 'outside') lines.push('', '.gitignore is a link to a file outside this folder, so .register/ was not added to it.')
  if (register.linkedTo) lines.push('', `.register is a link to ${register.linkedTo}; the register files are there.`)
  if (gitignore.action === 'tracked') lines.push('', 'Git already tracks .register/, so it was not added to .gitignore.')
  if (gitignore.action === 'committed') lines.push('', '.register/ is committed to Git, so it was not added to .gitignore.')
  lines.push('', 'Next: ask any agent to do something. The block makes it create the first task.')
  return lines
}
