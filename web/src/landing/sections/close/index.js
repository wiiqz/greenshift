import { baton, hold, travel, tween } from '../../lib/baton.js'
import { motion } from '../../lib/motion.js'
import { OPT, clamp, horizon } from './horizon.js'

export function mount(root) {
  const $ = (s) => root.querySelector(s)
  const stage = $('.close__stage'), copy = $('.close__copy'), foot = $('.close__foot'), title = $('.close__title'), or = $('.close__or'), go = $('.hk-roll')
  const sky = horizon($('.close__band'), $('.close__limb'))
  root.classList.add('is-drawn')
  copyCommand(root)
  const turn = rollCommand(root)

  // The words wait while the night passes over them: a pale copy above the horizon, the real ones in ink below it.
  const pale = [title, or].map((el) => {
    const c = el.cloneNode(true)
    c.removeAttribute('id'); c.setAttribute('aria-hidden', 'true'); c.classList.add('close__pale')
    el.after(c)
    return { c, el, left: 0, top: 0, w: 0 }
  })

  let live = false, shown = 0, last = 0, raf = 0, seen = false, goY = 0, footY = 0, width = 0, bar = 0
  const progress = () => { const r = root.getBoundingClientRect(); return clamp(-r.top / (r.height - stage.offsetHeight)) }
  const height = (p) => { const to = bar / stage.offsetHeight; return OPT.from + (to - OPT.from) * clamp((p - OPT.rise[0]) / (OPT.rise[1] - OPT.rise[0])) }

  function render(p) {
    const yc = height(p)
    sky.draw(yc)
    for (const t of pale) t.c.style.clipPath = sky.nightSide(yc, t.left, t.top, t.w)
    foot.toggleAttribute('data-on', sky.y(0.5, yc) * stage.offsetHeight < footY)
    const passed = sky.y(0.1, yc) * stage.offsetHeight < goY
    go.toggleAttribute('data-day', passed)
    if (passed) go.dataset.face = 'base'; else delete go.dataset.face             // pale on the night, blue on the day
    turn.ready(p >= OPT.rise[1])                                                  // the horizon has levelled
  }
  function frame(now) {
    raf = 0
    const target = progress(), dt = Math.min(0.1, (now - last) / 1000)
    last = now
    shown += (target - shown) * (1 - Math.exp(-dt / OPT.lag))
    if (Math.abs(target - shown) < 2e-4) shown = target
    render(shown)
    if (seen && shown !== target) raf = requestAnimationFrame(frame)
  }
  const wake = () => { if (live && seen && !raf) { last = performance.now(); raf = requestAnimationFrame(frame) } }

  function measure() {
    const s = stage.getBoundingClientRect(), at = go.getBoundingClientRect()
    goY = at.bottom - s.top + 10                                                 // the button turns blue before the light reaches it
    footY = foot.offsetTop
    for (const t of pale) { const r = t.el.getBoundingClientRect(); t.left = r.left - s.left; t.top = r.top - s.top; t.w = r.width }
  }

  // live: the held stage. Otherwise a still: the night with its words, then the curve, the light and the footer.
  function layout() {
    width = innerWidth
    bar = parseFloat(getComputedStyle(root).getPropertyValue('--bar')) || 0       // set by the nav; the light hangs from it
    cancelAnimationFrame(raf); raf = 0
    const held = live && root.getBoundingClientRect().top < 0
    root.style.setProperty('--hold', `${OPT.holdVh}vh`)
    root.classList.add('is-live')
    root.style.setProperty('--foot', `${foot.offsetHeight}px`)
    const room = copy.offsetTop + copy.offsetHeight <= foot.offsetTop && copy.scrollHeight <= copy.clientHeight + 1
    live = room && !motion.paused
    root.classList.toggle('is-live', live)
    sky.size({ still: !live })
    if (live) { measure(); shown = progress(); render(shown) } else {
      for (const t of pale) t.c.style.clipPath = ''
      go.removeAttribute('data-day'); delete go.dataset.face; turn.ready(true)
      sky.draw(0.2)
      if (held) scrollTo({ top: scrollY + root.getBoundingClientRect().top, behavior: 'instant' })   // paused mid-way: keep the words on screen
    }
    read()
  }

  // the bar takes the section's tone: night until the horizon has levelled out against it
  function read() {
    const r = root.getBoundingClientRect()
    const edge = live ? Math.max(r.top, 0) + sky.y(0.5, height(progress())) * stage.offsetHeight : r.top + copy.offsetHeight
    root.dataset.tone = edge > bar + 2 ? 'dark' : 'light'
  }

  addEventListener('scroll', () => { if (seen) { read(); wake() } }, { passive: true })
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) { read(); wake() } }).observe(root)
  let was = innerHeight
  addEventListener('resize', () => {
    const bars = matchMedia('(pointer: coarse)').matches && innerWidth === width && Math.abs(innerHeight - was) < 120
    if (!bars) { was = innerHeight; layout() }                                   // a phone's address bar changes nothing here
  })
  // a footer link reached by keyboard while the night still covers it: go to the day
  foot.addEventListener('focusin', () => { if (live && !foot.hasAttribute('data-on')) scrollTo({ top: scrollY + root.getBoundingClientRect().bottom - innerHeight, behavior: 'instant' }) })
  motion.subscribe(layout)
  document.fonts.ready.then(layout)
}

// Any command can wait: the last part rolls to another one and back, once. Copy takes what is on screen, because a hand or
// the keyboard on this line stops the roll first.
function rollCommand(root) {
  const slot = root.querySelector('[data-command]'), first = slot.textContent
  return baton.join(root, {
    wait: 2000, ready: false, hover: root.querySelector('.close__cmd'),
    async play(signal) {
      let now = first
      signal.addEventListener('abort', () => { slot.textContent = signal.reason === 'touch' ? now : first })
      const roll = async (to) => {
        slot.innerHTML = `<b>${now}</b><b>${to}</b>`; now = to
        await tween(620, (t) => { for (const line of slot.children) line.style.transform = `translateY(${-100 * travel(t)}%)` }, signal)
        slot.textContent = to
      }
      await roll('python -m pytest -q')
      await hold(3200, signal)
      await roll(first)
    },
  })
}

function copyCommand(root) {
  const button = root.querySelector('.close__copybtn'), code = root.querySelector('.close__cmd code'), status = root.querySelector('[role="status"]')
  let timer = 0
  const say = (label, message) => {
    button.textContent = label; status.textContent = message
    clearTimeout(timer); timer = setTimeout(() => { button.textContent = 'Copy'; status.textContent = '' }, 2400)
  }
  button.hidden = false
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent.trim())
      say('Copied', 'Copied')
    } catch {
      getSelection().selectAllChildren(code)
      say('Selected', 'Could not copy. The command is selected.')
    }
  })
}
