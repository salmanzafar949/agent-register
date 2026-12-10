// Used by the publish workflow, not by the installer and not shipped in the package.
//
//   node cli/release-version.mjs <version in package.json> <newest on npm, or empty> [patch|minor|major]
//     prints the version to publish
//   node cli/release-version.mjs --write <version>
//     writes it into package.json and .claude-plugin/plugin.json
import { readFileSync, writeFileSync } from 'node:fs'

const parse = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? '').trim())
  if (!m) throw new Error(`Not a version of the form 1.2.3: "${v}"`)
  return m.slice(1).map(Number)
}
const higher = (a, b) => {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

/**
 * The version to publish. Nothing on npm: the version in package.json. A
 * version in package.json above npm's: that version, so a person can choose a
 * minor or major release by setting it. Otherwise one step above npm's.
 */
export function nextVersion(inRepo, onNpm, bump = 'patch') {
  const repo = parse(inRepo)
  if (!String(onNpm ?? '').trim()) return repo.join('.')
  // npm shows a placeholder such as 0.0.0-stage while a first release is being processed.
  const npm = parse(String(onNpm).trim().replace(/-.*$/, ''))
  if (higher(repo, npm)) return repo.join('.')
  if (bump === 'major') return `${npm[0] + 1}.0.0`
  if (bump === 'minor') return `${npm[0]}.${npm[1] + 1}.0`
  if (bump === 'patch') return `${npm[0]}.${npm[1]}.${npm[2] + 1}`
  throw new Error(`Unknown step: "${bump}". Use patch, minor or major.`)
}

/** Sets "version" in a JSON file, changing nothing else in it. */
function setVersion(file, version) {
  const text = readFileSync(file, 'utf8')
  const out = text.replace(/("version":\s*")[^"]*(")/, `$1${version}$2`)
  if (out !== text) writeFileSync(file, out)
}

if (process.argv[1] && import.meta.url.endsWith('/cli/release-version.mjs') && process.argv[1].endsWith('release-version.mjs')) {
  const [a, b, c] = process.argv.slice(2)
  if (a === '--write') {
    parse(b)
    for (const file of ['package.json', '.claude-plugin/plugin.json']) setVersion(new URL(`../${file}`, import.meta.url), b)
  } else {
    console.log(nextVersion(a, b, c))
  }
}
