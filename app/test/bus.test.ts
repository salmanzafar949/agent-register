import { describe, expect, it } from 'vitest'
import { createEventBus } from '../src/core/bus'
import type { HistoryEvent } from '../src/core/history'

const event = (id: string): HistoryEvent => ({ id, at: '2026-10-06T10:00:00Z', actor: 'a/sz', type: 'changed', task: 'T-1', data: {} })

describe('the in-process event bus', () => {
  it('delivers an event to the subscribers of its project only', () => {
    const bus = createEventBus()
    const demo: string[] = []
    const other: string[] = []
    bus.subscribe('demo', (e) => demo.push(e.id))
    bus.subscribe('demo', (e) => demo.push(`again ${e.id}`))
    bus.subscribe('other', (e) => other.push(e.id))
    bus.publish('demo', event('1'))
    expect(demo).toEqual(['1', 'again 1'])
    expect(other).toEqual([])
  })

  it('stops delivering after unsubscribe, and unsubscribing twice is harmless', () => {
    const bus = createEventBus()
    const seen: string[] = []
    const off = bus.subscribe('demo', (e) => seen.push(e.id))
    bus.publish('demo', event('1'))
    off()
    off()
    bus.publish('demo', event('2'))
    expect(seen).toEqual(['1'])
    expect(bus.subscriberCount('demo')).toBe(0)
  })

  it('keeps delivering to the others when one subscriber throws or unsubscribes while being told', () => {
    const bus = createEventBus()
    const seen: string[] = []
    bus.subscribe('demo', () => { throw new Error('broken subscriber') })
    const off = bus.subscribe('demo', () => off())
    bus.subscribe('demo', (e) => seen.push(e.id))
    expect(() => bus.publish('demo', event('1'))).not.toThrow()
    bus.publish('demo', event('2'))
    expect(seen).toEqual(['1', '2'])
    expect(bus.subscriberCount('demo')).toBe(2)
  })
})
