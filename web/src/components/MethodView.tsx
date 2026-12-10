import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import type { Section } from '../report'

/** The typeface has no subscript two, so draw it. */
const withSubscripts = (text: string) =>
  text.split('CO₂e').flatMap((part, i) => (i === 0 ? [part] : [<span key={i}>CO<sub>2</sub>e</span>, part]))

export function MethodView({ sections, report }: { sections: Section[]; report: () => string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  async function copy() {
    try {
      await navigator.clipboard.writeText(report())
      setState('copied')
    } catch {
      setState('failed')
    }
    setTimeout(() => setState('idle'), 2500)
  }
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" onClick={copy}>
          {state === 'copied' ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
          {state === 'copied' ? 'Copied' : 'Copy for Devpost'}
        </button>
        <p role="status" className="text-mute">
          {state === 'failed' ? 'The browser blocked copying. Select the text below instead.' : 'Copies this page as Markdown, with the current numbers.'}
        </p>
      </div>
      <div className="mt-8 divide-y divide-rule border-t border-rule">
        {sections.map((s) => (
          <section key={s.title} className="grid gap-x-8 gap-y-2 py-6 lg:grid-cols-[13rem_1fr]">
            <h2 className="text-title font-semibold">{s.title}</h2>
            <div className="num max-w-[68ch] space-y-3 text-prose">
              {s.body.map((p) => <p key={p}>{withSubscripts(p)}</p>)}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
