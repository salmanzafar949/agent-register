import fs from 'node:fs'
import path from 'node:path'
import { diskFiles, writeAtomic } from './core/disk-files'
import { registerRoot, resolveInside } from './core/paths'
import { upsertIndexLine } from './core/write'
import { hasRegister, initRegister } from './projects'

// The only code in the app that touches anything outside a project's `.register/`: it
// appends one line to the project's `.gitignore` and moves `.memory/` into the register.
// Both run only when the person has confirmed them. See README, "Safety".

/** What is found in a `.memory/` folder: regular files, their total size, and entries that would be skipped. */
export interface MemoryFound { files: number; bytes: number; skipped: number }

export interface Inspection {
  /** The folder has no `.register/` yet. */
  needsRegister: boolean
  /** A real `.memory/` folder is in the project root. Null when there is none, or it is a link. */
  memory: MemoryFound | null
  /** The project is a Git work tree or has a `.gitignore`, and that does not already ignore `.register/`. */
  gitignore: boolean
}

/** Where moved files go, under the register's artifacts folder. Also the ID on their index lines. */
export const IMPORT_FOLDER = 'imported-memory'

const lstat = (p: string): fs.Stats | undefined => {
  try {
    return fs.lstatSync(p)
  } catch {
    return undefined
  }
}

const isRealDir = (p: string): boolean => lstat(p)?.isDirectory() === true

// `.register`, `.register/`, `/.register` and `/.register/`, with spaces around. Negations, globs
// and comments are not interpreted: a line is either one of these or it is not.
const IGNORES_REGISTER = /^\/?\.register\/?$/
const ignoresRegister = (text: string): boolean => text.split(/\r?\n/).some((l) => IGNORES_REGISTER.test(l.trim()))

/** Entries under a folder, links and other non-regular files not followed: the files, and what is skipped. */
function scan(dir: string, rel = ''): { files: { rel: string; size: number }[]; skipped: string[] } {
  const out = { files: [] as { rel: string; size: number }[], skipped: [] as string[] }
  let names: string[]
  try {
    names = fs.readdirSync(dir).sort()
  } catch {
    out.skipped.push(rel || '.')
    return out
  }
  for (const name of names) {
    const childRel = rel ? `${rel}/${name}` : name
    const st = lstat(path.join(dir, name))
    if (st?.isDirectory()) {
      const sub = scan(path.join(dir, name), childRel)
      out.files.push(...sub.files)
      out.skipped.push(...sub.skipped)
    } else if (st?.isFile()) out.files.push({ rel: childRel, size: st.size })
    else out.skipped.push(childRel)
  }
  return out
}

/** Work out what a folder needs when it is added as a project. Reads only; changes nothing. */
export function inspectProject(projectPath: string): Inspection {
  const dir = path.resolve(projectPath)
  let memory: MemoryFound | null = null
  if (isRealDir(path.join(dir, '.memory'))) {
    const found = scan(path.join(dir, '.memory'))
    memory = { files: found.files.length, bytes: found.files.reduce((n, f) => n + f.size, 0), skipped: found.skipped.length }
  }
  const ignoreFile = lstat(path.join(dir, '.gitignore'))
  let gitignore = false
  if (!ignoreFile || ignoreFile.isFile()) {
    const wanted = lstat(path.join(dir, '.git')) !== undefined || ignoreFile !== undefined
    gitignore = wanted && !(ignoreFile && ignoresRegister(fs.readFileSync(path.join(dir, '.gitignore'), 'latin1')))
  }
  return { needsRegister: !hasRegister(dir), memory, gitignore }
}

/**
 * Add the line `.register/` to the project's `.gitignore`, creating the file when there is none.
 * What is already in the file is kept byte for byte; a newline is added before the line only when
 * the file does not end with one, in the file's own style (CRLF or LF). Does nothing when an
 * equivalent line is there. Returns what it did.
 */
export function ignoreRegister(projectPath: string): 'created' | 'added' | 'present' {
  const file = path.join(path.resolve(projectPath), '.gitignore')
  const st = lstat(file)
  if (st?.isSymbolicLink()) throw new Error('.gitignore is a link, so it was not changed. Add .register/ to the file it points to yourself.')
  if (st && !st.isFile()) throw new Error('.gitignore is not a file, so it was not changed')
  if (!st) {
    writeAtomic(file, '.register/\n')
    return 'created'
  }
  // Read as bytes and written back as bytes, so nothing in the file is re-encoded.
  const buf = fs.readFileSync(file)
  const text = buf.toString('latin1')
  if (ignoresRegister(text)) return 'present'
  const eol = /\r?\n/.exec(text)?.[0] ?? '\n'
  const lead = text === '' || text.endsWith('\n') ? '' : eol
  writeAtomic(file, Buffer.concat([buf, Buffer.from(`${lead}.register/${eol}`, 'latin1')]))
  return 'added'
}

/** Rename, or copy then delete when the rename is across devices. Never leaves the file in both places after it returns. */
export function moveFile(from: string, to: string, rename: (a: string, b: string) => void = fs.renameSync): void {
  try {
    rename(from, to)
    return
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
  }
  fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL)
  try {
    const st = fs.statSync(from)
    fs.utimesSync(to, st.atime, st.mtime)
    fs.unlinkSync(from)
  } catch (e) {
    fs.rmSync(to, { force: true })
    throw e
  }
}

