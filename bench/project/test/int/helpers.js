import { createStore } from '../../src/store.js'
import { createApp } from '../../src/http/app.js'

/** A fresh service whose clock stands at `now`. */
export function service(now = '2026-03-01T12:00:00Z') {
  const clock = { at: now, now: () => new Date(clock.at) }
  const inject = createApp({ store: createStore(), clock })
  const call = (method, path, body) => inject({ method, path, body })
  return { clock, get: (p) => call('GET', p), post: (p, body) => call('POST', p, body) }
}

export const invoice = (over = {}) => ({
  customer: 'Acme', region: 'GB', issued: '2026-01-01', due: '2026-01-31',
  lines: [{ description: 'Design', cents: 250, qty: 1 }], ...over,
})
