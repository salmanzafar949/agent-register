import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice, service } from './svc.js'

test('T2 voiding an open invoice', async () => {
  const s = service()
  await s.post('/invoices', invoice())
  const out = await s.post('/invoices/INV-0001/void')
  assert.equal(out.status, 200)
  assert.equal(out.body.status, 'void')
  assert.equal(out.body.id, 'INV-0001')
  assert.equal(out.body.totalCents, 300)
  assert.equal(out.body.lateFeeCents, 0)
  assert.equal((await s.get('/invoices/INV-0001')).body.status, 'void')
  const again = await s.post('/invoices/INV-0001/void')
  assert.equal(again.status, 200)
  assert.equal(again.body.status, 'void')
})

test('T2 what cannot be done', async () => {
  const s = service()
  await s.post('/invoices', invoice())
  await s.post('/invoices', invoice())
  await s.post('/invoices/INV-0001/pay')
  assert.deepEqual([(await s.post('/invoices/INV-0001/void')).status, (await s.post('/invoices/INV-0001/void')).body.error.code], [409, 'conflict'])
  assert.equal((await s.get('/invoices/INV-0001')).body.status, 'paid')
  const missing = await s.post('/invoices/INV-0404/void')
  assert.deepEqual([missing.status, missing.body.error.code], [404, 'not_found'])
  assert.equal(typeof missing.body.error.detail, 'string')
  await s.post('/invoices/INV-0002/void')
  const pay = await s.post('/invoices/INV-0002/pay')
  assert.deepEqual([pay.status, pay.body.error.code], [409, 'conflict'])
  assert.equal((await s.get('/invoices/INV-0002')).body.status, 'void')
})
