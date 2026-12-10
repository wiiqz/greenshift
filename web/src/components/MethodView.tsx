import { Check, Copy } from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react'
import type { Section } from '../report'
import { still } from './ui'
import './impact/impact.css'

/** The typeface has no subscript two, so draw it. Numbers keep their unit on the same line. */
const typeset = (text: string) =>
  text.replace(/(\d) (?=(AM|PM|g|hours)\b)/g, '$1\u00a0').split('CO₂e').flatMap((part, i) => (i === 0 ? [part] : [<span key={i}>CO<sub>2</sub>e</span>, part]))

export function MethodView({ sections, report }: { sections: Section[]; report: () => string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const text = useRef<HTMLElement>(null)
  const [current, pick] = useReading(text)

  useEffect(() => {
    if (state === 'idle') return
    const timer = setTimeout(() => setState('idle'), 2500)
    return () => clearTimeout(timer)
  }, [state])

  async function copy() {
    try {
      await navigator.clipboard.writeText(report())
      setState('copied')
    } catch {
      setState('failed')
    }
  }

  /** Buttons, because the address after # already says which view is open. */
  function open(i: number, e: MouseEvent) {
    const heading = text.current!.querySelectorAll('h2')[i]!
    const byKeyboard = e.detail === 0
    heading.focus({ preventScroll: true })
    heading.parentElement!.scrollIntoView({ behavior: byKeyboard || still() ? 'instant' : 'smooth' })
    pick(i)
  }

  return (
    <div className="method">
      <aside className="tile method-aside">
        <button type="button" className="btn-primary min-h-11 w-full" onClick={copy}>
          {state === 'copied' ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
          {state === 'copied' ? 'Copied' : 'Copy for Devpost'}
        </button>
        <p role="status" className="mt-2 text-label text-mute">
          {state === 'failed' ? 'The browser blocked copying. Select the text on this page instead.' : 'Copies this page as Markdown, with the current numbers.'}
        </p>
        <nav aria-label="Sections" className="method-list">
          {sections.map((s, i) => (
            <button key={s.title} type="button" aria-current={i === current || undefined} onClick={(e) => open(i, e)}>{s.title}</button>
          ))}
        </nav>
      </aside>
      <article ref={text} className="tile method-text num">
        {sections.map((s) => (
          <section key={s.title}>
            <h2 tabIndex={-1}>{s.title}</h2>
            {s.body.map((p) => <p key={p}>{typeset(p)}</p>)}
          </section>
        ))}
      </article>
    </div>
  )
}

/** Which section is being read: the last one to pass a line near the top. The line moves down as the page runs out, so the
 *  short sections at the end get their turn. */
function useReading(text: RefObject<HTMLElement>) {
  const [current, setCurrent] = useState(0)
  const quietUntil = useRef(0)
  useEffect(() => {
    const onScroll = () => {
      if (performance.now() < quietUntil.current) return
      const left = document.documentElement.scrollHeight - innerHeight - scrollY
      const line = Math.max(160, innerHeight - left)
      setCurrent(Math.max(0, [...text.current!.children].findLastIndex((s) => s.getBoundingClientRect().top < line)))
    }
    addEventListener('scroll', onScroll, { passive: true })
    return () => removeEventListener('scroll', onScroll)
  }, [text])
  /** A picked section stays marked while the page scrolls to it, even when the page ends before it reaches the top. */
  const pick = (i: number) => {
    quietUntil.current = performance.now() + 1000
    setCurrent(i)
  }
  return [current, pick] as const
}
