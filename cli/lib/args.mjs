// Turns command-line arguments into options, and checks the answers a person gives.

export class UsageError extends Error {}

const VALUE_FLAGS = new Set(['--initials', '--sync', '--tools', '--import-memory', '--board', '--project'])
const SWITCHES = { '--commit': 'commit', '--workflow': 'workflow', '--yes': 'yes', '--keep-memory': 'keepMemory', '--no-skills': 'noSkills', '--docs': 'docs' }
const MEMORY_NAMES = ['.memory', 'memory']

/** Initials as they go into IDs: a lowercase letter, then letters or digits, 2 to 8 characters. */
export function checkInitials(text) {
  const initials = String(text ?? '').trim().toLowerCase()
  if (!/^[a-z][a-z0-9]{1,7}$/.test(initials)) {
    throw new UsageError(`Initials must be 2 to 8 lowercase letters or digits, starting with a letter (for example sz). Got "${String(text ?? '').trim()}".`)
  }
  return initials
}

/** The sync text a person gave, checked: one line, not empty. */
export function checkSync(text) {
  const sync = String(text ?? '').trim()
  if (!sync) throw new UsageError('--sync needs a value: none, a command, or a sentence saying which tool to use.')
  if (/[\r\n]/.test(sync)) throw new UsageError('The sync text must be one line.')
  return sync
}

/** The board text a person gave, checked: one line, not empty. `none` means the team has no board. */
export function checkBoard(text) {
  const board = String(text ?? '').trim()
  if (!board) throw new UsageError('--board needs a value: the board and what its ids look like (for example "Jira, ids like SHOP-123"), or none.')
  if (/[\r\n]/.test(board)) throw new UsageError('The board text must be one line.')
  return board
}

/** What the folder holds, in the person's words: one line, not empty. */
export function checkProject(text) {
  const project = String(text ?? '').trim()
  if (!project) throw new UsageError('--project needs a value: what this folder holds, for example "code" or "research notes".')
  if (/[\r\n]/.test(project)) throw new UsageError('The project text must be one line.')
  return project
}

/** What follows "Sync: " in the block. */
export function syncLine({ sync, commit }) {
  if (commit) return 'none. The register is committed to Git.'
  if (!sync || sync === 'none') return 'none. The register is local to this machine and git-ignored.'
  return sync
}

export function parseArgs(argv) {
  if (argv.includes('--help') || argv.includes('-h')) return { command: 'help' }
  if (argv.includes('--version') || argv.includes('-v')) return { command: 'version' }
  if (argv.length === 0) return { command: 'help' }
  const [command, ...rest] = argv
  if (command !== 'init') throw new UsageError(`Unknown command: ${command}`)

  const opts = { command: 'init', commit: false, workflow: false, yes: false, keepMemory: false, noSkills: false, docs: false }
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]
    if (SWITCHES[flag]) { opts[SWITCHES[flag]] = true; continue }
    if (!VALUE_FLAGS.has(flag)) throw new UsageError(`Unknown option: ${flag}`)
    const value = rest[++i]
    if (value === undefined) throw new UsageError(`${flag} needs a value.`)
    if (flag === '--initials') opts.initials = checkInitials(value)
    if (flag === '--sync') opts.sync = checkSync(value)
    if (flag === '--board') opts.board = checkBoard(value)
    if (flag === '--project') opts.project = checkProject(value)
    if (flag === '--tools') opts.tools = value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
    if (flag === '--import-memory') {
      opts.importMemory = value.split(',').map((t) => t.trim().replace(/\/$/, '')).filter(Boolean)
      if (!opts.importMemory.length || opts.importMemory.some((n) => !MEMORY_NAMES.includes(n))) {
        throw new UsageError('--import-memory takes .memory, memory or both, separated by a comma.')
      }
    }
  }
  if (opts.keepMemory && opts.importMemory) throw new UsageError('--keep-memory and --import-memory cannot be used together.')
  if (opts.commit && opts.sync && opts.sync !== 'none') {
    throw new UsageError('--commit means the register is committed to Git, so it cannot be combined with a --sync command.')
  }
  return opts
}
