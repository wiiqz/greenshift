// Horizon that flattens (I6-A2, studio-web templates/replicas/I6-A2): a night section ends in a curved horizon with a thin
// pale rim and a band of light under it. As it rises its curve flattens (the sagitta shrinks with its height), so progress
// is carried by curvature as well as position. The band keeps its depth and the rim its width: nothing is flown through.
// Ours: the light runs white, sky and back to the page, the sun is one narrow yellow band, and it is seen through the
// hero's slats.
import { buildRamp, hexToRgb, oklabToRgb, rgbToHex, rgbToOklab } from '../../lib/ramp.js'

export const OPT = {
  holdVh: 260,            // scroll length of the held stage
  rise: [0.18, 0.9],      // progress over which the horizon goes from below the screen to the top
  from: 1.04,             // its height at the centre to begin with (share of the screen); it ends at the bar's lower edge
  sag: 0.12,              // sagitta = sag x height: curved low down, flat at the top
  bandBase: 0.30,         // band depth at the screen edges (screen heights)...
  bandPeak: 0.32,         // ...plus this much at the sun...
  bandWidth: 0.33,        // ...over a bell this wide (share of the width)
  sun: 0.66,              // where the sun is (share of the width)
  sunFrom: 0.016, sunDepth: 0.042, sunWidth: 0.17,  // the yellow: gap under the rim, depth at the sun, how far it tapers
  fadeFrom: 0.5, tail: 1.35,                       // the band's foot melts into the page
  dither: 1.5,            // static ordered dither, in 8-bit levels
  rimPx: 1.6, haloPx: 14,
  slats: 48,
  lag: 0.16,              // s, scrub smoothing
  refAspect: 1.59, portraitWiden: 0.55,
}

const LIP = 12, STRIP = 3      // px of light tucked under the rim, and the width of a shifted column
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const smooth = (t) => t * t * t * (t * (t * 6 - 15) + 10)
const BAYER = [0,32,8,40,2,34,10,42,48,16,56,24,50,18,58,26,12,44,4,36,14,46,6,38,60,28,52,20,62,30,54,22,
  3,35,11,43,1,33,9,41,51,19,59,27,49,17,57,25,15,47,7,39,13,45,5,37,63,31,55,23,61,29,53,21].map((v) => (v + 0.5) / 64 - 0.5)

