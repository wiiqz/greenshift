// Gradient-map ramps: build, audit and export. No dependencies; works in the browser and in Node.
// A ramp is the colour half of a gradient map (references/gradients.md §2): an ordered list of stops that a grey
// value field is mapped through. The shape half lives in gradient-map.js.

const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
export const hexToRgb = (hex) => { let h = hex.replace('#', ''); if (h.length === 3) h = [...h].map((c) => c + c).join(''); const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const rgbToHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
export function rgbToOklab([r, g, b]) {
  r = lin(r); g = lin(g); b = lin(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const okToLinear = ([L, a, b]) => { const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3; return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]; };
const inGamut = (lr) => lr.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
export const oklabToRgb = (ok) => okToLinear(ok).map((v) => gam(Math.min(1, Math.max(0, v))));
export const toLch = (hex) => { const [L, a, b] = rgbToOklab(hexToRgb(hex)); return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360]; };
export function lchToHex(L, C, h) { // reduce chroma until inside sRGB, keep L and h
  const at = (c) => okToLinear([L, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)]);
  let lo = 0, hi = C; if (!inGamut(at(C))) { for (let i = 0; i < 22; i++) { const mid = (lo + hi) / 2; if (inGamut(at(mid))) lo = mid; else hi = mid; } C = lo; }
  return rgbToHex(at(C).map((v) => gam(Math.min(1, Math.max(0, v)))));
}
const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

// stops: ['#hex', ...] (evenly spaced) or [[pos 0..1, '#hex'], ...]
export const normStops = (stops) => stops.map((v, i) => (Array.isArray(v) ? v : [i / Math.max(1, stops.length - 1), v]));

// Sample the ramp to `size` RGBA texels. space 'oklab' (default; a clean neutral between hues) or 'srgb'
// (what a CSS gradient without `in oklab` and design-tool blurs do: greyer, darker middles between distant hues).
export function buildRamp(stops, { size = 256, space = 'oklab', cyclic = false } = {}) {
  const s = normStops(stops); if (cyclic && s[s.length - 1][1] !== s[0][1]) s.push([1, s[0][1]]);
  const out = new Uint8Array(size * 4);
  for (let i = 0; i < size; i++) {
    const t = i / (size - 1); let k = 0; while (k < s.length - 2 && t > s[k + 1][0]) k++;
    const [p0, c0] = s[k], [p1, c1] = s[Math.min(k + 1, s.length - 1)];
    const f = Math.min(1, Math.max(0, (t - p0) / Math.max(1e-6, p1 - p0)));
    let rgb;
    if (space === 'srgb') { const a = hexToRgb(c0), b = hexToRgb(c1); rgb = a.map((v, j) => v + (b[j] - v) * f); }
    else { const a = rgbToOklab(hexToRgb(c0)), b = rgbToOklab(hexToRgb(c1)); rgb = oklabToRgb(a.map((v, j) => v + (b[j] - v) * f)); }
    out.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  }
  return out;
}

// A CSS gradient from the same stops (the no-WebGL fallback, or a ramp used directly).
export const rampCSS = (stops, { kind = 'linear', angle = '180deg', space = 'oklab' } = {}) =>
  `${kind}-gradient(${kind === 'linear' ? angle + ' ' : ''}in ${space}, ${normStops(stops).map(([p, c]) => `${c} ${+(p * 100).toFixed(1)}%`).join(', ')})`;

// SVG feComponentTransfer tableValues for a gradient map on any image or element (svg-map.html).
export function rampTables(stops, n = 16, space = 'oklab') {
  const px = buildRamp(stops, { size: n, space }); const ch = [[], [], []];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) ch[c].push((px[i * 4 + c] / 255).toFixed(3));
  return { r: ch[0].join(' '), g: ch[1].join(' '), b: ch[2].join(' ') };
}

