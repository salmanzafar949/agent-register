// Creates the parts of .register/ that are missing. Never replaces a file that exists.
import { mkdir, writeFile, stat } from 'node:fs/promises'
import { linksOutside, realTarget } from './inside.mjs'
import path from 'node:path'
import { readSource } from './source.mjs'

/** `history/` is left out: tools create it when they first write to it. */
export const FOLDERS = ['tasks', 'artifacts', 'memory', 'mistakes', 'learnings', 'sprints']

/** Writes `text` to `file` only if nothing is there. Returns true when it wrote. */
export async function writeIfMissing(file, text) {
  try {
    await writeFile(file, text, { flag: 'wx' })
    return true
  } catch (err) {
    if (err.code === 'EEXIST') return false
    throw err
  }
}

/**
 * Returns the paths it created and the ones it left alone, relative to
 * `projectDir`, and `linkedTo` when `.register` is a link to a folder elsewhere.
 */
export async function ensureRegister(projectDir) {
  const root = path.join(projectDir, '.register')
  const info = await stat(root).catch(() => undefined)
  if (info && !info.isDirectory()) throw new Error('.register exists and is not a folder. Move it away and run this again.')

  const header = await readSource('templates/index')
  const files = FOLDERS.map((f) => [`.register/${f}/index`, header])
  files.push(['.register/index', await readSource('templates/contents.md')])

  const created = []
  const kept = []
  for (const [rel, text] of files) {
    const file = path.join(projectDir, rel)
    await mkdir(path.dirname(file), { recursive: true })
    if (await writeIfMissing(file, text)) created.push(rel)
    else kept.push(rel)
  }
  // A linked .register is someone's own choice (a synced folder, say), so it is
  // used, and the caller is told where the files went.
  const linkedTo = (await linksOutside(projectDir, root)) ? await realTarget(root) : undefined
  return linkedTo ? { created, kept, linkedTo } : { created, kept }
}
