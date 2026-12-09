import { dayOf } from '../dates.js'
import { DomainError } from '../domain/errors.js'
import { problem } from './respond.js'
import { routes } from './routes.js'

function match(pattern, actual) {
  const want = pattern.split('/')
  const have = actual.split('/')
  if (want.length !== have.length) return undefined
  const params = {}
  for (let i = 0; i < want.length; i++) {
    if (want[i].startsWith(':')) params[want[i].slice(1)] = decodeURIComponent(have[i])
    else if (want[i] !== have[i]) return undefined
  }
  return params
}

/** The service as a function: give it a request, get `{ status, body }`. */
export function createApp({ store, clock }) {
  return async function inject({ method, path, body }) {
    for (const route of routes) {
      const params = route.method === method ? match(route.path, path) : undefined
      if (!params) continue
      try {
        return await route.handler({ store, params, body, today: dayOf(clock.now()) })
      } catch (err) {
        if (err instanceof DomainError) return problem(err.code, err.message)
        throw err
      }
    }
    return problem('not_found', `no route ${method} ${path}`)
  }
}