export function horizon(band, limb) {
  const css = getComputedStyle(document.documentElement), token = (n) => css.getPropertyValue(n).trim()
  const mix = (a, b, t) => { const A = rgbToOklab(hexToRgb(a)), B = rgbToOklab(hexToRgb(b)); return rgbToHex(oklabToRgb(A.map((v, i) => v + (B[i] - v) * t))) }
  const night = token('--night'), page = token('--color-ground'), sky = token('--sky')
  const lut = buildRamp([[0, token('--color-surface')], [0.16, page], [0.36, mix(page, sky, 0.6)], [0.54, sky],
    [0.7, mix(sky, token('--color-base'), 0.16)], [0.84, sky], [1, page]])     // the deepest stop sits at 0.7, as in the template
  const sun = hexToRgb(token('--color-clean')), halo = mix(token('--color-base'), sky, 0.35), rim = token('--color-surface')
  const bctx = band.getContext('2d'), lctx = limb.getContext('2d')
  const light = document.createElement('canvas')
  let W, H, LW, LH, dpr, wide = 1, flat = null

  // y of the horizon (share of the box) at x, for a centre height yc
  const y = (x, yc) => yc - (flat ?? (OPT.sag / wide) * Math.max(yc, 0)) * (2 * (x - 0.5)) ** 2

  function size({ still = false } = {}) {
    W = band.width = Math.max(2, band.clientWidth); H = band.height = Math.max(2, band.clientHeight)
    dpr = Math.min(devicePixelRatio || 1, 2)
    LW = limb.width = Math.round(W * dpr); LH = limb.height = Math.round(H * dpr)
    wide = Math.max(1, (OPT.refAspect / (W / H)) * OPT.portraitWiden)
    flat = still ? 0.16 : null                                                    // a still keeps a fixed curve
    paint(W < 768 ? 24 : OPT.slats, still ? 1.3 : 1)
  }

  // The band never changes shape, so its pixels are worked out once, as if the horizon were flat. Each frame then only
  // shifts its columns to the curve.
  function paint(slats, scale) {
    const rows = light.height = Math.ceil(scale * (OPT.bandBase + OPT.bandPeak) * OPT.tail * H) + LIP
    light.width = W
    const ctx = light.getContext('2d'), img = ctx.createImageData(W, rows), d = img.data, { fadeFrom: f0, tail: f1 } = OPT, dz = OPT.dither * 2
    for (let i = 0; i < W; i++) {
      const s = ((i + 0.5) / W) * slats, k = Math.floor(s), f = s - k
      const bend = (f - 0.5) * (1 - 2.2 * (f - 0.5) ** 2), x = (k + 0.5 + bend * 2.6) / slats       // each slat is a shallow lens
      const D = H * scale * (OPT.bandBase + OPT.bandPeak * Math.exp(-(((x - OPT.sun) / (OPT.bandWidth * wide)) ** 2)))
      const taper = Math.exp(-((((k + 0.5) / slats - OPT.sun) / (OPT.sunWidth * wide)) ** 2))        // one length per slat, like the forecast's bars
      const s0 = H * OPT.sunFrom, s1 = s0 + H * OPT.sunDepth * taper, lit = taper > 0.14
      const gap = Math.min(1, (Math.min(f, 1 - f) * W) / slats / 1.1), shade = (0.98 + 0.03 * f) * (0.9 + 0.1 * gap)
      for (let j = 0; j < rows; j++) {
        const v = j + 0.5 - LIP, u = v / D
        if (u >= f1) break
        const o = (j * W + i) * 4, q = Math.round(clamp(u) * 255) * 4, n = BAYER[(j & 7) * 8 + (i & 7)] * dz
        const c = lit ? clamp(v - s0 + 0.5) * clamp(s1 - v + 0.5) : 0
        for (let m = 0; m < 3; m++) d[o + m] = (lut[q + m] + (sun[m] - lut[q + m]) * c) * shade + n
        d[o + 3] = (u <= f0 ? 1 : 1 - smooth((u - f0) / (f1 - f0))) * 255 + n
      }
    }
    ctx.putImageData(img, 0, 0)
  }

  function drawBand(yc) {
    bctx.clearRect(0, 0, W, H)
    for (let i = 0; i < W; i += STRIP) {
      const w = Math.min(STRIP, W - i)
      bctx.drawImage(light, i, 0, w, light.height, i, y((i + w / 2) / W, yc) * H - LIP, w, light.height)
    }
  }

  function drawLimb(yc) {
    lctx.clearRect(0, 0, LW, LH)
    if (yc <= 0 && !flat) return
    const pts = Array.from({ length: 65 }, (_, i) => [(i / 64) * LW, y(i / 64, yc) * LH])
    const line = () => { lctx.beginPath(); pts.forEach(([a, b], i) => (i ? lctx.lineTo(a, b) : lctx.moveTo(a, b))) }
    const above = () => { line(); lctx.lineTo(LW, -2); lctx.lineTo(0, -2); lctx.closePath() }
    lctx.fillStyle = night; above(); lctx.fill()
    lctx.save(); above(); lctx.clip(); lctx.lineJoin = 'round'
    const steps = Math.max(8, Math.round((OPT.haloPx * 2 * dpr) / 1.5))          // many thin strokes: a ramp, not stripes
    line(); lctx.strokeStyle = halo; lctx.globalAlpha = (0.55 / steps) * 1.6
    for (let i = 0; i < steps; i++) { const t = 1 - i / steps; lctx.lineWidth = OPT.haloPx * 2 * t * t * dpr; lctx.stroke() }
    lctx.restore()
    line(); lctx.strokeStyle = rim; lctx.lineWidth = OPT.rimPx * dpr; lctx.stroke()
  }

  return {
    size,
    y,
    draw(yc) { drawBand(yc); drawLimb(yc) },
    /** clip-path for an element at (left, top) in the stage: keeps what is still on the night side */
    nightSide(yc, left, top, w) {
      const p = []
      for (let i = 0; i <= 24; i++) { const x = (i / 24) * w; p.push(`${x.toFixed(1)}px ${(y((left + x) / W, yc) * H - top).toFixed(1)}px`) }
      return `polygon(0 -99px, ${p.join(', ')}, ${w}px -99px)`
    },
  }
}
