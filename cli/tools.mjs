// Which file each coding agent reads for project instructions, and the pointer
// `init` writes when a tool does not read AGENTS.md itself. To add a tool, add
// one entry. `docs` is the page the entry was checked against, and `checked`
// says whether that page is the vendor's own (`vendor`) or not (`secondary`).
// Last checked 2026-12-06.

export const TOOLS = [
  {
    id: 'claude',
    name: 'Claude Code',
    reads: 'CLAUDE.md; AGENTS.md itself only when there is no CLAUDE.md (v2.1.277 or later)',
    docs: 'https://code.claude.com/docs/en/memory',
    checked: 'vendor',
    // Written always: it is the documented way to share one file, and it works on every version.
    pointer: { file: 'CLAUDE.md', line: '@AGENTS.md' },
    when: 'always',
  },
  {
    id: 'codex',
    name: 'Codex',
    reads: 'AGENTS.md',
    docs: 'https://developers.openai.com/codex/guides/agents-md',
    checked: 'vendor',
    pointer: null,
  },
  {
    id: 'cursor',
    name: 'Cursor',
    reads: 'AGENTS.md',
    // The vendor page could not be opened when this was checked; this rests on
    // secondary sources and on use in real projects.
    docs: 'https://cursor.com/docs',
    checked: 'secondary',
    pointer: null,
  },
  {
    id: 'grok',
    name: 'Grok Build',
    reads: 'AGENTS.md, also CLAUDE.md',
    docs: 'https://docs.x.ai/build/features/project-rules',
    checked: 'vendor',
    pointer: null,
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    reads: 'AGENTS.md, also .github/copilot-instructions.md',
    docs: 'https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions',
    checked: 'vendor',
    pointer: null,
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    reads: 'AGENTS.md',
    docs: 'https://docs.windsurf.com/windsurf/cascade/agents-md',
    checked: 'vendor',
    pointer: null,
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    reads: 'AGENTS.md or GEMINI.md',
    docs: 'https://antigravity.google/docs/rules',
    checked: 'vendor',
    pointer: null,
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    reads: 'GEMINI.md; AGENTS.md only with the context.fileName setting',
    docs: 'https://geminicli.com/docs/cli/gemini-md/',
    checked: 'vendor',
    pointer: { file: 'GEMINI.md', line: '@./AGENTS.md' },
    when: 'detected',
    markers: ['GEMINI.md', '.gemini'],
  },
]
