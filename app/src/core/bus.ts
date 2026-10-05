import type { HistoryEvent } from './history'

/**
 * How a change reaches whoever is listening for it. The viewer uses the in-process
 * bus below; a server with several processes can put another one behind the same
 * interface.
 */
export interface EventBus {
  publish(projectId: string, event: HistoryEvent): void
  /** Returns a function that ends the subscription. Calling it more than once is harmless. */
  subscribe(projectId: string, fn: (event: HistoryEvent) => void): () => void
}

/** A bus for one process: `publish` calls each subscriber of the project in turn. */
export interface LocalEventBus extends EventBus { subscriberCount(projectId: string): number }

export function createEventBus(): LocalEventBus {
  const subscribers = new Map<string, Set<(event: HistoryEvent) => void>>()
  return {
    publish(projectId, event) {
      // A copy, so a subscriber may unsubscribe while it is being told.
      for (const fn of [...(subscribers.get(projectId) ?? [])]) {
        try {
          fn(event)
        } catch (e) {
          // One broken listener must not keep the event from the others.
          console.error(e)
        }
      }
    },
    subscribe(projectId, fn) {
      // Each subscription is its own entry, so the same function can subscribe twice.
      const entry = (event: HistoryEvent) => fn(event)
      const set = subscribers.get(projectId) ?? new Set()
      subscribers.set(projectId, set)
      set.add(entry)
      return () => {
        set.delete(entry)
        if (set.size === 0 && subscribers.get(projectId) === set) subscribers.delete(projectId)
      }
    },
    subscriberCount: (projectId) => subscribers.get(projectId)?.size ?? 0,
  }
}