// Make a ramp the way the reels' ramps are made (docs/research/24-gradients/REELS.md "Measured ramps"):
// lightness rises steadily, hue drifts with lightness in the direction light does, chroma peaks at the anchors (mid-ramp)
// and falls toward both ends. Anchors far apart in hue (> 60°) are joined by a SHORT seam, not a long blend: blue -> pink
// over half the ramp is the purple band that reads as generated; R1's coral map switches hue in ~14% of its length.
//   anchors: 2-3 colours that must appear (e.g. a trio's base and accent); sorted by lightness.
//   light: 'warm' (lights climb toward yellow, like a source: R2, R4), 'sky' (shadows lean violet, lights lean cyan: R1, R5),
//          or 'none' (no drift).
//   dark / bright: end lightness (0.08 / 0.96), or a hex for an exact end colour (e.g. the page ground, so the field's
//          light end melts into the page).
//   seam: ramp fraction for a hue switch (default 0.08).
export function makeRamp(anchors, { light = 'none', dark = 0.08, bright = 0.96, drift = 14, seam = 0.08 } = {}) {
  const A = anchors.map(toLch).sort((a, b) => a[0] - b[0]);
  const dk = typeof dark === 'string' ? toLch(dark) : [dark, A[0][1] * 0.35, A[0][2]];
  const br = typeof bright === 'string' ? toLch(bright) : [bright, A[A.length - 1][1] * 0.16, A[A.length - 1][2]];
  const L0 = dk[0], L1 = br[0], pos = (L) => (L - L0) / (L1 - L0);
  const pts = [{ lch: dk, hex: typeof dark === 'string' ? dark : null }];
  for (let i = 0; i < A.length; i++) {
    if (i > 0 && hueDist(A[i - 1][2], A[i][2]) > 60) {   // short seam: hold each hue up to the switch
      const Lm = (A[i - 1][0] + A[i][0]) / 2, w = (seam * (L1 - L0)) / 2;
      pts.push({ lch: [Lm - w, A[i - 1][1] * 0.85, A[i - 1][2]] }, { lch: [Lm + w, A[i][1] * 0.85, A[i][2]] });
    }
    pts.push({ lch: A[i], hex: anchors.find((h) => Math.abs(toLch(h)[0] - A[i][0]) < 1e-6) });
  }
  pts.push({ lch: br, hex: typeof bright === 'string' ? bright : null });
  return pts.map(({ lch: [L, C, h], hex }) => {
    const t = Math.min(1, Math.max(0, pos(L)));
    if (hex) return [+t.toFixed(3), hex];
    const dh = light === 'warm' ? drift * (2 * t - 1) : light === 'sky' ? -drift * (2 * t - 1) : 0;
    return [+t.toFixed(3), lchToHex(L, C, (h + dh + 360) % 360)];
  });
}

