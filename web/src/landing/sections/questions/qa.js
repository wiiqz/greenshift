// Questions as a list and a pane (E61, studio-web templates/reading/qa.js, MIT). Each answer has its own address.
// From 760 px: the APG tabs pattern (vertical, automatic activation). Below: accordion buttons, several open at once.
// With JS off the markup is the page: a list of links, then every answer.
// Ours: the open question and its answer are one blue shape; .qa-mark is the part of it behind the question.
import { motion } from '../../lib/motion.js'

const OUT = 'cubic-bezier(0.19, 1, 0.22, 1)'
const arrow = (d) => `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="${d}"/></svg>`

export function questions(root, { wide = '(min-width: 760px)' } = {}) {
  const original = root.innerHTML
  const mq = matchMedia(wide)
  let ids = [], current = null, mode = ''

  const fromHash = () => { const id = location.hash.slice(1); return ids.includes(id) ? id : null }
  const write = (id) => history.replaceState(history.state, '', '#' + id)
  const $ = (id) => document.getElementById(id)

  function build() {
    root.innerHTML = original
    ids = [...root.querySelectorAll('.qa-item[id]')].map((s) => s.id)
    current = fromHash() || current || ids[0]
    mode = mq.matches ? 'pane' : 'accordion'
    root.classList.toggle('is-pane', mode === 'pane')
    root.classList.toggle('is-accordion', mode === 'accordion')
    if (mode === 'pane') buildPane(); else buildAccordion()
  }

  function buildPane() {
    const index = root.querySelector('.qa-index'), list = index.querySelector('ol')
    list.setAttribute('role', 'tablist'); list.setAttribute('aria-orientation', 'vertical'); list.setAttribute('aria-label', 'Questions')
    list.querySelectorAll('li').forEach((li) => {
      li.setAttribute('role', 'presentation')
      const a = li.querySelector('a'), id = a.hash.slice(1), tab = document.createElement('button')
      tab.type = 'button'; tab.id = `tab-${id}`; tab.className = 'qa-tab'; tab.dataset.id = id
      tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', id)
      tab.append(...a.childNodes); a.replaceWith(tab)
    })
    ids.forEach((id) => {
      const s = $(id)
      s.setAttribute('role', 'tabpanel'); s.setAttribute('aria-labelledby', `tab-${id}`); s.tabIndex = 0
      s.querySelector('h3').hidden = true                                        // the tab already names the panel
    })
    index.insertAdjacentHTML('afterbegin', '<span class="qa-mark" aria-hidden="true"></span>')
    root.querySelector('.qa-pane').insertAdjacentHTML('beforeend', `<div class="qa-steps">
      <button type="button" class="qa-step" data-step="-1" aria-label="Previous question">${arrow('M10 16.5V4M4.5 9.5 10 4l5.5 5.5')}</button>
      <button type="button" class="qa-step" data-step="1" aria-label="Next question">${arrow('M10 3.5V16M4.5 10.5 10 16l5.5-5.5')}</button>
      <span class="qa-pos num" aria-hidden="true"></span></div>`)
    select(current, { address: false, still: true })
  }

  function buildAccordion() {
    ids.forEach((id) => {
      const s = $(id), h = s.querySelector('h3'), btn = document.createElement('button')
      s.querySelector('.qa-a').id = `${id}-a`
      btn.type = 'button'; btn.className = 'qa-toggle'; btn.dataset.id = id
      btn.setAttribute('aria-controls', `${id}-a`)
      btn.append(...h.childNodes); h.append(btn)
      setOpen(id, id === current)
    })
  }

  function setOpen(id, open, move = false) {
    const s = $(id), a = s.querySelector('.qa-a')
    s.querySelector('.qa-toggle').setAttribute('aria-expanded', String(open))
    s.classList.toggle('is-open', open)
    a.getAnimations().forEach((x) => x.cancel())
    if (!move || motion.paused) { a.hidden = !open; return }
    a.hidden = false
    const shut = { height: '0px', opacity: 0 }, full = { height: `${a.scrollHeight}px`, opacity: 1 }
    const run = a.animate(open ? [shut, full] : [full, shut], { duration: open ? 320 : 200, easing: OUT })
    if (!open) run.onfinish = () => { a.hidden = true }
  }

  // the blue behind the open question runs into the pane; at the pane's foot its lower fillet has nothing to meet
  function place(still) {
    const mark = root.querySelector('.qa-mark'), tab = root.querySelector('.qa-tab[aria-selected="true"]')
    if (!mark || !tab) return
    const pane = root.querySelector('.qa-pane').getBoundingClientRect(), t = tab.getBoundingClientRect()
    mark.toggleAttribute('data-still', still)
    mark.toggleAttribute('data-foot', pane.bottom - t.bottom < 18)
    const y0 = Math.round(t.top), y1 = Math.round(t.bottom)                      // whole pixels, so no seam shows against the pane
    mark.style.height = `${y1 - y0}px`
    mark.style.transform = `translateY(${y0 - mark.parentElement.getBoundingClientRect().top}px)`
  }

  function select(id, { focus = false, address = true, still = false } = {}) {
    const before = ids.indexOf(current), i = ids.indexOf(id)
    current = id
    root.querySelectorAll('.qa-tab').forEach((t) => {
      const on = t.dataset.id === id
      t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1
      if (on && focus) t.focus()
    })
    ids.forEach((x) => { $(x).hidden = x !== id })
    root.querySelector('[data-step="-1"]').disabled = i === 0
    root.querySelector('[data-step="1"]').disabled = i === ids.length - 1
    root.querySelector('.qa-pos').textContent = `${i + 1} of ${ids.length}`
    place(still)
    if (!still && i !== before && !motion.paused) {
      $(id).querySelector('.qa-a').animate([{ opacity: 0, transform: `translateY(${i > before ? 18 : -18}px)` }, { opacity: 1, transform: 'none' }], { duration: 420, easing: OUT })
    }
    if (address) write(id)
  }

  root.addEventListener('click', (e) => {
    const tab = e.target.closest('.qa-tab'), step = e.target.closest('.qa-step'), toggle = e.target.closest('.qa-toggle')
    if (tab) select(tab.dataset.id)
    if (step) {
      select(ids[ids.indexOf(current) + +step.dataset.step])
      if (step.disabled) root.querySelector('.qa-step:not(:disabled)').focus()   // keep the keyboard's place at either end
    }
    if (toggle) {
      const open = toggle.getAttribute('aria-expanded') !== 'true'
      setOpen(toggle.dataset.id, open, true)
      if (open) { current = toggle.dataset.id; write(current) }
    }
  })
  // Arrow keys step only while focus is in the list: on the rest of the page ↑ ↓ still scroll.
  root.addEventListener('keydown', (e) => {
    if (!e.target.closest('.qa-tab') || e.altKey || e.ctrlKey || e.metaKey) return
    const i = ids.indexOf(current)
    const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: ids.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    select(ids[Math.max(0, Math.min(ids.length - 1, to))], { focus: true })
  })
  const show = () => (mode === 'pane' ? root : $(current)).scrollIntoView({ block: 'start', behavior: 'instant' })
  addEventListener('hashchange', () => {
    const id = fromHash(); if (!id) return
    if (mode === 'pane') select(id, { address: false }); else { current = id; setOpen(id, true) }
    show()
  })
  mq.addEventListener('change', build)
  new ResizeObserver(() => place(true)).observe(root)
  build()
  // a link to one answer: go there once the sections above have their final height
  if (fromHash()) { if (document.readyState === 'complete') requestAnimationFrame(show); else addEventListener('load', show, { once: true }) }
}
