// Reads the block and the templates from the package itself, so the installer
// uses the same files the specification points to and nothing is copied.
import { readFile } from 'node:fs/promises'

const ROOT = new URL('../../', import.meta.url)

/** `name` is a path from the package root, for example `AGENTS-BLOCK.md` or `templates/index`. */
export async function readSource(name) {
  return readFile(new URL(name, ROOT), 'utf8')
}

/** Every file under a folder of the package, as paths from the package root, sorted. */
export async function listSource(folder) {
  const { readdir } = await import('node:fs/promises')
  const out = []
  const walk = async (rel) => {
    for (const entry of await readdir(new URL(`${rel}/`, ROOT), { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      if (entry.isDirectory()) await walk(`${rel}/${entry.name}`)
      else if (entry.isFile()) out.push(`${rel}/${entry.name}`)
    }
  }
  await walk(folder.replace(/\/$/, ''))
  return out.sort()
}

/** A file of the package as bytes, for copying exactly. */
export async function readSourceBytes(name) {
  return readFile(new URL(name, ROOT))
}
