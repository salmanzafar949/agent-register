// Sets up the optional product documentation: docs/product/ in the repository,
// the feature page template, and a "Docs" section in the memory template so an
// agent that copies it says which pages it changed. Never replaces a file a
// person wrote.
import { mkdir, lstat, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { readSource } from './source.mjs'
import { writeIfMissing } from './register.mjs'
import { linksOutside } from './inside.mjs'

const DOCS_SECTION = '## Docs\n<!-- Product documentation pages this task changed (docs/product/...). Write "none" if there are none. -->\n\n'

/** True when `rel`, or a folder above it, is a link that leaves the project, or a file where a folder is needed. */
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
 * `created` and `kept` are paths from the project root. `skipped` holds
 * `docs/product` when the way there leaves the project. `memoryTemplate` is
 * `updated` when the stock template gained its Docs section, `kept` when it
 * already had one or a person had changed it, `missing` when there is none.
 */
export async function ensureDocs(projectDir) {
  const result = { created: [], kept: [], skipped: [], memoryTemplate: 'missing' }
  const add = async (rel, text) => {
    const file = path.join(projectDir, rel)
    await mkdir(path.dirname(file), { recursive: true })
    if (await writeIfMissing(file, text)) result.created.push(rel)
    else result.kept.push(rel)
  }

  if (await blocked(projectDir, 'docs/product/features')) {
    result.skipped.push('docs/product')
  } else {
    await mkdir(path.join(projectDir, 'docs/product/features'), { recursive: true })
    await add('docs/product/index.md', await readSource('templates/product-index.md'))
    await add('docs/product/glossary.md', await readSource('templates/glossary.md'))
  }

  if (!(await linksOutside(projectDir, path.join(projectDir, '.register/templates')))) {
    await add('.register/templates/feature.md', await readSource('templates/feature.md'))
    // The stock memory template is ours to extend. One a person changed is theirs.
    const file = path.join(projectDir, '.register/templates/memory.md')
    const stock = await readSource('templates/memory.md')
    const now = await readFile(file, 'utf8').catch(() => undefined)
    if (now === stock) {
      await writeFile(file, stock.replace('## Files touched', `${DOCS_SECTION}## Files touched`))
      result.memoryTemplate = 'updated'
    } else if (now !== undefined) {
      result.memoryTemplate = 'kept'
    }
  }
  return result
}
