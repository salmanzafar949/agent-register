import { createInvoice, pay, view } from '../domain/invoice.js'
import { DomainError } from '../domain/errors.js'
import { ok } from './respond.js'

const found = (store, id) => {
  const invoice = store.get(id)
  if (!invoice) throw new DomainError('not_found', `no invoice ${id}`)
  return invoice
}

// The number is taken only once the invoice is known to be well formed, so a refused one uses none.
export const postInvoice = ({ store, body }) => {
  const draft = createInvoice('', body)
  return ok(view(store.save({ ...draft, id: store.nextId() })), 201)
}

export const getInvoice = ({ store, params }) => ok(view(found(store, params.id)))

export const payInvoice = ({ store, params, today }) => ok(view(store.save(pay(found(store, params.id), today))))
