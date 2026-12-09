// Works out what kind of folder this is: a code project or not, in Git or not.
// The register is the same in all of them; the block tells the agent which it
// is, so an agent in a folder of documents does not look for tests or commits.
import { readdir, lstat } from 'node:fs/promises'
import path from 'node:path'

/** Files that mean "this is a code project" when they are in the project root. */
const BUILD_FILES = new Set([
  'package.json', 'deno.json', 'tsconfig.json', 'pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile',
  'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'Gemfile', 'composer.json',
  'Makefile', 'CMakeLists.txt', 'Package.swift', 'mix.exs', 'pubspec.yaml',
])
const BUILD_ENDINGS = ['.csproj', '.sln', '.xcodeproj']
const SOURCE_ENDINGS = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.go', '.rs', '.java', '.kt', '.rb', '.php',
  '.c', '.h', '.cc', '.cpp', '.cs', '.swift', '.scala', '.ex', '.exs', '.dart', '.lua', '.sh', '.sql']
/** Folders whose contents say nothing about the project itself. */
const SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', 'venv', '__pycache__'])
/** Where source files are looked for, besides the root. */
const SOURCE_FOLDERS = ['src', 'lib', 'app', 'cmd', 'pkg']

const ends = (name, endings) => endings.some((e) => name.endsWith(e))

async function entries(dir) {
  return (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => !e.name.startsWith('.') && !SKIP.has(e.name))
}

/** True when `dir`, or a folder above it, has a `.git` (a folder, or the file a worktree has). */
async function inGit(dir) {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    if (await lstat(path.join(at, '.git')).catch(() => undefined)) return true
    if (at === path.dirname(at)) return false
  }
}

/**
 * `code` is true when the root has a build file or a source file, or a usual
 * source folder (src, lib, app, cmd, pkg) holds a source file. `signs` names what
 * was found, at most three, so the person can see why.
 */
export async function detectProject(projectDir) {
  const signs = []
  const root = await entries(projectDir)
  for (const e of root) {
    if (e.isFile() && (BUILD_FILES.has(e.name) || ends(e.name, BUILD_ENDINGS) || ends(e.name, SOURCE_ENDINGS))) signs.push(e.name)
  }
  for (const folder of SOURCE_FOLDERS) {
    if (!root.some((e) => e.name === folder && e.isDirectory())) continue
    for (const e of await entries(path.join(projectDir, folder))) {
      if (e.isFile() && ends(e.name, SOURCE_ENDINGS)) signs.push(`${folder}/${e.name}`)
    }
  }
  signs.sort()
  return { git: await inGit(projectDir), code: signs.length > 0, signs: signs.slice(0, 3) }
}

/** What follows "Project: " in the block. `said` is the person's own words for what the folder holds. */
export function projectLine({ code, git }, said) {
  const what = said ?? (code ? 'code' : 'not code (documents and other files)')
  return `${what}, ${git ? 'in Git' : 'not in Git'}`
}
