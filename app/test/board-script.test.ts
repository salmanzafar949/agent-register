import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// board.js is a plain browser script. These tests run it in a node:vm context with a small
// stand-in for the parts of the DOM it touches, and drive it with the events a browser sends.
// What they cover: when a refresh may land, what a drop sends, and what a dropped stream does.
// What they do not: layout, real drag events, or the fetched page's content.

const SOURCE = fs.readFileSync(path.join(__dirname, '../src/server/static/board.js'), 'utf8')

class FakeElement {
  tagName = 'DIV'
  type = ''
  dataset: Record<string, string> = {}
  attrs: Record<string, string> = {}
  classes = new Set<string>()
  classList = { add: (c: string) => this.classes.add(c), remove: (c: string) => this.classes.delete(c), contains: (c: string) => this.classes.has(c) }
  parent?: FakeElement
  kids: Record<string, FakeElement[]> = {}
  draggable = false
  value = ''
  defaultValue = ''
  checked = false
  defaultChecked = false
  options: { selected: boolean; defaultSelected: boolean }[] = []
  submitted = 0
  constructor(init: Partial<FakeElement> = {}) { Object.assign(this, init) }
  closest(sel: string): FakeElement | null {
    for (let e: FakeElement | undefined = this; e; e = e.parent) if (e.is?.includes(sel)) return e
    return null
  }
  is?: string[]
  querySelector(sel: string): FakeElement | null { return this.kids[sel]?.[0] ?? null }
  querySelectorAll(sel: string): FakeElement[] { return this.kids[sel] ?? [] }
  getAttribute(n: string): string | null { return this.attrs[n] ?? null }
  hasAttribute(n: string): boolean { return n in this.attrs }
  addEventListener(): void {}
  submit(): void { this.submitted++ }
  focus(): void { focused = this }
  open = false
  contains(e: unknown): boolean { return e === this || Object.values(this.kids).some((l) => l.includes(e as FakeElement)) }
}

let focused: FakeElement | null = null

function setup(opts: { fetchOk?: boolean; live?: boolean } = {}) {
  const handlers: Record<string, (e: unknown) => void> = {}
  const main = new FakeElement({ tagName: 'MAIN', attrs: opts.live === false ? {} : { 'data-live': '' } })
  main.addEventListener = ((type: string, fn: (e: unknown) => void) => { handlers[type] = fn }) as never
  const replaced: unknown[][] = []
  ;(main as unknown as { replaceChildren: (...n: unknown[]) => void }).replaceChildren = (...n) => { replaced.push(n) }
  ;(main as unknown as { contains: (e: unknown) => boolean }).contains = (e) => e !== null && e !== undefined
  const sources: { url: string; onmessage?: () => void; onerror?: () => void; onopen?: () => void; closed?: boolean }[] = []
  class FakeSource {
    onmessage?: () => void
    onerror?: () => void
    onopen?: () => void
    closed = false
    constructor(public url: string) { sources.push(this) }
    close() { this.closed = true }
  }
  const fetched: string[] = []
  const docHandlers: Record<string, (e: unknown) => void> = {}
  const menus: FakeElement[] = []
  const document = {
    querySelector: (s: string) => (s === 'main' ? main : null),
    querySelectorAll: (s: string) => (s === 'details.pop' ? menus : []),
    addEventListener: (type: string, fn: (e: unknown) => void) => { docHandlers[type] = fn },
    activeElement: null as FakeElement | null,
    body: { dataset: { events: '/p/demo/events' } as Record<string, string> },
    importNode: (n: unknown) => n,
  }
  const freshMain = { childNodes: [{ n: 1 }] }
  const context: Record<string, unknown> = {
    document, Element: FakeElement, EventSource: FakeSource, setTimeout, clearTimeout,
    location: { href: 'http://localhost/p/demo/board' }, addEventListener: () => {}, scrollTo: () => {},
    scrollX: 0, scrollY: 0, console,
    fetch: async (url: string) => {
      fetched.push(url)
      return { ok: opts.fetchOk ?? true, text: async () => '<main data-live></main>' }
    },
    DOMParser: class { parseFromString() { return { querySelector: () => freshMain, querySelectorAll: () => [] } } },
  }
  context.window = context
  vm.createContext(context)
  vm.runInContext(SOURCE, context)
  return { main, handlers, docHandlers, menus, document, sources, fetched, replaced }
}

