// Webhooks as plain SQL: the webhooks of a project, the queue of deliveries, and the retry rule. Every function takes
// the Db to use: inside a unit of work that is its transaction (so a queued delivery is rolled back with its event).
import { randomBytes } from 'node:crypto'
import { EVENT_TYPES } from '../core/history'
import type { Db } from '../sql/db'
import { type LoggedEvent, described, eventsAfter } from './event-log'
import { type Sender, type SendResult, checkWebhookUrl } from './webhook-send'

/** A webhook that has this many deliveries given up on in a row is turned off. */
export const DISABLE_AFTER_FAILURES = 10
/** When a delivery is given up on, counted from when it was queued. */
export const GIVE_UP_AFTER_MS = 24 * 3_600_000
/** The wait after a failed attempt (the first entry after the first failure), then the last repeats. */
export const RETRY_DELAYS_MS = [10_000, 30_000, 120_000, 600_000, 3_600_000, 21_600_000]
/** How long a worker holds a delivery it has taken: longer than the request timeout. */
export const LEASE_MS = 60_000
export const KEEP_DELIVERED_MS = 3 * 86_400_000
export const KEEP_FAILED_MS = 21 * 86_400_000

export interface Webhook {
  id: string
  project: string
  url: string
  secret: string
  /** Event types sent; null for all. */
  types: string[] | null
  /** A card ID: its events and its subtasks'. null for all. */
  card: string | null
  enabled: boolean
  failureStreak: number
  disabledReason: string | null
  createdAt: number
  createdBy: string
}

interface WebhookRow extends Record<string, unknown> {
  id: string; project: string; url: string; secret: string; types: string | null; card: string | null
  enabled: number; failure_streak: number; disabled_reason: string | null; created_at: number; created_by: string
}

const COLUMNS = 'id, project, url, secret, types, card, enabled, failure_streak, disabled_reason, created_at, created_by'

const toWebhook = (r: WebhookRow): Webhook => ({
  id: r.id, project: r.project, url: r.url, secret: r.secret, types: r.types ? r.types.split(',') : null, card: r.card,
  enabled: Number(r.enabled) === 1, failureStreak: Number(r.failure_streak), disabledReason: r.disabled_reason,
  createdAt: Number(r.created_at), createdBy: r.created_by,
})

export class WebhookError extends Error {}

export const randomId = (prefix: string): string => `${prefix}_${randomBytes(6).toString('hex')}`

export interface NewWebhook { project: string; url: string; types?: string[]; card?: string; createdBy: string; now: number; allowPrivate?: boolean }

/** Add a webhook. Returns it with its secret, which is shown once by whoever adds it. */
export async function addWebhook(db: Db, w: NewWebhook): Promise<Webhook> {
  try {
    checkWebhookUrl(w.url, { allowPrivate: w.allowPrivate === true })
  } catch (e) {
    throw new WebhookError((e as Error).message)
  }
  const types = [...new Set(w.types ?? [])]
  for (const t of types) {
    if (!(EVENT_TYPES as readonly string[]).includes(t)) throw new WebhookError(`"${t}" is not an event type. They are: ${EVENT_TYPES.join(', ')}.`)
  }
  if (w.card !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(w.card)) throw new WebhookError(`"${w.card}" is not a card ID.`)
  if (!(await db.get('SELECT id FROM projects WHERE id = ?', [w.project]))) throw new WebhookError(`There is no project ${w.project}.`)
  const secret = `whsec_${randomBytes(24).toString('base64url')}`
  const id = randomId('wh')
  await db.run(
    'INSERT INTO webhooks (id, project, url, secret, types, card, enabled, failure_streak, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?)',
    [id, w.project, new URL(w.url).href, secret, types.length > 0 ? types.join(',') : null, w.card ?? null, w.now, w.createdBy],
  )
  return (await getWebhook(db, id))!
}

export async function getWebhook(db: Db, id: string): Promise<Webhook | undefined> {
  const r = await db.get<WebhookRow>(`SELECT ${COLUMNS} FROM webhooks WHERE id = ?`, [id])
  return r ? toWebhook(r) : undefined
}

export async function listWebhooks(db: Db, project: string): Promise<Webhook[]> {
  return (await db.all<WebhookRow>(`SELECT ${COLUMNS} FROM webhooks WHERE project = ? ORDER BY created_at, id`, [project])).map(toWebhook)
}

/** Turn a webhook on or off. Turning it on clears the failure count and the reason it was turned off. False when there is none. */
export async function setWebhookEnabled(db: Db, id: string, enabled: boolean): Promise<boolean> {
  const sql = enabled
    ? 'UPDATE webhooks SET enabled = 1, failure_streak = 0, disabled_reason = NULL WHERE id = ?'
    : "UPDATE webhooks SET enabled = 0, disabled_reason = COALESCE(disabled_reason, 'turned off by a person') WHERE id = ?"
  return (await db.run(sql, [id])).changes > 0
}

/** Remove a webhook and its deliveries. */
export async function removeWebhook(db: Db, id: string): Promise<boolean> {
  return (await db.run('DELETE FROM webhooks WHERE id = ?', [id])).changes > 0
}

