// Creates the parts of .register/ that are missing. Never replaces a file that exists.
import { mkdir, writeFile, stat } from 'node:fs/promises'
import { linksOutside, realTarget } from './inside.mjs'
import path from 'node:path'
import { readSource } from './source.mjs'

/** `history/` is left out: tools create it when they first write to it. */
export const FOLDERS = ['tasks', 'artifacts', 'memory', 'mistakes', 'learnings', 'sprints']

/** The file formats copied into `.register/templates/`, for an agent to copy from: a new register has no file to learn the shape from. */
export const TEMPLATES = ['task.md', 'memory.md', 'mistake.md', 'learning.md', 'sprint.md', 'log']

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
  // Small changes add one line here in place of a task file. It starts as its two header lines, which give the format.
  files.push(['.register/log', await readSource('templates/log')])

  // Templates are skipped as a whole when their folder is a link that leaves the project.
  const skipped = []
  if (await linksOutside(projectDir, path.join(root, 'templates'))) skipped.push('.register/templates')
  else for (const name of TEMPLATES) files.push([`.register/templates/${name}`, await readSource(`templates/${name}`)])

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
  return { created, kept, ...(linkedTo ? { linkedTo } : {}), ...(skipped.length ? { skipped } : {}) }
}
