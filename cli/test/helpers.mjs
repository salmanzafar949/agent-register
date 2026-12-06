// A fresh project folder for one test, removed when the test ends.
import { mkdtemp, rm, readFile, writeFile, mkdir, access, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

export async function project(t) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'ar-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const at = (p) => path.join(dir, p)
  return {
    dir,
    at,
    read: (p) => readFile(at(p), 'utf8'),
    write: async (p, text) => { await mkdir(path.dirname(at(p)), { recursive: true }); await writeFile(at(p), text) },
    exists: (p) => access(at(p)).then(() => true, () => false),
  }
}
