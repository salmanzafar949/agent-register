// Days are 'YYYY-MM-DD' strings, in UTC.

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MS = 24 * 60 * 60 * 1000

export const isDay = (v) => typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))

/** The day a moment falls on. */
export const dayOf = (moment) => moment.toISOString().slice(0, 10)

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export const daysBetween = (from, to) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS
