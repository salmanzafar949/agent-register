// Moves an older memory folder (.memory/ or memory/) into the register, when the
// person has agreed. Never overwrites, never follows a link.
import { readdir, lstat, mkdir, rename, copyFile, unlink, rmdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { linksOutside } from './inside.mjs'

/** The folder names looked for, in the order they are asked about. */
export const MEMORY_FOLDERS = ['.memory', 'memory']
/** Where moved files go, under the register's artifacts folder. Also the ID on their index lines. */
export const IMPORT_FOLDER = 'imported-memory'

const info = (p) => lstat(p).catch(() => undefined)
const isRealDir = async (p) => (await info(p))?.isDirectory() === true

async function countFiles(dir) {
  let n = 0
  for (const name of await readdir(dir)) {
    const st = await info(path.join(dir, name))
    if (st?.isDirectory()) n += await countFiles(path.join(dir, name))
    else if (st?.isFile()) n++
  }
  return n
}

/** The memory folders this project has: real folders only, never a link or a file. */
export async function findMemoryFolders(projectDir) {
  const found = []
  for (const name of MEMORY_FOLDERS) {
    const dir = path.join(projectDir, name)
    if (await isRealDir(dir)) found.push({ name, files: await countFiles(dir) })
  }
  return found
}

/** A name in `dir` that nothing has yet: `notes.md`, then `notes (2).md`, `notes (3).md`. */
async function freeName(dir, name) {
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`
    if (!(await info(path.join(dir, candidate)))) return candidate
  }
}

async function moveFile(from, to) {
  try {
    await rename(from, to)
  } catch (err) {
    if (err.code !== 'EXDEV') throw err
    await copyFile(from, to, 1 /* COPYFILE_EXCL: never replace */)
    await unlink(from)
  }
}

const tryRmdir = (dir) => rmdir(dir).then(() => true, () => false)

/**
 * Moves every file under `source` (a folder name in the project root) into
 * `.register/artifacts/imported-memory/`, keeping the folder structure, and adds
 * an artifacts index line for each so a check does not report it as unindexed.
 * Links and other entries are skipped and named. The source folder is removed
 * only when nothing is left in it.
 */
export async function importMemory(projectDir, today, source = '.memory') {
  const from = path.join(projectDir, source)
  const st = await info(from)
  if (!st) return { action: 'none' }
  if (!st.isDirectory()) return { action: 'not-a-folder' }

  const artifacts = path.join(projectDir, '.register', 'artifacts')
  const dest = path.join(artifacts, IMPORT_FOLDER)
  // Checked before anything moves: a destination that links out of the project stops the whole move.
  if ((await linksOutside(projectDir, artifacts)) || (await linksOutside(projectDir, dest))) return { action: 'destination-outside' }
  await mkdir(dest, { recursive: true })

  const result = { action: 'moved', moved: 0, renamed: 0, skipped: [], removed: false }
  const lines = []
  const walk = async (srcDir, destDir, shown) => {
    for (const name of (await readdir(srcDir)).sort()) {
      const src = path.join(srcDir, name)
      const here = shown ? `${shown}/${name}` : name
      const entry = await info(src)
      if (entry?.isDirectory()) {
        const target = path.join(destDir, name)
        if ((await info(target)) && !(await isRealDir(target))) { result.skipped.push(here); continue }
        await mkdir(target, { recursive: true })
        await walk(src, target, here)
        await tryRmdir(src)
      } else if (entry?.isFile()) {
        const chosen = await freeName(destDir, name)
        if (chosen !== name) result.renamed++
        await moveFile(src, path.join(destDir, chosen))
        result.moved++
        const rel = path.relative(path.join(projectDir, '.register'), path.join(destDir, chosen)).split(path.sep).join('/')
        // A tool that lists artifacts leaves out names starting with a dot, so those get no line.
        if (!rel.split('/').some((part) => part.startsWith('.'))) {
          const type = path.extname(chosen).slice(1).toLowerCase() || 'file'
          lines.push(`- ${IMPORT_FOLDER} | ${chosen.replaceAll('|', '-')} | ${type} | ${today} | ${rel}`)
        }
      } else {
        result.skipped.push(here)
      }
    }
  }
  await walk(from, dest, '')

  if (lines.length) {
    const index = path.join(artifacts, 'index')
    const existing = await readFile(index, 'utf8').catch(() => '')
    const gap = existing === '' || existing.endsWith('\n') ? '' : '\n'
    await writeFile(index, existing + gap + lines.join('\n') + '\n')
  }
  result.removed = result.skipped.length === 0 && (await tryRmdir(from))
  return result
}
