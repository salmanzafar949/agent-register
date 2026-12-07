import { test } from 'node:test'
import assert from 'node:assert/strict'
import { share } from '../../src/money.js'

test('a share is rounded half to even', () => {
  assert.equal(share(1000, 2000), 200)
  assert.equal(share(250, 2000), 50)
  assert.equal(share(125, 2000), 25)
  assert.equal(share(25, 1000), 2)   // 2.5 goes to 2
  assert.equal(share(35, 1000), 4)   // 3.5 goes to 4
  assert.equal(share(0, 2000), 0)
})
