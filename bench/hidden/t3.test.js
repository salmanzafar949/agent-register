import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { invoice, service } from './svc.js'

test('T3 customers in NO are charged 25% tax', async () => {
  const s = service()
  const amounts = [[1000, 250], [333, 83], [2, 0], [6, 2]]   // 83.25 -> 83, 0.5 -> 0, 1.5 -> 2
  for (const [cents] of amounts) await s.post('/invoices', invoice({ region: 'NO', lines: [{ description: 'x', cents, qty: 1 }] }))
  for (const [i, [cents, tax]] of amounts.entries()) {
    const body = (await s.get(`/invoices/INV-000${i + 1}`)).body
    assert.deepEqual([body.subtotalCents, body.taxCents, body.totalCents], [cents, tax, cents + tax], `subtotal ${cents}`)
  }
})

test('T3 the other regions are as they were, and the rate is where rates live', async () => {
  const s = service()
  await s.post('/invoices', invoice())
  await s.post('/invoices', invoice({ region: 'DE', lines: [{ description: 'x', cents: 1000, qty: 1 }] }))
  assert.equal((await s.get('/invoices/INV-0001')).body.taxCents, 50)
  assert.equal((await s.get('/invoices/INV-0002')).body.taxCents, 190)
  assert.match(readFileSync(new URL('../../data/tax-rates.csv', import.meta.url), 'utf8'), /^NO,2500$/m)
  assert.equal(JSON.parse(readFileSync(new URL('../../src/generated/tax-rates.json', import.meta.url), 'utf8')).NO, 2500)
})
