// The one script the viewer sends. It does two things, and the pages work without either:
//
// 1. Live updates. It listens to the project's events stream and, when something
//    changes, fetches the page it is on again and puts the new content in place.
// 2. Dragging. A card on a board can be dragged to another column, which submits
//    the move form the card already has.
//
// It talks only to the app it came from, keeps nothing, and builds no HTML or code
// from text: new content is parsed as a document and its nodes are moved in.
(() => {
  'use strict'

  const main = document.querySelector('main')
  if (!main) return

  /** The card being dragged, if any. */
  let dragging = null

  // True while replacing the page's content would take something from under the
  // reader: a drag, a field being used, or text typed and not yet sent.
  function busy() {
    if (dragging) return true
    const active = document.activeElement
    if (active && main.contains(active) && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)) return true
    for (const field of main.querySelectorAll('input[type=text], input[type=search], input:not([type]), textarea')) {
      if (field.value !== field.defaultValue) return true
    }
    return false
  }

  // Cards are made draggable here and not in the page, so that nothing drags without the script.
  function prepare() {
    for (const card of main.querySelectorAll('.board-card')) {
      if (card.querySelector('form.board-card-move')) card.draggable = true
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
      // A board that is scrolled sideways stays where it is.
      const board = main.querySelector('.board')
      const left = board ? board.scrollLeft : 0
      const nodes = []
      for (const node of fresh.childNodes) nodes.push(document.importNode(node, true))
      main.replaceChildren(...nodes)
      const now = main.querySelector('.board')
      if (now) now.scrollLeft = left
      prepare()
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
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', card.dataset.id || '')
  })

  main.addEventListener('dragover', (event) => {
    const column = columnOf(event.target)
    if (!dragging || !column) return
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
    dragging = null
    clearTargets()
  })

  prepare()
})()