export const matches = (w: Pick<Webhook, 'types' | 'card'>, e: { type: string; task: string }): boolean =>
  (w.types === null || w.types.includes(e.type)) && (w.card === null || e.task === w.card || e.task.startsWith(`${w.card}.`))

/**
 * Queue a delivery for each enabled webhook of the project that wants each event. Call it inside the unit of work that
 * stored the events. When the project has no webhook this is one small query and nothing else.
 */
export async function enqueueDeliveries(db: Db, project: string, events: LoggedEvent[], now: number): Promise<number> {
  if (events.length === 0) return 0
  const rows = await db.all<WebhookRow>(`SELECT ${COLUMNS} FROM webhooks WHERE project = ? AND enabled = 1`, [project])
  let queued = 0
  for (const w of rows.map(toWebhook)) {
    for (const e of events) {
      if (!matches(w, e)) continue
      await db.run(
        "INSERT INTO webhook_deliveries (id, webhook, event_id, attempts, next_attempt, state, created_at, updated_at) VALUES (?, ?, ?, 0, ?, 'pending', ?, ?)",
        [randomId('dl'), w.id, Number(e.id), now, now, now],
      )
      queued++
    }
  }
  return queued
}

// Retrying -------------------------------------------------------------------------------------------------------

/** The wait before the next try after `attempts` tries have failed, with up to 20 percent either way. */
export function retryDelay(attempts: number, random: () => number = Math.random): number {
  const base = RETRY_DELAYS_MS[Math.min(Math.max(attempts, 1), RETRY_DELAYS_MS.length) - 1]!
  return Math.round(base * (0.8 + random() * 0.4))
}

export interface Delivery {
  id: string
  webhook: string
  eventId: number
  attempts: number
  nextAttempt: number
  state: 'pending' | 'delivered' | 'failed'
  lastStatus: number | null
  lastError: string | null
  createdAt: number
  updatedAt: number
}

interface DeliveryRow extends Record<string, unknown> {
  id: string; webhook: string; event_id: number; attempts: number; next_attempt: number; state: string
  last_status: number | null; last_error: string | null; created_at: number; updated_at: number
}

const D_COLUMNS = 'id, webhook, event_id, attempts, next_attempt, state, last_status, last_error, created_at, updated_at'

const toDelivery = (r: DeliveryRow): Delivery => ({
  id: r.id, webhook: r.webhook, eventId: Number(r.event_id), attempts: Number(r.attempts), nextAttempt: Number(r.next_attempt),
  state: r.state as Delivery['state'], lastStatus: r.last_status === null ? null : Number(r.last_status), lastError: r.last_error,
  createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
})

/** The newest deliveries of a webhook, newest first. `failed` is those given up on or being retried; `tried` those sent at least once. */
export async function deliveriesOf(db: Db, webhook: string, limit: number, only?: 'failed' | 'tried'): Promise<Delivery[]> {
  const where = only === 'failed' ? "AND (state = 'failed' OR (state = 'pending' AND attempts > 0))" : only === 'tried' ? 'AND attempts > 0' : ''
  const rows = await db.all<DeliveryRow>(`SELECT ${D_COLUMNS} FROM webhook_deliveries WHERE webhook = ? ${where} ORDER BY updated_at DESC, event_id DESC LIMIT ?`, [webhook, limit])
  return rows.map(toDelivery)
}

export interface Due { id: string; eventId: number; attempts: number; createdAt: number; webhook: Webhook }

// Only the oldest pending delivery of a webhook can be sent: event 9 waits for event 8 to be delivered or given up on.
const HEAD_OF_LINE = `d.state = 'pending' AND w.enabled = 1 AND NOT EXISTS (
  SELECT 1 FROM webhook_deliveries e WHERE e.webhook = d.webhook AND e.state = 'pending' AND e.event_id < d.event_id)`

/** Deliveries that can be sent now, oldest due first. */
export async function dueDeliveries(db: Db, now: number, limit: number): Promise<Due[]> {
  const rows = await db.all<DeliveryRow & WebhookRow & { wid: string }>(
    `SELECT d.id AS did, d.event_id, d.attempts, d.created_at AS dcreated, w.id, w.project, w.url, w.secret, w.types, w.card, w.enabled,
            w.failure_streak, w.disabled_reason, w.created_at, w.created_by
     FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook
     WHERE ${HEAD_OF_LINE} AND d.next_attempt <= ? ORDER BY d.next_attempt, d.event_id LIMIT ?`,
    [now, limit],
  )
  return rows.map((r) => ({ id: r.did as string, eventId: Number(r.event_id), attempts: Number(r.attempts), createdAt: Number(r.dcreated), webhook: toWebhook(r) }))
}

/** When the next head-of-line delivery is due, or undefined when nothing is waiting. */
export async function nextDueAt(db: Db): Promise<number | undefined> {
  const r = await db.get<{ t: number | null }>(`SELECT MIN(d.next_attempt) AS t FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook WHERE ${HEAD_OF_LINE}`)
  return r?.t === null || r?.t === undefined ? undefined : Number(r.t)
}

