import fs from 'node:fs'
import path from 'node:path'
import { PathEscapeError } from './files'

export { PathEscapeError }

export function registerRoot(projectPath: string): string {
  return path.join(path.resolve(projectPath), '.register')
}

const inside = (root: string, abs: string): boolean => abs === root || abs.startsWith(root + path.sep)

const present = (p: string): boolean => {
  try {
    fs.lstatSync(p)
    return true
  } catch {
    return false
  }
}

// The absolute path of `rel` under `root`. Throws PathEscapeError when the path, or
// any link on the way to it, leaves the root. The path itself need not exist yet.
export function resolveInside(root: string, rel: string): string {
  if (rel.includes('\0')) throw new PathEscapeError('path contains a null byte')
  const base = path.resolve(root)
  const abs = path.resolve(base, rel)
  if (!inside(base, abs)) throw new PathEscapeError(`${rel} is outside the register`)
  if (!present(base)) return abs
  // Check where the nearest existing part of the path really is, so a new file under
  // a linked folder is caught as well as a linked file.
  let nearest = abs
  while (!present(nearest)) nearest = path.dirname(nearest)
  let real: string
  try {
    real = fs.realpathSync(nearest)
  } catch {
    throw new PathEscapeError(`${rel} is a broken link`)
  }
  if (!inside(fs.realpathSync(base), real)) throw new PathEscapeError(`${rel} links outside the register`)
  return abs
}
