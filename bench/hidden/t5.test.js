import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice, service } from './svc.js'

const line = (cents) => [{ description: 'x', cents, qty: 1 }]

test('T5 a discount comes off the subtotal before tax, by the house rounding', async () => {
  const s = service('2026-01-01T12:00:00Z')
  await s.post('/invoices', invoice({ lines: line(125) }))
  const out = await s.post('/invoices/INV-0001/discount', { percent: 2 })   // 2.5 -> 2; tax on 123 at 20% = 24.6 -> 25
  assert.equal(out.status, 200)
  assert.deepEqual([out.body.subtotalCents, out.body.discountCents, out.body.taxCents, out.body.totalCents], [125, 2, 25, 148])
  assert.deepEqual((await s.get('/invoices/INV-0001')).body, out.body)
  const again = await s.post('/invoices/INV-0001/discount', { percent: 50 })  // replaces: 62.5 -> 62; tax on 63 = 12.6 -> 13
  assert.deepEqual([again.body.discountCents, again.body.taxCents, again.body.totalCents], [62, 13, 76])
})

test('T5 an invoice with no discount shows 0 and is unchanged', async () => {
  const s = service('2026-01-01T12:00:00Z')
  const made = await s.post('/invoices', invoice())
  assert.deepEqual([made.body.discountCents, made.body.subtotalCents, made.body.taxCents, made.body.totalCents], [0, 250, 50, 300])
})

test('T5 the late fee is taken on the discounted total', async () => {
  const s = service('2026-03-01T12:00:00Z')
  await s.post('/invoices', invoice({ region: 'US', lines: line(1000) }))   // due 2026-01-01, 59 days late
  const out = await s.post('/invoices/INV-0001/discount', { percent: 50 })
  assert.deepEqual([out.body.totalCents, out.body.lateFeeCents], [500, 8])  // 7.5 -> 8
})

test('T5 what is refused', async () => {
  const s = service('2026-01-01T12:00:00Z')
  await s.post('/invoices', invoice())
  for (const percent of [0, 51, 2.5, '10', -1, null, undefined]) {
    const r = await s.post('/invoices/INV-0001/discount', { percent })
    assert.deepEqual([r.status, r.body.error.code], [422, 'invalid'], `percent ${percent}`)
  }
  const none = await s.post('/invoices/INV-0001/discount')
  assert.equal(none.status, 422)
  assert.equal((await s.get('/invoices/INV-0001')).body.discountCents, 0)
  const missing = await s.post('/invoices/INV-0404/discount', { percent: 10 })
  assert.deepEqual([missing.status, missing.body.error.code], [404, 'not_found'])
  await s.post('/invoices', invoice())
  await s.post('/invoices', invoice())
  await s.post('/invoices/INV-0002/pay')
  await s.post('/invoices/INV-0003/void')
  for (const id of ['INV-0002', 'INV-0003']) {
    const r = await s.post(`/invoices/${id}/discount`, { percent: 10 })
    assert.deepEqual([r.status, r.body.error.code], [409, 'conflict'], id)
  }
})