const text = (init: Partial<FakeElement> = {}) => new FakeElement({ tagName: 'INPUT', type: 'text', ...init })
const flush = async () => { await vi.advanceTimersByTimeAsync(300) }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('board.js refresh', () => {
  it('fetches the page again and replaces the content when an event arrives', async () => {
    const s = setup()
    s.sources[0].onmessage?.()
    await flush()
    expect(s.fetched).toEqual(['http://localhost/p/demo/board'])
    expect(s.replaced).toHaveLength(1)
  })

  it('waits while a text field holds something that was typed and not sent, then refreshes once it is sent or cleared', async () => {
    const s = setup()
    const field = text({ value: 'half a sen', defaultValue: '' })
    s.main.kids['input, select, textarea'] = [field]
    s.sources[0].onmessage?.()
    await flush()
    expect(s.fetched).toEqual([])
    field.value = ''
    await vi.advanceTimersByTimeAsync(1600)
    expect(s.fetched).toHaveLength(1)
  })

  it('waits while a box is ticked and not sent', async () => {
    const s = setup()
    const box = text({ type: 'checkbox', checked: true, defaultChecked: false })
    s.main.kids['input, select, textarea'] = [box]
    s.sources[0].onmessage?.()
    await flush()
    expect(s.fetched).toEqual([])
  })

  it('waits while a menu has been changed and not sent, but not for a menu left alone', async () => {
    const s = setup()
    const left = new FakeElement({ tagName: 'SELECT', options: [{ selected: true, defaultSelected: false }, { selected: false, defaultSelected: false }] })
    s.main.kids['input, select, textarea'] = [left]
    s.sources[0].onmessage?.()
    await flush()
    expect(s.fetched).toHaveLength(1)
    const changed = new FakeElement({ tagName: 'SELECT', options: [{ selected: false, defaultSelected: true }, { selected: true, defaultSelected: false }] })
    s.main.kids['input, select, textarea'] = [changed]
    s.sources[0].onmessage?.()
    await flush()
    expect(s.fetched).toHaveLength(1)
  })

  it('waits while a field has the focus', async () => {
    const s = setup()
    s.document.activeElement = new FakeElement({ tagName: 'TEXTAREA' })
    s.sources[0].onmessage?.()
    await flush()
    expect(s.fetched).toEqual([])
  })

  it('leaves the page alone when the app answers with an error', async () => {
    const s = setup({ fetchOk: false })
    s.sources[0].onmessage?.()
    await flush()
    expect(s.fetched).toHaveLength(1)
    expect(s.replaced).toEqual([])
  })

  it('looks once when the stream comes back after a drop, and not when it first opens', async () => {
    const s = setup()
    s.sources[0].onopen?.()
    await flush()
    expect(s.fetched).toEqual([])
    s.sources[0].onerror?.()
    s.sources[0].onopen?.()
    await flush()
    expect(s.fetched).toHaveLength(1)
  })

  it('does not listen at all on a page that is not live', () => {
    expect(setup({ live: false }).sources).toEqual([])
    expect(setup().sources).toHaveLength(1)
  })
})

