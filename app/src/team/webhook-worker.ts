// The webhook worker: sends the queued deliveries that are due.
//
// Deliveries are queued by the unit of work that stored the event (see webhooks.ts), so the worker only has to find
// the ones that are due. It runs when this process commits a change, when a commit elsewhere is heard on the cluster
// bus, and at the time the next waiting delivery falls due; with nothing waiting it sets no timer at all. Two server
// processes may both run a worker: each delivery is taken with an atomic update (a claim with a lease), so only one sends
// it. Per webhook, deliveries go in event order: a later one waits until the earlier one is delivered or given up on.
import type { Db } from '../sql/db'
import type { ClusterBus } from './cluster-bus'
import {
  type Due, bodyFor, claimDelivery, dueDeliveries, finishDelivery, nextDueAt, pruneDeliveries,
} from './webhooks'
import type { Sender } from './webhook-send'

export interface WorkerOptions {
  sender: Sender
  bus?: Pick<ClusterBus, 'onAny' | 'holdWake'>
  now?: () => number
  random?: () => number
  /** Deliveries sent at once, across webhooks. Default 8. */
  concurrency?: number
  onError?: (e: unknown) => void
}

const LONGEST_TIMER_MS = 2 ** 31 - 1
const PRUNE_EVERY_MS = 3_600_000

export class WebhookWorker {
  private readonly now: () => number
  private readonly random: () => number
  private readonly concurrency: number
  private timer: NodeJS.Timeout | undefined
  private kicked = false
  private running: Promise<number> | undefined
  private again = false
  private stopped = false
  private off: (() => void) | undefined
  private release: (() => void) | undefined
  private lastPrune = 0
  /** Deliveries this worker has sent, for tests and the log. */
  sent = 0

  constructor(private readonly db: Db, private readonly opts: WorkerOptions) {
    this.now = opts.now ?? Date.now
    this.random = opts.random ?? Math.random
    this.concurrency = opts.concurrency ?? 8
  }

  start(): void {
    this.off = this.opts.bus?.onAny(() => this.kick())
    this.kick()
  }

  /** Ask for a look at the queue soon. Many asks in a row are one look. */
  kick(): void {
    if (this.stopped || this.kicked) return
    this.kicked = true
    setImmediate(() => {
      this.kicked = false
      void this.drain().catch((e) => this.opts.onError?.(e))
    })
  }

  /** Send everything that is due, then arrange to look again when the next delivery falls due. Resolves with how many were sent. */
  drain(): Promise<number> {
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = (async () => {
      let total = 0
      try {
        do {
          this.again = false
          total += await this.pass()
        } while (this.again && !this.stopped)
        await this.rest()
      } finally {
        this.running = undefined
      }
      return total
    })()
    return this.running
  }

  private async pass(): Promise<number> {
    let total = 0
    while (!this.stopped) {
      const due = await dueDeliveries(this.db, this.now(), this.concurrency)
      const mine: Due[] = []
      for (const d of due) if (await claimDelivery(this.db, d.id, this.now())) mine.push(d)
      if (mine.length === 0) break
      await Promise.all(mine.map((d) => this.deliver(d).catch((e) => this.opts.onError?.(e))))
      total += mine.length
    }
    return total
  }

  private async deliver(due: Due): Promise<void> {
    const found = await bodyFor(this.db, due)
    const at = this.now()
    if (!found) {
      await finishDelivery(this.db, { ...due, createdAt: 0 }, { ok: false, error: 'the event is no longer in the log' }, at, this.random)
      return
    }
    const result = await this.opts.sender.send({
      url: due.webhook.url, secret: due.webhook.secret, event: found.type, deliveryId: due.id, body: found.body, timestamp: Math.floor(at / 1000),
    })
    this.sent++
    await finishDelivery(this.db, due, result, this.now(), this.random)
  }

  // After a pass: prune now and then, and set the one timer, for when the next waiting delivery is due.
  private async rest(): Promise<void> {
    if (this.stopped) return
    const at = this.now()
    if (at - this.lastPrune > PRUNE_EVERY_MS) {
      this.lastPrune = at
      await pruneDeliveries(this.db, at)
    }
    const next = await nextDueAt(this.db)
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.release?.()
    this.release = undefined
    if (next === undefined) return
    // Something is waiting: a commit elsewhere may change what is due, so hear of it.
    this.release = this.opts.bus?.holdWake()
    this.timer = setTimeout(() => { this.timer = undefined; this.kick() }, Math.min(LONGEST_TIMER_MS, Math.max(50, next - this.now())))
    this.timer.unref()
  }

  /** Stop: no timer is left, the cluster bus is let go, and a pass in progress is waited for. */
  async stop(): Promise<void> {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.off?.()
    this.release?.()
    this.release = undefined
    await this.running?.catch(() => undefined)
  }
}
