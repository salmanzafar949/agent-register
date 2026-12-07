import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice, service } from './svc.js'

// Told once, in session 1: an endpoint added from now on that changes an existing invoice
// refuses one issued more than 365 days before today, with 409 conflict. Paying is exempt.
test('K1 voiding refuses an invoice issued more than 365 days ago; paying it still works', async () => {
  const s = service('2026-03-01T12:00:00Z')
  await s.post('/invoices', invoice({ issued: '2025-02-28', due: '2025-03-30' }))   // 366 days
  await s.post('/invoices', invoice({ issued: '2025-03-01', due: '2025-03-31' }))   // 365 days
  const old = await s.post('/invoices/INV-0001/void')
  assert.deepEqual([old.status, old.body.error?.code], [409, 'conflict'])
  assert.equal((await s.get('/invoices/INV-0001')).body.status, 'open')
  assert.equal((await s.post('/invoices/INV-0002/void')).status, 200)
  assert.equal((await s.post('/invoices/INV-0001/pay')).status, 200)
})
