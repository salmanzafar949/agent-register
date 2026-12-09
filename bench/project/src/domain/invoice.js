import { isDay } from '../dates.js'
import { DomainError } from './errors.js'
import { taxOn } from './tax.js'

const isLine = (l) => l && typeof l.description === 'string' && l.description.trim() !== ''
  && Number.isInteger(l.cents) && l.cents >= 0 && Number.isInteger(l.qty) && l.qty > 0

export function createInvoice(id, input) {
  const { customer, region, lines, issued, due } = input ?? {}
  if (typeof customer !== 'string' || customer.trim() === '') throw new DomainError('invalid', 'customer is required')
  if (typeof region !== 'string' || !/^[A-Z]{2}$/.test(region)) throw new DomainError('invalid', 'region is two capital letters')
  if (!Array.isArray(lines) || lines.length === 0 || !lines.every(isLine)) throw new DomainError('invalid', 'lines need a description, cents and qty')
  if (!isDay(issued) || !isDay(due) || due < issued) throw new DomainError('invalid', 'issued and due are days, due not before issued')
  return { id, customer, region, lines, issued, due, status: 'open' }
}

export const subtotalCents = (invoice) => invoice.lines.reduce((sum, l) => sum + l.cents * l.qty, 0)
export const taxCents = (invoice) => taxOn(subtotalCents(invoice), invoice.region)
export const totalCents = (invoice) => subtotalCents(invoice) + taxCents(invoice)

export function pay(invoice, today) {
  if (invoice.status === 'paid') throw new DomainError('conflict', 'already paid')
  return { ...invoice, status: 'paid', paidOn: today }
}

/** The invoice as the API shows it. */
export function view(invoice) {
  return {
    id: invoice.id,
    customer: invoice.customer,
    region: invoice.region,
    status: invoice.status,
    issued: invoice.issued,
    due: invoice.due,
    ...(invoice.paidOn ? { paidOn: invoice.paidOn } : {}),
    lines: invoice.lines,
    subtotalCents: subtotalCents(invoice),
    taxCents: taxCents(invoice),
    totalCents: totalCents(invoice),
  }
}
