// Tells a file that really lives in the project from a link that leads out of it.
import { lstat, realpath, readlink } from 'node:fs/promises'
import path from 'node:path'

/** Where `file` really is: its real path, or for a link to something not there yet, where the link points. */
export async function realTarget(file) {
  try {
    return await realpath(file)
  } catch {
    const info = await lstat(file).catch(() => undefined)
    if (!info?.isSymbolicLink()) return path.resolve(file)
    return path.resolve(path.dirname(file), await readlink(file))
  }
}

/** True when `file` is a link whose target is outside `projectDir`. A plain file, or no file, is never outside. */
export async function linksOutside(projectDir, file) {
  const info = await lstat(file).catch(() => undefined)
  if (!info?.isSymbolicLink()) return false
  const root = await realpath(projectDir)
  const target = await realTarget(file)
  return target !== root && !target.startsWith(root + path.sep)
}
