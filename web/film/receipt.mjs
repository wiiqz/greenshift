// Prints the face of the receipt to receipt.png, from the recorded forecast and the page's own rule and fonts.
// usage: node film/receipt.mjs   (from web/, needs Chrome and playwright-core: PLAYWRIGHT=<path to playwright-core>)
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core')
const at = (p) => new URL(p, import.meta.url), font = (p) => `data:font/woff2;base64,${readFileSync(at(`../node_modules/@fontsource-variable/${p}`)).toString('base64')}`
const g = JSON.parse(readFileSync(at('../src/api/recorded-forecast.json'))).slots.map((s) => s.predicted_gco2_kwh)
const hour = (i) => (g[i] + g[i + 1] + g[i + 2] + g[i + 3]) / 4, from = Array.from({ length: 93 }, (_, i) => i).reduce((a, b) => (hour(b) < hour(a) ? b : a))
const clock = (q) => `${Math.floor(q / 4) % 12 || 12}:${String((q % 4) * 15).padStart(2, '0')} ${q < 48 ? 'AM' : 'PM'}`
const now = Math.round(hour(0)), then = Math.round(hour(from)), cut = Math.round((1 - hour(from) / hour(0)) * 100)
console.log({ from: clock(from), to: clock(from + 4), now, then, cut })
const bars = g.map((v, i) => `<i style="height:${((v / Math.max(...g)) * 100).toFixed(1)}%;${i >= from && i < from + 4 ? 'background:#ffdd00' : ''}"></i>`).join('')
const html = `<style>
@font-face { font-family: D; src: url(${font('red-hat-display/files/red-hat-display-latin-wght-normal.woff2')}); font-weight: 300 900 }
@font-face { font-family: T; src: url(${font('red-hat-text/files/red-hat-text-latin-wght-normal.woff2')}); font-weight: 300 700 }
@font-face { font-family: M; src: url(${font('red-hat-mono/files/red-hat-mono-latin-wght-normal.woff2')}); font-weight: 300 700 }
* { margin: 0; box-sizing: border-box } body { width: 410px; height: 670px; padding: 36px 32px 0; background: #fdfefd; color: #0b2e3a; font: 500 17px/24px M; letter-spacing: -.02em }
.row { display: flex; justify-content: space-between } .rule { margin: 15px 0; border-top: 2px dashed #0b2e3a88 }
.total { font: 600 40px/1 D; letter-spacing: -.03em } .total b { display: block; margin: 8px 0 4px -7px; font-size: 168px; line-height: .86; letter-spacing: -.06em; font-weight: 600 } sub { font-size: .7em; line-height: 0; vertical-align: -.2em }
.day { display: flex; align-items: flex-end; height: 84px; margin-top: 30px } .day i { flex: 1; margin-right: 1.1px; background: #0b2e3a }
.ends { margin-top: 6px; font-size: 14px }
</style><p class=row><span>WattWindow</span><span>Dec 10, 2026</span></p><p class=rule></p>
<p>python train.py</p><p class=row><span>Ran</span><span>${clock(from)} to ${clock(from + 4)}</span></p><p class=rule></p>
<p class=row><span>This hour</span><span>${then} g/kWh</span></p><p class=row><span>At midnight</span><span>${now} g/kWh</span></p><p class=rule></p>
<p class=total><b>${cut}%</b>less CO<sub>2</sub>e</p><div class=day>${bars}</div><p class="row ends"><span>Midnight</span><span>Noon</span><span>Midnight</span></p>`
const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage({ viewport: { width: 410, height: 670 }, deviceScaleFactor: 4 })
await p.setContent(html); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(400); await p.screenshot({ path: at('receipt.png').pathname }); process.exit(0)