export interface ImportResult {
  /** Files moved. */
  moved: number
  /** Files and folders that kept both copies because the name was taken, and so have a (2) or (3) in the name. */
  renamed: number
  /** Paths under `.memory/` that were not moved: links and anything else that is not a file or folder. */
  skipped: string[]
  /** `.memory/` was empty after the move and has been removed. */
  removed: boolean
}

// `name` with " (2)", " (3)" ... before the extension until nothing is there. The name itself when it is free.
function freeName(dir: string, name: string, usable: (st: fs.Stats) => boolean = () => false): string {
  const ext = path.extname(name)
  const base = name.slice(0, name.length - ext.length)
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${base} (${n})${ext}`
    const st = lstat(path.join(dir, candidate))
    if (!st || usable(st)) return candidate
  }
}

const tryRmdir = (dir: string): boolean => {
  try {
    fs.rmdirSync(dir)
    return true
  } catch {
    return false
  }
}

/**
 * Move every file under the project's `.memory/` into `.register/artifacts/imported-memory/`,
 * keeping the folder structure, and give each an artifacts index line so that health does not
 * report it. Never overwrites: a name that is taken gets (2), (3). Links and other entries are
 * skipped and reported. `.memory/` is removed only when nothing is left in it. Throws when
 * `.memory` is not a real folder, and when a destination would leave the register.
 */
export async function importMemory(projectPath: string, today: string): Promise<ImportResult> {
  const project = path.resolve(projectPath)
  const source = path.join(project, '.memory')
  if (!isRealDir(source)) throw new Error('.memory is not a folder in this project root, or it is a link, so it was not moved')
  if (!hasRegister(project)) initRegister(project)
  const root = registerRoot(project)
  const result: ImportResult = { moved: 0, renamed: 0, skipped: [], removed: false }
  const target = (rel: string) => resolveInside(root, `artifacts/${IMPORT_FOLDER}/${rel}`)

  const files = diskFiles(root)
  const walk = async (srcDir: string, destRel: string, shown: string): Promise<void> => {
    for (const name of fs.readdirSync(srcDir).sort()) {
      const from = path.join(srcDir, name)
      const st = lstat(from)
      const here = shown ? `${shown}/${name}` : name
      if (st?.isDirectory()) {
        const destDir = target(destRel)
        const chosen = freeName(destDir, name, (s) => s.isDirectory())
        if (chosen !== name) result.renamed++
        const childRel = destRel ? `${destRel}/${chosen}` : chosen
        fs.mkdirSync(target(childRel), { recursive: true })
        await walk(from, childRel, here)
        tryRmdir(from)
      } else if (st?.isFile()) {
        const chosen = freeName(target(destRel), name)
        if (chosen !== name) result.renamed++
        const fileRel = destRel ? `${destRel}/${chosen}` : chosen
        moveFile(from, target(fileRel))
        result.moved++
        // The artifacts list leaves out names that start with a dot, so an index line for one would point at nothing it shows.
        if (!fileRel.split('/').some((part) => part.startsWith('.'))) {
          const ext = path.extname(chosen).slice(1).toLowerCase()
          await upsertIndexLine(files, 'artifacts', {
            id: IMPORT_FOLDER, title: chosen, status: ext || 'file', updated: today, path: `artifacts/${IMPORT_FOLDER}/${fileRel}`,
          })
        }
      } else result.skipped.push(here)
    }
  }

  try {
    // Checked before anything moves: a destination folder that links out of the register stops the whole move.
    fs.mkdirSync(target(''), { recursive: true })
    await walk(source, '', '')
  } catch (e) {
    const done = result.moved > 0 ? ` ${result.moved} file${result.moved === 1 ? ' was' : 's were'} already moved to .register/artifacts/${IMPORT_FOLDER}/.` : ''
    throw new Error(`${(e as Error).message}.${done}`.replace(/\.\.+/g, '.'))
  }
  result.removed = result.skipped.length === 0 && tryRmdir(source)
  return result
}

/** What the person ticked on the confirmation page. */
export interface Choices { gitignore: boolean; move: boolean }

export interface Applied {
  registerCreated: boolean
  gitignore: 'created' | 'added' | 'present' | null
  moved: number
  skipped: number
}

/**
 * Do what was confirmed, in this order, stopping at the first step that fails: create the register,
 * add the .gitignore line, move .memory. A ticked box that no longer applies (the folder changed
 * since the page was shown) is ignored rather than acted on blindly.
 */
export async function applyChoices(projectPath: string, choices: Choices, today: string): Promise<Applied> {
  const found = inspectProject(projectPath)
  const out: Applied = { registerCreated: false, gitignore: null, moved: 0, skipped: 0 }
  if (found.needsRegister) {
    initRegister(projectPath)
    out.registerCreated = true
  }
  if (choices.gitignore && found.gitignore) out.gitignore = ignoreRegister(projectPath)
  if (choices.move && found.memory) {
    const r = await importMemory(projectPath, today)
    out.moved = r.moved
    out.skipped = r.skipped.length
  }
  return out
}
