import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  addProject, configFile, expandPath, hasRegister, initRegister, loadConfig, removeProject, setIdentity,
} from '../src/projects'
import { makeProject, tempDir } from './helpers'
import { CONTENTS_HEADER } from '../src/core/write'

beforeEach(() => {
  process.env.AGENT_REGISTER_HOME = tempDir()
})

describe('config', () => {
  it('starts empty and lives under AGENT_REGISTER_HOME', () => {
    expect(loadConfig()).toEqual({ initials: '', name: '', projects: [] })
    expect(configFile()).toBe(path.join(process.env.AGENT_REGISTER_HOME!, 'projects.json'))
  })

  it('names the file when it is corrupted', () => {
    fs.writeFileSync(configFile(), '{ not json')
    expect(() => loadConfig()).toThrow(configFile())
  })

  it('names the file when it holds JSON that is not a project list, and skips entries that are not projects', () => {
    fs.writeFileSync(configFile(), 'null')
    expect(() => loadConfig()).toThrow(configFile())
    fs.writeFileSync(configFile(), JSON.stringify({ projects: [null, { id: 'a' }, { id: 'ok', name: 'Ok', path: '/x' }] }))
    expect(loadConfig().projects).toEqual([{ id: 'ok', name: 'Ok', path: '/x' }])
  })

  it('stores identity and rejects bad initials', () => {
    setIdentity('SZ', ' Salman ')
    expect(loadConfig()).toMatchObject({ initials: 'sz', name: 'Salman' })
    expect(() => setIdentity('s z', 'x')).toThrow(/Initials/)
  })
})

describe('projects', () => {
  it('adds, lists and removes a project without touching its files', () => {
    const { project, root } = makeProject()
    const added = addProject('Checkout API', project)
    expect(added).toEqual({ id: 'checkout-api', name: 'Checkout API', path: project })
    expect(loadConfig().projects).toEqual([added])
    removeProject('checkout-api')
    expect(loadConfig().projects).toEqual([])
    expect(fs.existsSync(root)).toBe(true)
  })

  it('rejects a missing name, a missing folder and a duplicate', () => {
    const { project } = makeProject()
    expect(() => addProject('  ', project)).toThrow('Name is required')
    expect(() => addProject('x', path.join(project, 'nope'))).toThrow('is not a folder')
    addProject('x', project)
    expect(() => addProject('X', project)).toThrow('already exists')
  })

  it('creates a register with six indexed folders and no history folder', () => {
    const dir = tempDir()
    expect(hasRegister(dir)).toBe(false)
    initRegister(dir)
    expect(hasRegister(dir)).toBe(true)
    expect(fs.readdirSync(path.join(dir, '.register')).filter((n) => n !== 'index').sort()).toEqual(['artifacts', 'learnings', 'memory', 'mistakes', 'sprints', 'tasks'])
    for (const f of ['tasks', 'artifacts', 'memory', 'mistakes', 'sprints', 'learnings']) {
      expect(fs.readFileSync(path.join(dir, '.register', f, 'index'), 'utf8')).toContain('# - id | title | status | last updated | path')
    }
  })

  it('writes the contents page, and leaves one that is there alone', () => {
    const dir = tempDir()
    initRegister(dir)
    expect(fs.readFileSync(path.join(dir, '.register', 'index'), 'utf8')).toBe(CONTENTS_HEADER)
    fs.writeFileSync(path.join(dir, '.register', 'index'), '# Mine\n')
    initRegister(dir)
    expect(fs.readFileSync(path.join(dir, '.register', 'index'), 'utf8')).toBe('# Mine\n')
  })

  it('does not overwrite an existing index', () => {
    const { project, root } = makeProject({ 'tasks/index': 'keep me\n' })
    initRegister(project)
    expect(fs.readFileSync(path.join(root, 'tasks', 'index'), 'utf8')).toBe('keep me\n')
  })

  it('expands a leading tilde', () => {
    expect(expandPath('~/work')).toBe(path.join(os.homedir(), 'work'))
    expect(path.isAbsolute(expandPath('relative'))).toBe(true)
  })
})
