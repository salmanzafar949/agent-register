// Reads the block and the templates from the package itself, so the installer
// uses the same files the specification points to and nothing is copied.
import { readFile } from 'node:fs/promises'

const ROOT = new URL('../../', import.meta.url)

/** `name` is a path from the package root, for example `AGENTS-BLOCK.md` or `templates/index`. */
export async function readSource(name) {
  return readFile(new URL(name, ROOT), 'utf8')
}
