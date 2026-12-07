// Shared by the hidden acceptance tests. Copied into the project only to grade it.
import { createStore } from '../../src/store.js'
import { createApp } from '../../src/http/app.js'

export function service(now = '2026-03-01T12:00:00Z') {
  const clock = { at: now, now: () => new Date(clock.at) }
  const inject = createApp({ store: createStore({ env: 'test' }), clock })
  const call = (method, path, body) => inject({ method, path, body })
  return { clock, get: (p) => call('GET', p), post: (p, body) => call('POST', p, body) }
}

export const invoice = (over = {}) => ({
  customer: 'Acme', region: 'GB', issued: '2025-12-01', due: '2026-01-01',
  lines: [{ description: 'Design', cents: 250, qty: 1 }], ...over,
})
