import { motion } from '../../lib/motion.js'

// I7-B9, after the statement on jitter.video (studio-web replicas/I7-B9). Scrubbed straight to the scroll, no smoothing:
// 0 when the block's top is 60 px inside the bottom of the screen, 1 when its centre is at the screen's centre.
const DUR = 0.25          // each word's turn, in steps of one word
const START_INSET = 60

const out1 = (x) => 1 - (1 - x) * (1 - x)
const clamp = (x) => Math.max(0, Math.min(1, x))

export function mount(root) {
  const el = root.querySelector('[data-element="I7-B9"]')

  // each word gets a span; the spaces stay text, so the paragraph reads and copies the same
  const words = []
  const frag = document.createDocumentFragment()
  for (const part of el.textContent.split(/([ \n]+)/)) {
    if (!part.trim()) { frag.append(part); continue }
    const span = Object.assign(document.createElement('span'), { className: 'w', textContent: part })
    frag.append(span); words.push(span)
  }
  el.replaceChildren(frag)

  const inked = words.map(() => -1)
  const render = (p) => {
    const at = p * (words.length - 1 + DUR)
    words.forEach((word, i) => {
      const k = Math.round(out1(clamp((at - i) / DUR)) * 100)
      if (k === inked[i]) return
      inked[i] = k
      word.style.color = `color-mix(in oklab, var(--color-ink) ${k}%, var(--pale))`
    })
  }
  const progress = () => {
    const box = el.getBoundingClientRect()
    const start = innerHeight - START_INSET, end = innerHeight / 2 - box.height / 2
    return clamp((start - box.top) / (start - end))
  }

  let raf = 0
  const update = () => { raf = 0; render(motion.paused ? 1 : progress()) }
  const kick = () => { raf ||= requestAnimationFrame(update) }
  addEventListener('scroll', kick, { passive: true })
  addEventListener('resize', kick)
  motion.subscribe(update)
  document.fonts.ready.then(update)
}
