// Copy a register between a folder and a database, file for file. A developer tool for trying SqlFiles by hand
// (npm run sql:import, sql:export); the server will not need it. Bytes are copied as they are, and each file keeps
// its modified time, because a claim's age is worked out from it.
import fs from 'node:fs'
import path from 'node:path'
import { DiskFiles } from '../core/disk-files'
import type { RegisterFiles } from '../core/files'
import type { Db } from './db'
import { createProject, getProject } from './projects'
import { SqlFiles } from './sql-files'

/** Every file under a folder of a register, as paths relative to its root, sorted. */
export async function allFiles(files: RegisterFiles, dir = ''): Promise<string[]> {
  const out: string[] = []
  for (const e of await files.list(dir)) {
    const rel = dir ? `${dir}/${e.name}` : e.name
    if (e.isDir) out.push(...(await allFiles(files, rel)))
    else out.push(rel)
  }
  return out.sort()
}

/**
 * Copy the `.register/` folder at `folder` into project `project` of the database, as one unit of work (all
 * or nothing). The project is made if it is missing, and must have no files yet. Returns the number of files.
 */
export async function importFolder(db: Db, project: string, folder: string, by = 'sql:import'): Promise<number> {
  const root = path.resolve(folder)
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${folder} is not a folder`)
  const source = new DiskFiles(root)
  let at = Date.now()
  const target = new SqlFiles(db, project, { now: () => at })
  await createProject(db, project)
  return target.exclusive(async () => {
    if ((await target.list('')).length > 0) throw new Error(`project ${project} already has files; import into a new project ID`)
    // What a sync client keeps in a mirror for itself (dot files and folders, the notes file) is not part of the register.
    const paths = (await allFiles(source)).filter((p) => !p.split('/').some((s) => s.startsWith('.')) && p !== 'SYNC-NOTES.md')
    for (const rel of paths) {
      at = Math.floor((await source.stat(rel))!.mtimeMs)
      await target.write(rel, await source.readBytes(rel), { by })
    }
    return paths.length
  })
}

/** Write a project's files out to `folder` (made if missing, and empty), with their modified times. Returns the number of files. */
export async function exportToFolder(db: Db, project: string, folder: string): Promise<number> {
  if (!(await getProject(db, project))) throw new Error(`project ${project} is not in the database`)
  const root = path.resolve(folder)
  if (fs.existsSync(root) && fs.readdirSync(root).length > 0) throw new Error(`${folder} is not empty`)
  fs.mkdirSync(root, { recursive: true })
  const source = new SqlFiles(db, project)
  const target = new DiskFiles(root)
  const paths = await allFiles(source)
  for (const rel of paths) {
    await target.write(rel, await source.readBytes(rel))
    const when = new Date((await source.stat(rel))!.mtimeMs)
    fs.utimesSync(path.join(root, rel), when, when)
  }
  return paths.length
}
