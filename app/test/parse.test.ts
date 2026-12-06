import { describe, expect, it } from 'vitest'
import {
  firstSentence, formatIndexLine, list, oneLine, parseDoc, parseIndex, sectionOf, statusWord, str,
} from '../src/core/parse'

describe('parseDoc', () => {
  it('splits front matter from body', () => {
    const d = parseDoc('---\nid: T-1\ntags: [e2e, auth]\nupdated: 2026-10-01\n---\n## Goal\nDone.\n')
    expect(d.error).toBeUndefined()
    expect(d.data.id).toBe('T-1')
    expect(d.data.tags).toEqual(['e2e', 'auth'])
    expect(d.data.updated).toBe('2026-10-01')
    expect(d.body).toBe('## Goal\nDone.\n')
  })

  it('reports a file with no front matter', () => {
    const d = parseDoc('just text')
    expect(d.error).toBe('no front matter')
    expect(d.body).toBe('just text')
  })

  it('reports unparseable front matter without throwing', () => {
    const d = parseDoc('---\ntags: [a, b\n---\nbody')
    expect(d.error).toMatch(/cannot be parsed/)
    expect(d.body).toBe('body')
  })

  it('reports front matter that is not a set of fields', () => {
    expect(parseDoc('---\n- a\n- b\n---\nbody').error).toBe('front matter is not a list of fields')
  })

  it('reads a file that starts with a byte order mark, as some editors write it', () => {
    const r = parseDoc('\uFEFF---\nid: T-1\n---\nbody\n')
    expect(r.error).toBeUndefined()
    expect(r.data).toEqual({ id: 'T-1' })
  })

  it('reads CRLF files', () => {
    const d = parseDoc('---\r\nid: T-1\r\n---\r\nbody\r\n')
    expect(d.data.id).toBe('T-1')
  })
})

describe('str and list', () => {
  it('turns non-string YAML values into strings', () => {
    const d = parseDoc('---\ncommit: 1234567\nid: 42\ntags: auth\nclaimed_by:\n---\n')
    expect(str(d.data.commit)).toBe('1234567')
    expect(str(d.data.id)).toBe('42')
    expect(str(d.data.claimed_by)).toBe('')
    expect(list(d.data.tags)).toEqual(['auth'])
    expect(list(undefined)).toEqual([])
  })

  it('keeps a commit hash that YAML reads as a number exactly as written', () => {
    const d = parseDoc('---\na: 0123456\nb: 1234e56\nc: 0x1f2e3d\ntags: [007, x]\n---\n')
    expect(str(d.data.a)).toBe('0123456')
    expect(str(d.data.b)).toBe('1234e56')
    expect(str(d.data.c)).toBe('0x1f2e3d')
    expect(list(d.data.tags)).toEqual(['007', 'x'])
  })

  it('keeps a claimed_by of agent/initials as it is', () => {
    expect(str(parseDoc('---\nclaimed_by: codex/sz\n---\n').data.claimed_by)).toBe('codex/sz')
  })
})

describe('index lines', () => {
  const raw = '# id | title | status | last updated | path\n- T-1 | Fix login | in progress (codex) | 2026-10-01 | tasks/T-1-fix-login.md\nnot a line\n'

  it('parses entry lines and skips the rest', () => {
    expect(parseIndex(raw)).toEqual([
      { id: 'T-1', title: 'Fix login', status: 'in progress (codex)', updated: '2026-10-01', path: 'tasks/T-1-fix-login.md' },
    ])
  })

  it('formats a line the way it parses', () => {
    const [line] = parseIndex(raw)
    expect(formatIndexLine(line)).toBe('- T-1 | Fix login | in progress (codex) | 2026-10-01 | tasks/T-1-fix-login.md')
  })

  it('parses a mistakes line with a rule and tags', () => {
    const [line] = parseIndex('- M-1 | Refresh the token before every login | active [auth, e2e] | 2026-09-28 | mistakes/M-1-x.md\r\n')
    expect(line.title).toBe('Refresh the token before every login')
    expect(line.status).toBe('active [auth, e2e]')
    expect(statusWord(line.status)).toBe('active')
  })
})

describe('statusWord', () => {
  it('keeps only the part before a claim or a tag list', () => {
    expect(statusWord('in progress (codex/sz)')).toBe('in progress')
    expect(statusWord('active [auth, e2e]')).toBe('active')
    expect(statusWord('active []')).toBe('active')
    expect(statusWord('done')).toBe('done')
    expect(statusWord(' blocked ')).toBe('blocked')
  })
})

describe('oneLine', () => {
  it('removes pipes and line breaks', () => {
    expect(oneLine(' a | b\r\nc ')).toBe('a b c')
  })
})

describe('sectionOf and firstSentence', () => {
  const body = '## What happened\nIt broke.\n\n## Rule for next time\n<!-- note -->\nRefresh the token, e.g. before\neach login | step. Then check it.\n\nMore.\n## Other\nx\n'

  it('returns the text under a heading, up to the next heading', () => {
    expect(sectionOf(body, 'What happened')).toBe('It broke.')
    expect(sectionOf(body, 'rule for next time')).toContain('Then check it.')
    expect(sectionOf(body, 'rule for next time')).not.toContain('x')
    expect(sectionOf(body, 'Missing')).toBe('')
    expect(sectionOf('## Rule for next time\r\nDo it.\r\n', 'Rule for next time')).toBe('Do it.')
  })

  it('takes the first sentence, flattened to one line with no pipe', () => {
    expect(firstSentence(sectionOf(body, 'Rule for next time'))).toBe('Refresh the token, e.g. before each login step.')
    expect(firstSentence('No full stop here\nat all')).toBe('No full stop here at all')
    expect(firstSentence('- Check AGENTS.md first! Really.\n- second')).toBe('Check AGENTS.md first!')
    expect(firstSentence('<!-- only a comment -->\n')).toBe('')
    expect(firstSentence('')).toBe('')
  })
})