describe('board.js dragging', () => {
  function board() {
    const s = setup()
    const select = new FakeElement({ tagName: 'SELECT', value: 'open', options: [{ selected: true, defaultSelected: false }] })
    const form = new FakeElement({ tagName: 'FORM' })
    form.kids['select[name=status]'] = [select]
    const from = new FakeElement({ dataset: { stage: 'open' }, is: ['.board-column'] })
    const to = new FakeElement({ dataset: { stage: 'done' }, is: ['.board-column'] })
    const card = new FakeElement({ dataset: { id: 'T-1' }, draggable: true, is: ['.board-card'], parent: from })
    card.kids['form.board-card-move'] = [form]
    // A property that only some stages offer, as the real select does.
    Object.defineProperty(select, 'value', {
      get() { return this._v ?? 'open' },
      set(v: string) { this._v = ['open', 'done'].includes(v) ? v : this._v ?? 'open' },
    })
    const data: Record<string, string> = {}
    const dt = { effectAllowed: '', setData: (k: string, v: string) => { data[k] = v } }
    const start = () => s.handlers.dragstart({ target: card, dataTransfer: dt })
    const over = (column: FakeElement) => { const e = { target: column, prevented: false, preventDefault() { this.prevented = true } }; s.handlers.dragover(e); return e }
    const drop = (column: FakeElement) => s.handlers.drop({ target: column, preventDefault() {} })
    return { s, form, select, from, to, card, start, over, drop, data }
  }

  it('sends the card\'s own move form with the stage of the column it is dropped on', () => {
    const b = board()
    b.start()
    expect(b.data['text/plain']).toBe('T-1')
    expect(b.over(b.to).prevented).toBe(true)
    b.drop(b.to)
    expect(b.select.value).toBe('done')
    expect(b.form.submitted).toBe(1)
  })

  it('does nothing when a card is dropped on its own column', () => {
    const b = board()
    b.start()
    expect(b.over(b.from).prevented).toBe(false)
    b.drop(b.from)
    expect(b.form.submitted).toBe(0)
  })

  it('sends nothing for a column whose stage the form does not offer', () => {
    const b = board()
    b.start()
    b.drop(new FakeElement({ dataset: { stage: 'flying' }, is: ['.board-column'] }))
    expect(b.form.submitted).toBe(0)
  })

  it('does nothing for a drop when no card is being dragged, and after the drag has ended', () => {
    const b = board()
    b.drop(b.to)
    expect(b.form.submitted).toBe(0)
    b.start()
    b.s.handlers.dragend({})
    b.drop(b.to)
    expect(b.form.submitted).toBe(0)
  })

  it('does not refresh the page while a card is being dragged, and does once it is dropped', async () => {
    const b = board()
    b.start()
    b.s.sources[0].onmessage?.()
    await flush()
    expect(b.s.fetched).toEqual([])
    b.s.handlers.dragend({})
    await vi.advanceTimersByTimeAsync(1600)
    expect(b.s.fetched).toHaveLength(1)
  })
})

describe('board.js menus', () => {
  function menu() {
    const s = setup()
    const summary = new FakeElement({ tagName: 'SUMMARY' })
    const links = [new FakeElement({ tagName: 'A' }), new FakeElement({ tagName: 'A' }), new FakeElement({ tagName: 'A' })]
    const pop = new FakeElement({ tagName: 'DETAILS', is: ['details.pop'] })
    pop.kids.summary = [summary]
    pop.kids['a[href]'] = links
    for (const e of [summary, ...links]) e.parent = pop
    s.menus.push(pop)
    const key = (target: FakeElement, k: string) => {
      const e = { key: k, target, prevented: false, preventDefault() { this.prevented = true } }
      s.docHandlers.keydown(e)
      return e
    }
    return { s, pop, summary, links, key }
  }

  it('closes on Escape and gives the focus back to its button', () => {
    const m = menu()
    m.pop.open = true
    m.links[1].focus()
    expect(m.key(m.links[1], 'Escape').prevented).toBe(true)
    expect(m.pop.open).toBe(false)
    expect(focused).toBe(m.summary)
  })

  it('closes on a click outside it, and not on a click inside it', () => {
    const m = menu()
    m.pop.open = true
    m.s.docHandlers.click({ target: m.links[0] })
    expect(m.pop.open).toBe(true)
    m.s.docHandlers.click({ target: new FakeElement() })
    expect(m.pop.open).toBe(false)
  })

  it('moves between its links with the arrow keys, opening from the button', () => {
    const m = menu()
    m.key(m.summary, 'ArrowDown')
    expect(m.pop.open).toBe(true)
    expect(focused).toBe(m.links[0])
    m.key(m.links[0], 'ArrowDown')
    expect(focused).toBe(m.links[1])
    m.key(m.links[1], 'End')
    expect(focused).toBe(m.links[2])
    m.key(m.links[2], 'ArrowUp')
    expect(focused).toBe(m.links[1])
    m.key(m.links[1], 'Home')
    expect(focused).toBe(m.links[0])
    m.key(m.links[0], 'ArrowUp')
    expect(m.pop.open).toBe(false)
    expect(focused).toBe(m.summary)
  })

  it('closes when the focus moves out of it', () => {
    const m = menu()
    m.pop.open = true
    m.s.docHandlers.focusin({ target: new FakeElement() })
    expect(m.pop.open).toBe(false)
  })
})
