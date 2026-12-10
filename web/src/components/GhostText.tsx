/**
 * Ghost text (studio-web handfeel `ghost-text`). Changed: typed, no sound, markup drawn by React, and the suggestions are
 * the app's own presets and the commands already run.
 *
 * A real <textarea> with the rest of the command waiting in grey after the caret. The grey words live in a mirror laid
 * exactly over the field; its typed part is transparent. Tab takes all of it, the right arrow takes one word, pressing a
 * grey word takes it up to there, Esc sends it away until you type again. Tab is only taken while a suggestion shows.
 */
import { useEffect, useId, useRef, type RefObject } from 'react'
import { still } from './ui'

const PAUSE_MS = 250
const STREAM_MS = 45

const tokens = (s: string) => s.match(/\s*\S+\s*/g) ?? []
const escape = (s: string) => s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'))

function attach(field: HTMLTextAreaElement, mirror: HTMLElement, hint: HTMLElement, live: HTMLElement, suggest: (text: string) => string) {
  let rest = '', shown = 0, pause = 0, stream = 0, dismissed = false, accepting = false, drawn = false, last = field.value

  const atEnd = () => field.selectionStart === field.value.length && field.selectionEnd === field.value.length
  const showing = () => rest !== '' && shown > 0 && document.activeElement === field && atEnd()

  // Words from index `from` on have just arrived and fade in; the others stay as they are.
  function render(from = Infinity) {
    drawn = showing()
    const all = tokens(rest), visible = drawn ? all.slice(0, shown) : []
    mirror.innerHTML = `<span>${escape(field.value)}</span>${visible.map((t, i) =>
      `<span class="gt-word" data-i="${i}"${i >= from ? ' data-in' : ''}>${escape(t)}</span>`).join('')}${
      visible.length && shown >= all.length ? `<kbd class="gt-tab"${from < Infinity ? ' data-in' : ''}></kbd>` : ''}​`
    hint.textContent = visible.length ? 'Suggestion available, Tab to accept.' : ''
  }
  function streamIn() {
    clearTimeout(stream)
    const all = tokens(rest)
    const arrived = () => { live.textContent = `Suggestion: ${rest.trim()}` }
    if (still()) { shown = all.length; render(0); return arrived() }
    const step = () => {
      shown++
      render(shown - 1)
      if (shown < all.length) stream = window.setTimeout(step, STREAM_MS)
      else arrived()
    }
    step()
  }
  function clear() {
    clearTimeout(pause)
    clearTimeout(stream)
    rest = ''
    shown = 0
    live.textContent = ''
  }
  function schedule() {
    clearTimeout(pause)
    if (dismissed) return
    pause = window.setTimeout(() => {
      if (document.activeElement !== field || !atEnd()) return
      rest = suggest(field.value)
      shown = 0
      if (rest) streamIn()
      else render()
    }, PAUSE_MS)
  }

  function input() {
    if (accepting) return
    const text = field.value
    dismissed = false
    // Typing the same letters as the suggestion types through it: the grey gets shorter, nothing streams again.
    const through = rest && text.length === last.length + 1 && text.startsWith(last) && rest[0] === text.at(-1) && shown >= tokens(rest).length
    last = text
    if (through && rest.length > 1) {
      rest = rest.slice(1)
      shown = tokens(rest).length
      return render()
    }
    clear()
    render()
    schedule()
  }
  function accept(count: number) {
    const all = tokens(rest), part = all.slice(0, count).join('')
    if (!part) return
    clearTimeout(stream)
    field.focus()
    const length = field.value.length
    field.setSelectionRange(length, length)
    // insertText keeps the field's own undo, so Cmd or Ctrl+Z takes the words back.
    accepting = true
    if (!document.execCommand('insertText', false, part) || field.value.length === length) {
      field.setRangeText(part, length, length, 'end')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
    accepting = false
    last = field.value
    rest = all.slice(count).join('')
    shown = tokens(rest).length
    if (!rest) clear()
    render()
    live.textContent = `Added: ${part.trim()}`
  }
  function key(e: KeyboardEvent) {
    if (e.isComposing || !showing()) return
    const plain = !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey
    if (e.key === 'Tab' && plain) { e.preventDefault(); accept(Infinity) }
    else if (e.key === 'ArrowRight' && plain) { e.preventDefault(); accept(1) }
    else if (e.key === 'Escape') {
      clear()
      dismissed = true
      render()
      live.textContent = 'Suggestion dismissed.'
    }
  }
  // On click, not on touch-down: a scroll that starts on a grey word takes nothing.
  function press(e: MouseEvent) {
    const word = (e.target as Element).closest<HTMLElement>('.gt-word, .gt-tab')
    if (word) accept(word.dataset.i ? Number(word.dataset.i) + 1 : Infinity)
  }
  const keepFocus = (e: MouseEvent) => e.preventDefault()
  const caret = () => { if (showing() !== drawn) render() } // the caret left the end, or came back
  const leave = () => { clear(); render() }

  field.addEventListener('input', input)
  field.addEventListener('keydown', key)
  field.addEventListener('keyup', caret)
  field.addEventListener('click', caret)
  field.addEventListener('focus', schedule)
  field.addEventListener('blur', leave)
  mirror.addEventListener('mousedown', keepFocus)
  mirror.addEventListener('click', press)
  render()

  return {
    /** The value changed from outside, such as by a preset button. */
    sync() {
      if (accepting || field.value === last) return
      last = field.value
      dismissed = false
      clear()
      render()
    },
    destroy() {
      clear()
      field.removeEventListener('input', input)
      field.removeEventListener('keydown', key)
      field.removeEventListener('keyup', caret)
      field.removeEventListener('click', caret)
      field.removeEventListener('focus', schedule)
      field.removeEventListener('blur', leave)
      mirror.removeEventListener('mousedown', keepFocus)
      mirror.removeEventListener('click', press)
      mirror.textContent = ''
    },
  }
}

export function GhostText({ id, box, away, value, onChange, from, invalid, describedBy }: {
  id: string
  /** The bordered box round the field. */
  box: RefObject<HTMLElement>
  /** The text has left as a card: the field looks empty until that card has landed. */
  away: boolean
  value: string
  onChange: (value: string) => void
  /** Commands to complete from, best first. */
  from: string[]
  invalid: boolean
  describedBy: string
}) {
  const hintId = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const mirror = useRef<HTMLDivElement>(null)
  const hint = useRef<HTMLParagraphElement>(null)
  const live = useRef<HTMLParagraphElement>(null)
  const control = useRef<ReturnType<typeof attach> | null>(null)
  const commands = useRef(from)
  commands.current = from

  useEffect(() => {
    control.current = attach(field.current!, mirror.current!, hint.current!, live.current!, (text) =>
      commands.current.find((c) => c.startsWith(text) && c.length > text.length)?.slice(text.length) ?? '')
    return () => { control.current?.destroy(); control.current = null }
  }, [])
  useEffect(() => control.current?.sync(), [value])

  return (
    <>
      <div ref={box as RefObject<HTMLDivElement>} data-element="ghost-text" data-away={away || undefined} data-invalid={invalid || undefined} className="gt">
        <textarea ref={field} id={id} rows={1} spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)}
          className="gt-field" aria-invalid={invalid} aria-describedby={`${describedBy} ${hintId}`} />
        <div ref={mirror} aria-hidden className="gt-mirror" />
      </div>
      <p ref={hint} id={hintId} className="sr-only" />
      <p ref={live} aria-live="polite" className="sr-only" />
    </>
  )
}
