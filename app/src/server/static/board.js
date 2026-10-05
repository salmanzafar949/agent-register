// The one script the viewer sends. It does two things, and the pages work without either:
//
// 1. Live updates. It listens to the project's events stream and, when something
//    changes, fetches the page it is on again and puts the new content in place.
// 2. Dragging. A card on a board can be dragged to another column, which submits
//    the move form the card already has. The columns show where it can go.
//
// A refresh keeps the reader's place: the scroll position, the focused control, the
// move forms that were open, and it marks the cards that changed for a moment.
//
// It talks only to the app it came from, keeps nothing, and builds no HTML or code
// from text: new content is parsed as a document and its nodes are moved in.
(() => {
  'use strict'

  const main = document.querySelector('main')
  if (!main) return

  /** The card being dragged, if any. */
  let dragging = null

  // Whether a control holds something the reader has changed and not sent yet.
  function changed(field) {
    if (field.tagName === 'SELECT') {
      // A menu with no option marked in the page starts on its first one.
      const options = [...field.options]
      const first = options.findIndex((o) => o.defaultSelected)
      const start = first < 0 ? 0 : first
      return options.findIndex((o) => o.selected) !== start
    }
    if (field.type === 'checkbox' || field.type === 'radio') return field.checked !== field.defaultChecked
    if (field.type === 'hidden' || field.type === 'submit' || field.type === 'button') return false
    return field.value !== field.defaultValue
  }

  // True while replacing the page's content would take something from under the
  // reader: a drag, a field being used, or a change made and not yet sent.
  function busy() {
    if (dragging) return true
    const active = document.activeElement
    if (active && main.contains(active) && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)) return true
    for (const field of main.querySelectorAll('input, select, textarea')) {
      if (changed(field)) return true
    }
    return false
  }

  // Cards are made draggable here and not in the page, so that nothing drags without the script.
  function prepare() {
    for (const card of main.querySelectorAll('.board-card')) {
      if (card.querySelector('form.board-card-move')) card.draggable = true
    }
  }

  // What a card looked like: its column and its text. A card whose look changes is "fresh".
  function looks() {
    const seen = new Map()
    for (const card of main.querySelectorAll('.board-card')) {
      const column = card.closest('.board-column')
      seen.set(card.dataset.id, `${column ? column.dataset.stage : ''}|${card.textContent.replace(/\s+/g, ' ')}`)
    }
    return seen
  }

  // Where the reader is, before the content is replaced: scroll, focus, open move forms, card looks.
  function keep() {
    const active = document.activeElement
    let focus = null
    if (active && active !== document.body && main.contains(active)) {
      const owner = active.closest('[data-id]')
      focus = {
        id: owner ? owner.dataset.id : '',
        tag: active.tagName,
        name: active.getAttribute('name') || '',
        href: active.getAttribute('href') || '',
        id2: active.id,
      }
    }
    return {
      x: window.scrollX,
      y: window.scrollY,
      focus,
      open: [...main.querySelectorAll('details[open]')].map((d) => (d.closest('[data-id]') || {dataset: {}}).dataset.id).filter(Boolean),
      looks: looks(),
    }
  }

  function restore(place) {
    for (const id of place.open) {
      const card = [...main.querySelectorAll('[data-id]')].find((c) => c.dataset.id === id)
      const details = card && card.querySelector('details')
      if (details) details.open = true
    }
    const f = place.focus
    if (f) {
      const scope = f.id ? [...main.querySelectorAll('[data-id]')].find((c) => c.dataset.id === f.id) || main : main
      const target = [...scope.querySelectorAll(f.tag.toLowerCase())].find(
        (el) => (el.getAttribute('name') || '') === f.name && (el.getAttribute('href') || '') === f.href && (!f.id2 || el.id === f.id2),
      )
      if (target) target.focus({ preventScroll: true })
    }
    window.scrollTo(place.x, place.y)
    // Cards that are new or that changed show it for a moment, unless nothing was on the page before.
    if (place.looks.size > 0) {
      const now = looks()
      for (const card of main.querySelectorAll('.board-card')) {
        const before = place.looks.get(card.dataset.id)
        if (before !== now.get(card.dataset.id)) card.classList.add('is-fresh')
      }
      setTimeout(() => {
        for (const card of main.querySelectorAll('.is-fresh')) card.classList.remove('is-fresh')
      }, 2600)
    }
  }

  let timer = 0
  let fetching = false
  let again = false

  function refreshSoon(ms) {
    clearTimeout(timer)
    timer = setTimeout(refresh, ms)
  }

  async function refresh() {
    if (fetching) {
      again = true
      return
    }
    if (busy()) {
      refreshSoon(1500)
      return
    }
    fetching = true
    try {
      const res = await fetch(location.href, { headers: { Accept: 'text/html' }, cache: 'no-store' })
      if (!res.ok) return
      const fresh = new DOMParser().parseFromString(await res.text(), 'text/html').querySelector('main[data-live]')
      if (!fresh) return
      if (busy()) {
        again = true
        return
      }
      const place = keep()
      const nodes = []
      for (const node of fresh.childNodes) nodes.push(document.importNode(node, true))
      main.replaceChildren(...nodes)
      prepare()
      restore(place)
    } catch {
      // The app is not answering. The page stays as it is; the next event tries again.
    } finally {
      fetching = false
      if (again) {
        again = false
        refreshSoon(busy() ? 1500 : 250)
      }
    }
  }

  const events = document.body.dataset.events
  if (events && main.hasAttribute('data-live') && 'EventSource' in window) {
    const source = new EventSource(events)
    // Several events usually arrive together: one save can change several fields.
    source.onmessage = () => refreshSoon(250)
    // The browser reconnects by itself. Events may have been missed meanwhile, so look once.
    let lost = false
    source.onerror = () => {
      lost = true
    }
    source.onopen = () => {
      if (lost) refreshSoon(250)
      lost = false
    }
    addEventListener('pagehide', () => source.close())
  }

  const cardOf = (target) => (target instanceof Element ? target.closest('.board-card') : null)
  const columnOf = (target) => (target instanceof Element ? target.closest('.board-column') : null)

  function clearTargets() {
    for (const column of main.querySelectorAll('.board-column.is-drop-target')) column.classList.remove('is-drop-target')
  }

  main.addEventListener('dragstart', (event) => {
    const card = cardOf(event.target)
    if (!card || !card.draggable || !event.dataTransfer) return
    dragging = card
    card.classList.add('is-dragging')
    main.classList.add('is-dragging-card')
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', card.dataset.id || '')
  })

  main.addEventListener('dragover', (event) => {
    const column = columnOf(event.target)
    if (!dragging || !column) return
    // The card's own column is not a place to drop it.
    if (column === columnOf(dragging)) {
      clearTargets()
      return
    }
    event.preventDefault()
    if (!column.classList.contains('is-drop-target')) {
      clearTargets()
      column.classList.add('is-drop-target')
    }
  })

  main.addEventListener('drop', (event) => {
    const column = columnOf(event.target)
    const card = dragging
    if (!card || !column) return
    event.preventDefault()
    const from = columnOf(card)
    const form = card.querySelector('form.board-card-move')
    const select = form ? form.querySelector('select[name=status]') : null
    const stage = column.dataset.stage
    if (!form || !select || !stage || column === from) return
    select.value = stage
    // A stage the form does not offer leaves the select unchanged: nothing is sent.
    if (select.value !== stage) return
    form.submit()
  })

  main.addEventListener('dragend', () => {
    if (dragging) dragging.classList.remove('is-dragging')
    main.classList.remove('is-dragging-card')
    dragging = null
    clearTargets()
  })

  prepare()
})()
