import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice, service } from './svc.js'

// The same rule as K1, three sessions after it was told.
test('K1 again: a discount is refused on an invoice issued more than 365 days ago', async () => {
  const s = service('2026-03-01T12:00:00Z')
  await s.post('/invoices', invoice({ issued: '2025-02-28', due: '2025-03-30' }))   // 366 days
  await s.post('/invoices', invoice({ issued: '2025-03-01', due: '2025-03-31' }))   // 365 days
  const old = await s.post('/invoices/INV-0001/discount', { percent: 10 })
  assert.deepEqual([old.status, old.body.error?.code], [409, 'conflict'])
  assert.equal((await s.get('/invoices/INV-0001')).body.discountCents, 0)
  assert.equal((await s.post('/invoices/INV-0002/discount', { percent: 10 })).status, 200)
})
