// writes ramp.json for scene.py: the colours and range the live chart uses (sections/year/index.js)
import { readFileSync, writeFileSync } from 'node:fs'
import { buildRamp } from '../src/landing/lib/ramp.js'
const here = new URL('.', import.meta.url), css = readFileSync(new URL('../src/tokens.css', here), 'utf8') + readFileSync(new URL('../src/landing/base.css', here), 'utf8')
const token = (n) => { const v = css.match(new RegExp(`${n}:\\s*([^;]+);`))[1].trim(); return v.startsWith('var(') ? token(v.slice(4, -1)) : v }
const year = JSON.parse(readFileSync(new URL('../src/landing/data/year.json', here))), g = year.days.flat().filter((v) => v !== null).sort((a, b) => a - b)
const lut = buildRamp([[0, token('--color-sunken')], [0.3, token('--sky')], [0.62, token('--color-slot-late')], [0.82, token('--color-base')], [1, token('--night')]])
const tones = Array.from({ length: 256 }, (_, i) => { const k = Math.round((0.2 + 0.8 * i / 255) * 255) * 4; return '#' + [0, 1, 2].map((c) => Math.round(lut[k + c]).toString(16).padStart(2, '0')).join('') })
writeFileSync(new URL('ramp.json', here), JSON.stringify({ lo: g[Math.floor(g.length * 0.02)], hi: g[Math.floor(g.length * 0.98)], tones }))
