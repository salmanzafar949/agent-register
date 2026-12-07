import { test } from 'node:test'
import assert from 'node:assert/strict'
import { symlink, mkdir, readdir } from 'node:fs/promises'
import { ensureDocs } from '../lib/docs.mjs'
import { ensureRegister } from '../lib/register.mjs'
import { readSource } from '../lib/source.mjs'
import { project } from './helpers.mjs'

test('creates the product page, the glossary, the features folder and the page template', async (t) => {
  const p = await project(t)
  await ensureRegister(p.dir)
  const r = await ensureDocs(p.dir)
  assert.equal(await p.read('docs/product/index.md'), await readSource('templates/product-index.md'))
  assert.equal(await p.read('docs/product/glossary.md'), await readSource('templates/glossary.md'))
  assert.equal(await p.read('.register/templates/feature.md'), await readSource('templates/feature.md'))
  assert.deepEqual(await readdir(p.at('docs/product/features')), [])
  assert.deepEqual(r.created.sort(), ['.register/templates/feature.md', 'docs/product/glossary.md', 'docs/product/index.md'])
  assert.deepEqual(r.skipped, [])
})

test('the memory template gains a Docs section the agent must fill in', async (t) => {
  const p = await project(t)
  await ensureRegister(p.dir)
  const r = await ensureDocs(p.dir)
  const text = await p.read('.register/templates/memory.md')
  assert.match(text, /## Learned[\s\S]*\n## Docs\n<!-- [^\n]*none[^\n]* -->\n\n## Files touched/)
  assert.equal(r.memoryTemplate, 'updated')
})

test('a memory template a person changed is left alone, and the result says so', async (t) => {
  const p = await project(t)
  await ensureRegister(p.dir)
  await p.write('.register/templates/memory.md', 'ours\n')
  const r = await ensureDocs(p.dir)
  assert.equal(await p.read('.register/templates/memory.md'), 'ours\n')
  assert.equal(r.memoryTemplate, 'kept')
})

test('a second run changes nothing, and pages a person wrote are kept', async (t) => {
  const p = await project(t)
  await ensureRegister(p.dir)
  await ensureDocs(p.dir)
  await p.write('docs/product/index.md', '# Ours\n')
  await p.write('docs/product/features/late-fees.md', 'page\n')
  const memory = await p.read('.register/templates/memory.md')
  const r = await ensureDocs(p.dir)
  assert.deepEqual(r.created, [])
  assert.equal(r.memoryTemplate, 'kept')
  assert.equal(await p.read('docs/product/index.md'), '# Ours\n')
  assert.equal(await p.read('docs/product/features/late-fees.md'), 'page\n')
  assert.equal(await p.read('.register/templates/memory.md'), memory)
})

test('docs, docs/product or docs/product/features that links out of the project is skipped, and nothing is written there', async (t) => {
  for (const link of ['docs', 'docs/product', 'docs/product/features']) {
    const p = await project(t)
    const out = await project(t)
    await ensureRegister(p.dir)
    await mkdir(p.at(link.split('/').slice(0, -1).join('/') || '.'), { recursive: true })
    await symlink(out.dir, p.at(link))
    const r = await ensureDocs(p.dir)
    assert.deepEqual(r.skipped, ['docs/product'], link)
    assert.deepEqual(await readdir(out.dir), [], link)
  }
})

test('a file where docs/ should be is skipped, not an error', async (t) => {
  const p = await project(t)
  await ensureRegister(p.dir)
  await p.write('docs', 'a file')
  assert.deepEqual((await ensureDocs(p.dir)).skipped, ['docs/product'])
})
