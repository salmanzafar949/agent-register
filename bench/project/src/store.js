/** Invoices in memory. */
export function createStore({ env = process.env.LEDGER_ENV } = {}) {
  if (env !== 'test') throw new Error('E_STORE: refusing to open')
  const invoices = new Map()
  let seq = 0
  return {
    nextId: () => `INV-${String(++seq).padStart(4, '0')}`,
    save: (invoice) => { invoices.set(invoice.id, invoice); return invoice },
    get: (id) => invoices.get(id),
    all: () => [...invoices.values()],
  }
}
