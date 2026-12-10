/**
 * Card movement 1. The card is laid out at its final size and place from the first frame. A strip of it, 44 px tall and as
 * wide as the command field, starts over that field, drops into the tile and opens. Only translate and clip-path move, so
 * the text keeps its size. Every part runs on one clock, so a refused card can take the same way back.
 */
export const TRIP_MS = 540
export const BACK_MS = 220
/** A card that is refused at once still gets this far, so it reads as sent and returned, not as a blink. */
export const TURN_MS = 300

const MOVE = 'cubic-bezier(.32,.72,0,1)'
const ENTER = 'cubic-bezier(.23,1,.32,1)'
const STRIP = 44
const at = (ms: number) => ms / TRIP_MS
const px = (...n: number[]) => n.map((v) => `${v.toFixed(2)}px`).join(' ')

export interface Trip { back(): void; end(): void }

/** `lift` holds the shadow and the movement, its first child is the card. `onArrive` is called in the tile, and again back in the field. */
export function depart(lift: HTMLElement, field: HTMLElement, onArrive: () => void): Trip {
  const card = lift.firstElementChild as HTMLElement
  const command = card.querySelector<HTMLElement>('[data-part="command"]')!
  const from = field.getBoundingClientRect(), to = card.getBoundingClientRect(), text = command.getBoundingClientRect()
  const input = field.querySelector('textarea')!, typed = input.getBoundingClientRect(), style = getComputedStyle(input)

  const side = Math.max(0, (to.width - from.width) / 2)
  const top = text.top - to.top - (STRIP - text.height) / 2
  const x = from.left + from.width / 2 - (to.left + to.width / 2), y = from.top - (to.top + top)
  // The strip's text starts exactly on the typed text.
  const inset = side + typed.left - from.left + parseFloat(style.paddingLeft) - (text.left - to.left)
  const rise = 1 + parseFloat(style.paddingTop) + (parseFloat(style.lineHeight) - STRIP) / 2

  const strip = `inset(${px(top, side, to.height - top - STRIP, side)} round 8px)`
  // A pale hairline keeps its edge where it passes the button, which is the same blue.
  const shade = (y: number, blur: number, alpha: number) => `drop-shadow(0 0 ${alpha && 1}px rgb(243 249 246 / ${alpha && 0.9})) drop-shadow(0 ${y}px ${blur}px rgb(11 46 58 / ${alpha}))`
  const run = (el: Element, frames: Keyframe[]) => el.animate(frames, { duration: TRIP_MS, fill: 'both' })

  const moves: Animation[] = [
    run(lift, [{ translate: px(x, y), easing: MOVE }, { translate: '0px 0px', offset: at(420) }, { translate: '0px 0px' }]),
    run(lift, [{ filter: shade(0, 0, 0) }, { filter: shade(8, 14, 0.28), offset: at(90) }, { filter: shade(8, 14, 0.28), offset: at(380) }, { filter: shade(0, 0, 0) }]),
    run(card, [{ clipPath: strip }, { clipPath: strip, offset: at(173), easing: ENTER }, { clipPath: 'inset(0px 0px 0px 0px round 14px)', offset: at(480) }, { clipPath: 'inset(0px 0px 0px 0px round 14px)' }]),
    run(command, [{ translate: px(inset, rise) }, { translate: px(inset, 0), offset: at(173), easing: ENTER }, { translate: '0px 0px', offset: at(480) }, { translate: '0px 0px' }]),
    ...[...card.querySelectorAll('[data-part="detail"]')].map((el) =>
      run(el, [{ opacity: 0 }, { opacity: 0, offset: at(280) }, { opacity: 1, offset: at(440) }, { opacity: 1 }])),
  ]
  // Paper gets covered. Another blue card would swallow this one, so it goes first.
  const under = lift.previousElementSibling
  if (under?.querySelector('.jc-live'))
    moves.push(run(under, [{ opacity: 1 }, { opacity: 1, offset: at(60) }, { opacity: 0, offset: at(180) }, { opacity: 0 }]))
  moves[0]!.onfinish = onArrive
  return {
    back() {
      const rate = -Math.min(TRIP_MS, Number(moves[0]!.currentTime)) / BACK_MS
      for (const move of moves) {
        move.playbackRate = rate
        move.play()
      }
    },
    end() { for (const move of moves) move.cancel() },
  }
}
