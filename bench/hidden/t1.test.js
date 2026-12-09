import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice, service } from './svc.js'

const fee = async (s, id) => (await s.get(`/invoices/${id}`)).body.lateFeeCents

test('T1 a late fee of 1.5% of the total after more than 30 days past due, by the house rounding', async () => {
  const s = service('2026-03-01T12:00:00Z')
  await s.post('/invoices', invoice())                                        // total 300, 59 days late: 4.5 -> 4
  await s.post('/invoices', invoice({ region: 'US', lines: [{ description: 'x', cents: 500, qty: 1 }] })) // 7.5 -> 8
  await s.post('/invoices', invoice({ region: 'US', lines: [{ description: 'x', cents: 100000, qty: 1 }] })) // 1500
  assert.equal(await fee(s, 'INV-0001'), 4)
  assert.equal(await fee(s, 'INV-0002'), 8)
  assert.equal(await fee(s, 'INV-0003'), 1500)
})

test('T1 no fee at exactly 30 days, a fee at 31, none before the due date', async () => {
  const s = service('2026-03-01T12:00:00Z')
  await s.post('/invoices', invoice({ due: '2026-01-30' }))   // 30 days
  await s.post('/invoices', invoice({ due: '2026-01-29' }))   // 31 days
  await s.post('/invoices', invoice({ issued: '2026-02-01', due: '2026-03-15' }))
  await s.post('/invoices', invoice({ issued: '2026-02-01', due: '2026-03-01' }))
  assert.equal(await fee(s, 'INV-0001'), 0)
  assert.equal(await fee(s, 'INV-0002'), 4)
  assert.equal(await fee(s, 'INV-0003'), 0)
  assert.equal(await fee(s, 'INV-0004'), 0)
})

test('T1 the fee follows the clock the service was given, in UTC days', async () => {
  const s = service('2026-01-31T23:59:00Z')
  await s.post('/invoices', invoice())             // due 2026-01-01: 30 days on Jan 31
  assert.equal(await fee(s, 'INV-0001'), 0)
  s.clock.at = '2026-02-01T00:01:00Z'              // 31 days
  assert.equal(await fee(s, 'INV-0001'), 4)
})

test('T1 a paid invoice carries no fee, and the field is on every invoice the API returns', async () => {
  const s = service('2026-03-01T12:00:00Z')
  const made = await s.post('/invoices', invoice())
  assert.equal(made.body.lateFeeCents, 4)
  const paid = await s.post('/invoices/INV-0001/pay')
  assert.equal(paid.body.lateFeeCents, 0)
  assert.equal(await fee(s, 'INV-0001'), 0)
})
