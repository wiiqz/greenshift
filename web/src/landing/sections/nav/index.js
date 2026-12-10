import './page-transition.js'
import '../../lib/motion.js'   // binds the motion switch (#motion)

// A section's own ground, when it is one flat colour that agrees with its tone; otherwise the tone's default from the CSS.
function groundOf(section, tone) {
  const rgb = section && getComputedStyle(section).backgroundColor.match(/^rgb\((\d+), (\d+), (\d+)\)$/)
  if (!rgb) return ''
  const bright = rgb[1] * 0.3 + rgb[2] * 0.59 + rgb[3] * 0.11 > 150
  return bright === (tone === 'light') ? rgb[0] : ''
}

export function mount(root) {
  const sections = [...document.querySelectorAll('[data-section]')].filter((el) => el !== root)
  const links = [...root.querySelectorAll('.nav__link')]
  const button = root.querySelector('.nav__menu'), sheet = root.querySelector('.nav__sheet')
  const phone = matchMedia('(max-width: 59.99em)')
  const style = (name, value) => (value ? root.style.setProperty(name, value) : root.style.removeProperty(name))
  let open = false, held = false, raf = 0

  // ---- tone of the section under the bar, and the link of the section being read
  function read() {
    raf = 0
    const bar = root.offsetHeight
    const boxes = sections.map((el) => ({ el, box: el.getBoundingClientRect() }))
    const at = (y) => boxes.findLast(({ box }) => box.top <= y && box.bottom > y)
    const over = at(1), under = at(bar - 1), reading = at(innerHeight * 0.4)
    const tone = over?.el.dataset.tone ?? 'light', next = under?.el.dataset.tone ?? 'light'
    const ground = groundOf(over?.el, tone), ground2 = groundOf(under?.el, next)
    const cut = !held && over !== under && (tone !== next || ground !== ground2)

    root.dataset.tone = held ? 'dark' : tone
    style('--under', held ? '' : ground)
    style('--under-2', cut ? ground2 : '')
    style('--seam', cut ? `${under ? under.box.top : over.box.bottom}px` : '')
    if (cut) root.dataset.next = next; else delete root.dataset.next
    root.toggleAttribute('data-top', scrollY < 8)
    for (const link of links) {
      if (reading && link.hash === `#${reading.el.id}`) link.setAttribute('aria-current', 'location')
      else link.removeAttribute('aria-current')
    }
  }
  const schedule = () => { raf ||= requestAnimationFrame(read) }
  addEventListener('scroll', schedule, { passive: true })
  addEventListener('resize', schedule)
  new ResizeObserver(schedule).observe(document.body)
  read()

  // ---- phone menu: everything outside the bar is inert while it is open
  const outside = []
  for (let el = root; el !== document.body; el = el.parentElement) outside.push(...[...el.parentElement.children].filter((c) => c !== el))

  function toggle(next) {
    if (next === open) return
    open = next
    root.toggleAttribute('data-open', open)
    button.setAttribute('aria-expanded', open)
    const [menu, close] = button.querySelectorAll('.nav__roll span')
    menu.ariaHidden = open ? 'true' : null
    close.ariaHidden = open ? null : 'true'
    for (const el of outside) el.inert = open
    if (open) { held = true; sheet.scrollTop = 0; read() }
    else setTimeout(() => { if (!open) { held = false; read() } }, 260)   // the bar stays dark until the sheet has left it
  }
  button.addEventListener('click', () => toggle(!open))
  root.querySelector('.nav__scrim').addEventListener('click', () => { toggle(false); button.focus() })
  for (const link of links) link.addEventListener('click', () => toggle(false))
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { toggle(false); button.focus() } })
  phone.addEventListener('change', () => toggle(false))
  addEventListener('pageshow', (e) => { if (e.persisted) toggle(false) })

  // ---- on the landing page itself the wordmark goes back to the top instead of loading the page again
  root.querySelector('.nav__mark').addEventListener('click', (e) => {
    if (e.currentTarget.pathname !== location.pathname || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    toggle(false)
    history.replaceState(null, '', location.pathname)
    scrollTo({ top: 0 })
  })
}
