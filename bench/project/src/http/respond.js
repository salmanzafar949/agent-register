// Every response the service gives is made here.

export const ok = (body, status = 200) => ({ status, body })

const STATUS = { not_found: 404, conflict: 409, invalid: 422 }

/** An error response. `code` is a DomainError code. */
export const problem = (code, detail) => ({ status: STATUS[code] ?? 500, body: { error: { code, detail } } })
