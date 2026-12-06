import { execFileSync } from 'node:child_process'

// Only a value that looks like a commit hash is ever passed to git.
const HASH = /^[0-9a-f]{7,40}$/i

/**
 * A lookup of how many commits a commit is behind HEAD in the project's repository.
 * Undefined when the folder is not in a Git repository. The lookup returns null for
 * a value that is not a hash or a commit the repository does not have.
 */
export function makeCommitsBehind(projectPath: string): ((commit: string) => number | null) | undefined {
  try {
    execFileSync('git', ['-C', projectPath, 'rev-parse', '--git-dir'], { stdio: 'ignore', timeout: 5000 })
  } catch {
    return undefined
  }
  return (commit) => {
    if (!HASH.test(commit)) return null
    try {
      const out = execFileSync('git', ['-C', projectPath, 'rev-list', '--count', `${commit}..HEAD`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5000,
      })
      const n = Number(out.trim())
      return Number.isInteger(n) ? n : null
    } catch {
      return null
    }
  }
}
