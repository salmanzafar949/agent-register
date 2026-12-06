import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { writeAtomic } from './core/disk-files'
import { INITIALS, initialsFrom, slugify } from './core/ids'
import { registerRoot, resolveInside } from './core/paths'
import { FOLDERS } from './core/register'
import { CONTENTS_HEADER, INDEX_HEADER } from './core/write'

export interface Project { id: string; name: string; path: string }
export interface Config { initials: string; name: string; projects: Project[] }

/** `~/.agent-register/projects.json`, or `projects.json` under AGENT_REGISTER_HOME when that is set. */
export function configFile(): string {
  const home = process.env.AGENT_REGISTER_HOME || path.join(os.homedir(), '.agent-register')
  return path.join(home, 'projects.json')
}

const isProject = (p: unknown): p is Project => {
  if (p === null || typeof p !== 'object') return false
  const { id, name, path: dir } = p as Record<string, unknown>
  return typeof id === 'string' && id !== '' && typeof name === 'string' && name !== '' && typeof dir === 'string' && dir !== ''
}

export function loadConfig(): Config {
  const file = configFile()
  if (!fs.existsSync(file)) return { initials: '', name: '', projects: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    throw new Error(`${file} is not valid JSON. Fix or delete it, then reload.`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${file} is not a project list. Fix or delete it, then reload.`)
  }
  const data = parsed as Record<string, unknown>
  return {
    initials: typeof data.initials === 'string' ? data.initials : '',
    name: typeof data.name === 'string' ? data.name : '',
    projects: Array.isArray(data.projects)
      ? data.projects.filter(isProject).map((p) => ({ id: p.id, name: p.name, path: p.path }))
      : [],
  }
}

export function saveConfig(c: Config): void {
  writeAtomic(configFile(), `${JSON.stringify(c, null, 2)}\n`)
}

/** Expands a leading `~` and returns an absolute path. */
export function expandPath(p: string): string {
  const t = p.trim()
  return path.resolve(t === '~' || t.startsWith('~/') ? path.join(os.homedir(), t.slice(1)) : t)
}

const isDirectory = (p: string): boolean => {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

export function hasRegister(projectPath: string): boolean {
  return isDirectory(registerRoot(projectPath))
}

/** Create the folders, their index files and the contents page. A file that is already there is left alone. */
export function initRegister(projectPath: string): void {
  const root = registerRoot(projectPath)
  fs.mkdirSync(root, { recursive: true })
  for (const folder of FOLDERS) {
    const index = resolveInside(root, `${folder}/index`)
    fs.mkdirSync(path.dirname(index), { recursive: true })
    if (!fs.existsSync(index)) fs.writeFileSync(index, INDEX_HEADER)
  }
  const contents = resolveInside(root, 'index')
  if (!fs.existsSync(contents)) fs.writeFileSync(contents, CONTENTS_HEADER)
}

/** Check a name and folder for a new project against the list, without saving. Throws an Error with a message for the user. */
export function checkProject(config: Config, name: string, projectPath: string): Project {
  const clean = name.trim()
  if (!clean) throw new Error('Name is required')
  if (!projectPath.trim()) throw new Error('Folder path is required')
  const abs = expandPath(projectPath)
  if (!isDirectory(abs)) throw new Error(`${abs} is not a folder`)
  const id = slugify(clean)
  if (config.projects.some((p) => p.id === id)) throw new Error(`A project named ${clean} already exists`)
  return { id, name: clean, path: abs }
}

export function addProject(name: string, projectPath: string): Project {
  const config = loadConfig()
  const project = checkProject(config, name, projectPath)
  saveConfig({ ...config, projects: [...config.projects, project] })
  return project
}

/** Takes the project off the list. Its files are not touched. */
export function removeProject(id: string): void {
  const config = loadConfig()
  saveConfig({ ...config, projects: config.projects.filter((p) => p.id !== id) })
}

/**
 * Saves who the user is. Only the name is asked for. The initials that IDs and claims
 * need are worked out from it the first time and then kept, so a later change of name
 * does not change the IDs a person creates. `initials`, when given, is used as it is.
 */
export function setIdentity(initials: string, name: string): void {
  const config = loadConfig()
  const given = initials.trim().toLowerCase()
  if (given) {
    if (!INITIALS.test(given)) throw new Error('Initials must be 1 to 8 letters or digits')
    saveConfig({ ...config, initials: given, name: name.trim() })
    return
  }
  if (!name.trim()) throw new Error('Enter your name')
  const kept = INITIALS.test(config.initials) ? config.initials : ''
  saveConfig({ ...config, initials: kept || initialsFrom(name) || 'me', name: name.trim() })
}
