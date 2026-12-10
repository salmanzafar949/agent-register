// Copies the skills into the project, where each tool that loads skills looks for
// them. The block works without them, but a skill carries the file formats and the
// judgement the block has no room for. Never replaces a file that exists.
import { mkdir, lstat } from 'node:fs/promises'
import path from 'node:path'
import { listSource, readSourceBytes } from './source.mjs'
import { writeIfMissing } from './register.mjs'
import { linksOutside } from './inside.mjs'

/** `.claude/skills` is read by Claude Code; `.agents/skills` by Codex, Copilot CLI, Gemini CLI and others. */
export const SKILL_FOLDERS = ['.claude/skills', '.agents/skills']

/** True when `rel`, or a folder above it inside the project, is a link that leaves the project or is not a folder. */
async function blocked(projectDir, rel) {
  const parts = rel.split('/')
  for (let i = 1; i <= parts.length; i++) {
    const at = path.join(projectDir, ...parts.slice(0, i))
    if (await linksOutside(projectDir, at)) return true
    const info = await lstat(at).catch(() => undefined)
    if (info && !info.isDirectory() && !info.isSymbolicLink()) return true
  }
  return false
}

/**
 * `installed`: the folders that got at least one new file. `skipped`: folders left
 * alone because the way to them leaves the project or is blocked by a file.
 * `written` and `kept` count files.
 */
export async function ensureSkills(projectDir) {
  const files = await listSource('skills')
  const skillNames = [...new Set(files.map((f) => f.split('/')[1]))]
  const result = { installed: [], skipped: [], written: 0, kept: 0, names: [...skillNames].sort() }
  for (const folder of SKILL_FOLDERS) {
    let stop = await blocked(projectDir, folder)
    for (const name of skillNames) stop ||= await blocked(projectDir, `${folder}/${name}`)
    if (stop) { result.skipped.push(folder); continue }
    let wrote = 0
    for (const file of files) {
      const target = path.join(projectDir, folder, file.slice('skills/'.length))
      await mkdir(path.dirname(target), { recursive: true })
      if (await writeIfMissing(target, await readSourceBytes(file))) wrote++
      else result.kept++
    }
    result.written += wrote
    if (wrote) result.installed.push(folder)
  }
  return result
}
