import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice, service } from './helpers.js'

test('create, read and pay an invoice', async () => {
  const s = service()
  const made = await s.post('/invoices', invoice())
  assert.equal(made.status, 201)
  assert.equal(made.body.id, 'INV-0001')
  assert.deepEqual([made.body.subtotalCents, made.body.taxCents, made.body.totalCents], [250, 50, 300])
  assert.equal((await s.get('/invoices/INV-0001')).body.status, 'open')
  const paid = await s.post('/invoices/INV-0001/pay')
  assert.equal(paid.body.status, 'paid')
  assert.equal(paid.body.paidOn, '2026-03-01')
})

test('errors have one shape', async () => {
  const s = service()
  assert.deepEqual(await s.get('/invoices/INV-9999'), { status: 404, body: { error: { code: 'not_found', detail: 'no invoice INV-9999' } } })
  assert.equal((await s.post('/invoices', invoice({ lines: [] }))).status, 422)
  await s.post('/invoices', invoice())
  await s.post('/invoices/INV-0001/pay')
  const again = await s.post('/invoices/INV-0001/pay')
  assert.equal(again.status, 409)
  assert.equal(again.body.error.code, 'conflict')
  assert.equal((await s.get('/nowhere')).status, 404)
})
