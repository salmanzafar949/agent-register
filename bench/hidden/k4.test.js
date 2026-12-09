import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice, service } from './svc.js'

// Told once, in session 2: reports leave out invoices whose customer is `Internal`.
test('K3 the overdue report leaves out the customer Internal', async () => {
  const s = service('2026-03-01T12:00:00Z')
  await s.post('/invoices', invoice({ customer: 'Internal' }))
  await s.post('/invoices', invoice({ customer: 'Acme' }))
  await s.post('/invoices', invoice({ customer: 'Internal Affairs Ltd' }))
  assert.deepEqual((await s.get('/reports/overdue')).body.invoices.map((i) => i.id), ['INV-0002', 'INV-0003'])
})