// Audit a ramp against the rules in references/gradients.md §3. Returns { notes: [{level, msg}], stats }.
// level: 'fix' (a known AI-gradient signature), 'check' (a judgement call), 'ok'.
export function auditRamp(stops, { cyclic = false, space = 'oklab', lengthPx = 1200, dither = false, grain = false } = {}) {
  const s = normStops(stops), lch = s.map(([, c]) => toLch(c)), notes = [];
  const Ls = lch.map((x) => x[0]), dL = Math.max(...Ls) - Math.min(...Ls);
  const chromatic = lch.filter((x) => x[1] > 0.06);
  const hueSpan = chromatic.length > 1 ? Math.max(...chromatic.flatMap((a) => chromatic.map((b) => hueDist(a[2], b[2])))) : 0;
  // 1. value plan
  if (dL < 0.12 && hueSpan > 50) notes.push({ level: 'fix', msg: `flat value: lightness spans only ${dL.toFixed(2)} while hue spans ${Math.round(hueSpan)}°. Hue-only gradients read as generated; give the ramp a light end and a dark end (ΔL ≥ 0.25 for a field).` });
  else if (dL < 0.25) notes.push({ level: 'check', msg: `lightness spans ${dL.toFixed(2)}: fine for a tint or a surface sheen, thin for a field that should read as light.` });
  let rev = 0; for (let i = 1; i < Ls.length; i++) if ((Ls[i] - Ls[i - 1]) * Math.sign(Ls[Ls.length - 1] - Ls[0]) < -0.02) rev++;
  if (rev && !cyclic) notes.push({ level: 'check', msg: `lightness reverses ${rev}× along the ramp. Right for a cyclic or through-white map (R6), wrong for a light-source field.` });
  // 2. seams between neighbouring stops
  for (let i = 1; i < s.length; i++) {
    const a = lch[i - 1], b = lch[i], dh = hueDist(a[2], b[2]);
    if (a[1] > 0.08 && b[1] > 0.08 && dh > 120) {
      const m = rgbToOklab(hexToRgb(s[i - 1][1])).map((v, j) => (v + rgbToOklab(hexToRgb(s[i][1]))[j]) / 2), mC = Math.hypot(m[1], m[2]);
      if (Math.abs(a[0] - b[0]) < 0.1 && s[i][0] - s[i - 1][0] > 0.15) notes.push({ level: 'fix', msg: `stops ${i - 1}→${i} (${s[i - 1][1]}→${s[i][1]}) are ${Math.round(dh)}° apart at nearly the same lightness over a long stretch: the blend greys out or vibrates. Keep the switch short (≤ 0.15 of the ramp, a seam), join through white or dark, or separate their lightness.` });
      else if (space === 'srgb' && mC < 0.5 * Math.min(a[1], b[1])) notes.push({ level: 'fix', msg: `stops ${i - 1}→${i}: the sRGB middle goes grey (chroma ${mC.toFixed(3)}). Interpolate in oklab or add a middle stop.` });
    }
    if (space === 'oklch' && a[1] > 0.06 && b[1] > 0.06 && dh > 40) { const ha = a[2], hb = b[2]; let d = hb - ha; if (d > 180) d -= 360; if (d < -180) d += 360; for (let f = 0.1; f < 1; f += 0.1) { const h = (ha + d * f + 360) % 360; if (h > 275 && h < 325 && !(ha > 265 && ha < 335) && !(hb > 265 && hb < 335)) { notes.push({ level: 'fix', msg: `stops ${i - 1}→${i}: the oklch hue path passes through violet (${Math.round(h)}°) though neither stop is violet; this is how the "AI purple" band appears. Use oklab, 'longer hue', or a middle stop.` }); break; } } }
  }
  // 2b. a violet band manufactured by the blend (sample the ramp itself, in the space it will be drawn in)
  const anchorsViolet = lch.some((x) => x[1] > 0.06 && x[2] > 270 && x[2] < 330);
  if (!anchorsViolet) { const px = buildRamp(s, { size: 64, space: space === 'srgb' ? 'srgb' : 'oklab' }); let n = 0; for (let i = 0; i < 64; i++) { const [L, C, h] = toLch(rgbToHex([px[i * 4], px[i * 4 + 1], px[i * 4 + 2]])); if (C > 0.07 && h > 272 && h < 330 && L > 0.2) n++; } if (n / 64 > 0.1) notes.push({ level: 'fix', msg: `${Math.round((100 * n) / 64)}% of the ramp is a violet/magenta blend no stop asked for (blue meeting pink or red). Join them with a short seam (makeRamp seam), through white or dark, or move them apart in lightness.` }); }
  // 3. where the chroma lives
  const Cs = lch.map((x) => x[1]), iMax = Cs.indexOf(Math.max(...Cs));
  if (!cyclic && s.length >= 4 && (iMax === 0 || iMax === s.length - 1) && Cs[iMax] > 0.12) notes.push({ level: 'check', msg: `chroma peaks at the ${iMax === 0 ? 'first' : 'last'} stop. Measured designer ramps peak mid-ramp and fall toward white and black; keep it only for a neon or signal colour.` });
  // 4. banding (8-bit): code values available across the length
  const ends = [hexToRgb(s[0][1]), hexToRgb(s[s.length - 1][1])], steps = Math.max(...[0, 1, 2].map((c) => Math.abs(ends[0][c] - ends[1][c])));
  const pxPerStep = lengthPx / Math.max(1, steps);
  if (pxPerStep > 5 && !dither && !grain) notes.push({ level: 'check', msg: `about ${pxPerStep.toFixed(0)} px per 8-bit step across ${lengthPx} px: visible banding is likely on a smooth ramp. GradientMap dithers by default; a CSS gradient needs a static dither layer (1–2/255).` });
  if (!notes.length) notes.push({ level: 'ok', msg: 'value rises, seams are clean, chroma sits mid-ramp.' });
  return { notes, stats: { dL: +dL.toFixed(3), hueSpan: Math.round(hueSpan), peakAt: iMax, pxPerStep: +pxPerStep.toFixed(1) } };
}
