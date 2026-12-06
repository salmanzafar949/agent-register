// A failure counter per key (the client's address), in memory. A key with `max` failures inside `windowMs` is
// refused until the oldest of them ages out. Simple on purpose: one process, no storage, nothing to configure.
export interface RateLimiterOptions {
  max: number
  windowMs: number
  /** The most keys remembered; when there are more, the oldest are dropped. Default 10000. */
  maxKeys?: number
  now?: () => number
}

export class RateLimiter {
  private readonly failures = new Map<string, number[]>()
  private readonly max: number
  private readonly windowMs: number
  private readonly maxKeys: number
  private readonly now: () => number

  constructor(opts: RateLimiterOptions) {
    this.max = opts.max
    this.windowMs = opts.windowMs
    this.maxKeys = opts.maxKeys ?? 10_000
    this.now = opts.now ?? Date.now
  }

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs
    const list = (this.failures.get(key) ?? []).filter((t) => t > cutoff)
    if (list.length === 0) this.failures.delete(key)
    else this.failures.set(key, list)
    return list
  }

  /** Milliseconds until `key` may try again; 0 when it may try now. */
  retryAfterMs(key: string): number {
    const list = this.recent(key)
    return list.length >= this.max ? Math.max(1, list[list.length - this.max]! + this.windowMs - this.now()) : 0
  }

  /** Note a failed attempt. */
  fail(key: string): void {
    const list = this.recent(key)
    list.push(this.now())
    this.failures.set(key, list)
    if (this.failures.size > this.maxKeys) {
      // Map keeps insertion order: the first keys are the least recently added.
      for (const k of this.failures.keys()) {
        if (this.failures.size <= this.maxKeys) break
        if (k !== key) this.failures.delete(k)
      }
    }
  }

  /** How many keys are remembered, for tests. */
  get size(): number {
    return this.failures.size
  }
}
