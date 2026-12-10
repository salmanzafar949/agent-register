import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { nextVersion } from '../release-version.mjs'

test('the first release is the version in package.json', () => {
  assert.equal(nextVersion('0.0.1', ''), '0.0.1')
  assert.equal(nextVersion('0.0.1', undefined), '0.0.1')
})

test('after that it is one patch step above what npm has', () => {
  assert.equal(nextVersion('0.0.1', '0.0.1'), '0.0.2')
  assert.equal(nextVersion('0.0.1', '0.0.9'), '0.0.10')
  assert.equal(nextVersion('0.0.3', '0.0.7'), '0.0.8')   // package.json is behind npm
})

test('a version set by hand above npm is used as it is', () => {
  assert.equal(nextVersion('0.1.0', '0.0.9'), '0.1.0')
  assert.equal(nextVersion('1.0.0', '0.9.12'), '1.0.0')
})

test('a minor or major step can be asked for', () => {
  assert.equal(nextVersion('0.0.1', '0.4.7', 'minor'), '0.5.0')
  assert.equal(nextVersion('0.0.1', '0.4.7', 'major'), '1.0.0')
  assert.throws(() => nextVersion('0.0.1', '0.4.7', 'huge'), /patch, minor or major/)
})

test('a version that is not three numbers is refused', () => {
  assert.throws(() => nextVersion('1.0', ''), /form 1\.2\.3/)
  assert.throws(() => nextVersion('0.0.1', 'latest'), /form 1\.2\.3/)
})

test('as a command it prints the version', () => {
  const script = fileURLToPath(new URL('../release-version.mjs', import.meta.url))
  const r = spawnSync(process.execPath, [script, '0.0.1', '0.0.4', 'patch'], { encoding: 'utf8' })
  assert.equal(r.stdout, '0.0.5\n')
})

test("npm's placeholder while a release is being processed does not break it", () => {
  assert.equal(nextVersion('0.0.1', '0.0.0-stage'), '0.0.1')
})