/**
 * Take a due delivery for sending. An atomic update: of two processes that try, one changes the row and the other
 * changes none. The row is held for `LEASE_MS`; if the process dies, it falls due again after that.
 */
export async function claimDelivery(db: Db, id: string, now: number): Promise<boolean> {
  return (await db.run(
    "UPDATE webhook_deliveries SET attempts = attempts + 1, next_attempt = ?, updated_at = ? WHERE id = ? AND state = 'pending' AND next_attempt <= ?",
    [now + LEASE_MS, now, id, now],
  )).changes === 1
}

/** Record a claimed delivery's result. Returns what became of it. */
export async function finishDelivery(db: Db, due: Due, result: SendResult, now: number, random: () => number = Math.random): Promise<'delivered' | 'retry' | 'failed'> {
  const attempts = due.attempts + 1
  const error = result.error ? result.error.slice(0, 200) : null
  if (result.ok) {
    await db.run("UPDATE webhook_deliveries SET state = 'delivered', last_status = ?, last_error = NULL, updated_at = ? WHERE id = ? AND state = 'pending'", [result.status ?? null, now, due.id])
    await db.run('UPDATE webhooks SET failure_streak = 0 WHERE id = ? AND failure_streak <> 0', [due.webhook.id])
    return 'delivered'
  }
  const wait = retryDelay(attempts, random)
  if (now + wait - due.createdAt > GIVE_UP_AFTER_MS) {
    await db.run("UPDATE webhook_deliveries SET state = 'failed', last_status = ?, last_error = ?, updated_at = ? WHERE id = ? AND state = 'pending'", [result.status ?? null, error, now, due.id])
    await db.run('UPDATE webhooks SET failure_streak = failure_streak + 1 WHERE id = ?', [due.webhook.id])
    await db.run(
      `UPDATE webhooks SET enabled = 0, disabled_reason = ? WHERE id = ? AND enabled = 1 AND failure_streak >= ?`,
      [`turned off after ${DISABLE_AFTER_FAILURES} deliveries in a row were given up on`, due.webhook.id, DISABLE_AFTER_FAILURES],
    )
    return 'failed'
  }
  await db.run("UPDATE webhook_deliveries SET last_status = ?, last_error = ?, next_attempt = ?, updated_at = ? WHERE id = ? AND state = 'pending'", [result.status ?? null, error, now + wait, now, due.id])
  return 'retry'
}

/** Delivered deliveries are kept a few days, failed ones a few weeks. Returns how many were removed. */
export async function pruneDeliveries(db: Db, now: number): Promise<number> {
  const a = await db.run("DELETE FROM webhook_deliveries WHERE state = 'delivered' AND updated_at < ?", [now - KEEP_DELIVERED_MS])
  const b = await db.run("DELETE FROM webhook_deliveries WHERE state <> 'delivered' AND updated_at < ?", [now - KEEP_FAILED_MS])
  return a.changes + b.changes
}

// Payload ---------------------------------------------------------------------------------------------------------

export interface Payload { id: number; project: string; at: string; actor: string; type: string; task: string; data: Record<string, unknown>; rev: number; text: string }

/** The JSON a receiver gets for an event. */
export function payloadOf(project: string, e: LoggedEvent): Payload {
  const d = described(e)
  return { id: d.id, project, at: d.at, actor: d.actor, type: d.type, task: d.task, data: d.data, rev: d.rev, text: d.text }
}

export const pingPayload = (project: string, now: number): Payload => ({
  id: 0, project, at: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'), actor: 'register-server', type: 'ping', task: '', data: {}, rev: 0,
  text: 'Test ping from Agent Register. If you can read this, the address and the signature work.',
})

/** The event a delivery is for, as the body to send. Undefined when the event is no longer in the log. */
export async function bodyFor(db: Db, due: Due): Promise<{ type: string; body: string } | undefined> {
  const [e] = await eventsAfter(db, due.webhook.project, due.eventId - 1, 1)
  if (!e || Number(e.id) !== due.eventId) return undefined
  return { type: e.type, body: JSON.stringify(payloadOf(due.webhook.project, e)) }
}

/**
 * Send a test ping to a webhook now, once, and keep the result in its delivery list. Works whether the webhook is
 * turned on or off, and does not count towards its failure streak.
 */
export async function sendPing(db: Db, sender: Sender, w: Webhook, now: number): Promise<SendResult> {
  const id = randomId('dl')
  const body = JSON.stringify(pingPayload(w.project, now))
  const result = await sender.send({ url: w.url, secret: w.secret, event: 'ping', deliveryId: id, body, timestamp: Math.floor(now / 1000) })
  await db.run(
    'INSERT INTO webhook_deliveries (id, webhook, event_id, attempts, next_attempt, state, last_status, last_error, created_at, updated_at) VALUES (?, ?, 0, 1, ?, ?, ?, ?, ?, ?)',
    [id, w.id, now, result.ok ? 'delivered' : 'failed', result.status ?? null, result.error ? result.error.slice(0, 200) : null, now, now],
  )
  return result
}
