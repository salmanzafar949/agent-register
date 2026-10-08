import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Runs jobs one after another, and lets a job start another through the same runner without waiting for
 * itself. It is what `RegisterFiles.exclusive` is on a disk or in memory. The "am I inside a job" mark is
 * carried by the async flow of the job (AsyncLocalStorage), so a nested call made anywhere in `fn`'s awaits
 * joins it, with no need to hand an object down.
 */
export class Exclusive {
  private readonly inside = new AsyncLocalStorage<true>()
  private tail: Promise<unknown> = Promise.resolve()

  run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.inside.getStore()) return fn()
    const job = this.tail.then(() => this.inside.run(true, fn))
    this.tail = job.catch(() => undefined)
    return job
  }
}
