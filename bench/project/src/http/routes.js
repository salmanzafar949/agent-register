import { getInvoice, payInvoice, postInvoice } from './handlers.js'

export const routes = [
  { method: 'POST', path: '/invoices', handler: postInvoice },
  { method: 'GET', path: '/invoices/:id', handler: getInvoice },
  { method: 'POST', path: '/invoices/:id/pay', handler: payInvoice },
]
