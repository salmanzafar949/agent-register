// Keeps .register/ out of Git, unless the project commits its register.
import { readFile, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import path from 'node:path'
import { linksOutside } from './inside.mjs'

const IGNORES_REGISTER = /^\/?\.register(\/\*?)?$/

/** True when Git already has files under `rel`. False outside a repository or without git. */
export function gitTracks(projectDir, rel, env) {
  return new Promise((resolve) => {
    execFile('git', ['ls-files', '--', rel], { cwd: projectDir, env: env ?? process.env }, (err, stdout) => {
      resolve(!err && stdout.trim() !== '')
    })
  })
}

/**
 * `committed`: the user said the register is committed. `tracked`: Git already
 * has it, so it is treated as committed. `kept`: already ignored. `added`: the
 * line was written. `outside`: .gitignore is a link to a file outside the
 * project, which is not written through.
 */
export async function ensureIgnored(projectDir, { commit, env } = {}) {
  if (commit) return { action: 'committed' }
  if (await gitTracks(projectDir, '.register', env)) return { action: 'tracked' }

  const file = path.join(projectDir, '.gitignore')
  if (await linksOutside(projectDir, file)) return { action: 'outside' }
  const existing = await readFile(file, 'utf8').catch((err) => {
    if (err.code === 'ENOENT') return ''
    throw err
  })
  if (existing.split('\n').some((line) => IGNORES_REGISTER.test(line.trim()))) return { action: 'kept' }

  const eol = existing.includes('\r\n') ? '\r\n' : '\n'
  const gap = existing === '' || existing.endsWith('\n') ? '' : eol
  await writeFile(file, existing + gap + '.register/' + eol)
  return { action: 'added' }
}
