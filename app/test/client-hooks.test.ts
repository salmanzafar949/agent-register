// The ready-to-paste hook examples say the right things.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const HOOKS = path.join(import.meta.dirname, '..', 'hooks')

describe('app/hooks', () => {
  it('has a Claude Code settings snippet that runs `register hook` at session start and before each prompt', () => {
    const settings = JSON.parse(fs.readFileSync(path.join(HOOKS, 'claude-code-settings.json'), 'utf8'))
    for (const event of ['SessionStart', 'UserPromptSubmit']) {
      const hooks = settings.hooks[event][0].hooks
      expect(hooks[0].type).toBe('command')
      expect(hooks[0].command).toMatch(/^register hook\b/)
    }
    expect(settings.mcpServers['agent-register'].args[0]).toBe('mcp')
  })

  it('has a note for tools that only run one command at the start', () => {
    const note = fs.readFileSync(path.join(HOOKS, 'other-tools.md'), 'utf8')
    expect(note).toContain('only runs one command at the start of a session')
    expect(note).toContain('register hook')
  })
})
