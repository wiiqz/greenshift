// Each section folder holds section.html (its markup), section.css (linked through sections.css) and index.js with mount(root).
import { mount as nav } from './sections/nav/index.js'
import { mount as hero } from './sections/hero/index.js'
import { mount as statement } from './sections/statement/index.js'
import { mount as year } from './sections/year/index.js'
import { mount as tryIt } from './sections/try/index.js'
import { mount as job } from './sections/job/index.js'
import { mount as results } from './sections/results/index.js'
import { mount as lab } from './sections/lab/index.js'
import { mount as questions } from './sections/questions/index.js'
import { mount as close } from './sections/close/index.js'

const sections = { nav, hero, statement, year, try: tryIt, job, results, lab, questions, close }
for (const [name, mount] of Object.entries(sections)) {
  const root = document.querySelector(`[data-section="${name}"], [data-nav="${name}"]`) ?? (name === 'nav' ? document.querySelector('[data-element="MO-06"]') : null)
  if (!root) { console.error(`Section "${name}" is missing from the page`); continue }
  try { mount(root) } catch (error) { console.error(`Section "${name}" failed to start`, error) }
}
