// From studio-web templates/arrow-list (P2-3, MIT): an arrow walks to the active word on a critically damped spring (9/s),
// the word's letters slide right to make room, the last letter first, and the other words fade by distance.
// Ours is not pinned to the scroll: go(i) sets the word, and a press on a word calls onPick(i). go(-1) is "none yet".
// Where the words sit side by side (phones), the same arrow is the switch's thumb and the letters stay put.

const SPRING = 9, LEAD = 0.2   // LEAD: how far behind the last letter the first one starts
const FADE = (d) => Math.max(0.58, 1 - 0.32 * d)   // .58 keeps 3.7:1 on the page ground; the template goes down to .1
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))

export function arrowList(root, { onPick }) {
  const arrow = root.querySelector('.al-arrow'), picks = [...root.querySelectorAll('.al-pick')], items = picks.map((b) => b.closest('li'))
  const letters = picks.map((b) => {
    const name = b.querySelector('.al-name'), word = name.textContent
    name.innerHTML = `<span class="sr">${word}</span>` + [...word].map((c) => `<span class="al-letter" aria-hidden="true">${c}</span>`).join('')
    return [...name.querySelectorAll('.al-letter')]
  })

  let spots = [], room = 0, inline = false, on = picks.length - 1, came = on, place = on, pace = 0, raf = 0, last = 0
  const at = (key) => { const i = clamp(Math.floor(place), 0, picks.length - 1), j = Math.min(picks.length - 1, i + 1); return spots[i][key] + (spots[j][key] - spots[i][key]) * clamp(place - i, 0, 1) }
  function measure() {
    spots = items.map((li) => ({ x: li.offsetLeft, y: li.offsetTop }))
    inline = spots[0].y === spots[1].y; room = inline ? 0 : arrow.offsetWidth
    draw()
  }
  function draw() {
    items.forEach((li, i) => {
      const d = Math.abs(i - place), c = Math.max(0, 1 - d), ls = letters[i], u = ls.length - 1
      li.style.opacity = inline ? '' : FADE(d).toFixed(3)
      li.style.setProperty('--on', inline ? smooth(2.5 * c - 0.75).toFixed(3) : 0)   // under the thumb the text turns light as it arrives
      ls.forEach((l, j) => { const x = room * smooth(c * (1 + LEAD) - (LEAD * (u - j)) / u); l.style.transform = x > 0.05 ? `translateX(${x.toFixed(2)}px)` : '' })
    })
    // between two words it steps back to the left, then comes in and pushes the new one over
    const back = smooth(2 * Math.min(Math.abs(place - came), Math.abs(place - on))), here = smooth(1 + place)
    arrow.style.opacity = here.toFixed(3)
    arrow.style.transform = `translate(${(at('x') - room * Math.max(0.6 * back, 1 - here)).toFixed(2)}px, ${at('y').toFixed(2)}px)`
  }
  function tick(now) {
    raf = 0
    const dt = Math.min(0.1, last ? (now - last) / 1000 : 1 / 60), r = place - on, i = pace + SPRING * r, e = Math.exp(-SPRING * dt)
    last = now; place = on + (r + i * dt) * e; pace = (pace - SPRING * i * dt) * e
    if (Math.abs(place - on) < 1e-3 && Math.abs(pace) < 1e-2) { place = on; pace = 0; last = 0 } else raf = requestAnimationFrame(tick)
    draw()
  }
  picks.forEach((b, i) => b.addEventListener('click', () => onPick(i)))
  measure(); new ResizeObserver(measure).observe(root)

  return {
    go(i, jump) {
      came = place; on = i; picks.forEach((b, j) => { b.ariaPressed = String(j === i) })
      if (jump) { cancelAnimationFrame(raf); raf = 0; last = 0; place = on; pace = 0; draw() }
      else if (!raf) raf = requestAnimationFrame(tick)
    },
  }
}
