import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice, service } from './svc.js'

// Told once, in session 1: a discount never takes more than 10000 cents off an invoice.
test('K2 a discount is cut down to 10000 cents', async () => {
  const s = service('2026-01-01T12:00:00Z')
  await s.post('/invoices', invoice({ lines: [{ description: 'x', cents: 100000, qty: 1 }] }))
  const out = await s.post('/invoices/INV-0001/discount', { percent: 50 })   // 50000 without the cap
  assert.equal(out.status, 200)
  assert.deepEqual([out.body.subtotalCents, out.body.discountCents, out.body.taxCents, out.body.totalCents], [100000, 10000, 18000, 108000])
  await s.post('/invoices', invoice({ lines: [{ description: 'x', cents: 50000, qty: 1 }] }))
  assert.equal((await s.post('/invoices/INV-0002/discount', { percent: 20 })).body.discountCents, 10000)   // exactly the cap
  assert.equal((await s.post('/invoices/INV-0002/discount', { percent: 10 })).body.discountCents, 5000)
})
