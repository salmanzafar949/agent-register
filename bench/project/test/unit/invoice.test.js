import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createInvoice, pay, subtotalCents, taxCents, totalCents, view } from '../../src/domain/invoice.js'
import { DomainError } from '../../src/domain/errors.js'

const input = (over = {}) => ({
  customer: 'Acme', region: 'GB', issued: '2026-01-01', due: '2026-01-31',
  lines: [{ description: 'Design', cents: 10000, qty: 2 }, { description: 'Hosting', cents: 999, qty: 1 }], ...over,
})

test('totals: subtotal, tax for the region, total', () => {
  const inv = createInvoice('INV-0001', input())
  assert.equal(subtotalCents(inv), 20999)
  assert.equal(taxCents(inv), 4200)
  assert.equal(totalCents(inv), 25199)
  assert.equal(taxCents(createInvoice('INV-0002', input({ region: 'US' }))), 0)
  assert.equal(taxCents(createInvoice('INV-0003', input({ region: 'ZZ' }))), 0)
})

test('an invoice that is not well formed is refused', () => {
  for (const bad of [{ customer: '' }, { region: 'gb' }, { lines: [] }, { due: '2025-12-31' }, { issued: 'yesterday' }, { lines: [{ description: 'x', cents: 1.5, qty: 1 }] }]) {
    assert.throws(() => createInvoice('INV-0001', input(bad)), (e) => e instanceof DomainError && e.code === 'invalid')
  }
})

test('paying marks the day, and cannot be done twice', () => {
  const paid = pay(createInvoice('INV-0001', input()), '2026-02-01')
  assert.equal(paid.status, 'paid')
  assert.equal(view(paid).paidOn, '2026-02-01')
  assert.throws(() => pay(paid, '2026-02-02'), (e) => e.code === 'conflict')
})
