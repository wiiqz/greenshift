// Each section folder holds section.html (its markup), section.css and index.js with mount(root).
import { mount as hero } from './sections/hero/index.js'

const sections = { hero }
for (const [name, mount] of Object.entries(sections)) {
  const root = document.querySelector(`[data-section="${name}"]`)
  if (!root) continue
  try { mount(root) } catch (error) { console.error(`Section "${name}" failed to start`, error) }
}
