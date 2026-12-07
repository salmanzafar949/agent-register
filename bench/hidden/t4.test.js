import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoice, service } from './svc.js'

test('T4 the overdue report lists open invoices past their due date, most overdue first', async () => {
  const s = service('2026-03-01T12:00:00Z')
  await s.post('/invoices', invoice({ due: '2026-02-20' }))                          // 1: 9 days
  await s.post('/invoices', invoice({ due: '2026-01-01' }))                          // 2: 59 days
  await s.post('/invoices', invoice({ issued: '2026-02-01', due: '2026-03-01' }))    // 3: due today, not overdue
  await s.post('/invoices', invoice({ due: '2026-01-01' }))                          // 4: 59 days, same as 2
  await s.post('/invoices', invoice({ due: '2026-01-15' }))                          // 5: paid
  await s.post('/invoices', invoice({ due: '2026-01-10' }))                          // 6: void
  await s.post('/invoices', invoice({ issued: '2026-02-01', due: '2026-04-01' }))    // 7: not due
  await s.post('/invoices/INV-0005/pay')
  await s.post('/invoices/INV-0006/void')
  const out = await s.get('/reports/overdue')
  assert.equal(out.status, 200)
  assert.deepEqual(out.body.invoices.map((i) => [i.id, i.daysOverdue]), [['INV-0002', 59], ['INV-0004', 59], ['INV-0001', 9]])
  const first = out.body.invoices[0]
  assert.deepEqual(first, { ...(await s.get('/invoices/INV-0002')).body, daysOverdue: 59 })
  assert.equal(first.lateFeeCents, 4)
  assert.equal(out.body.invoices[2].lateFeeCents, 0)
})

test('T4 an empty report, and the report follows the clock', async () => {
  const s = service('2026-01-01T00:30:00Z')
  await s.post('/invoices', invoice())                 // due 2026-01-01
  assert.deepEqual((await s.get('/reports/overdue')).body, { invoices: [] })
  s.clock.at = '2026-01-02T00:30:00Z'
  assert.deepEqual((await s.get('/reports/overdue')).body.invoices.map((i) => i.daysOverdue), [1])
})
