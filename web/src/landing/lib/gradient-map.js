// GradientMap: a grey value field, distorted and blurred, mapped through a colour ramp. The method under six designer reels
// (docs/research/24-gradients/REELS.md); rules in references/gradients.md. One preset per reel, all owner-approved (2026-11-11):
//
//   brush    R1  soft strokes, liquified, blurred, mapped           { blobs: [[x, y, radius, weight], ...], base, stroke }
//   light    R2  stacked shapes lit from one side (a wavy lit edge)  { from: 'bottom'|'top'|'left'|'right', reach, wave }
//   tiles    R3  noise wrapped on pillow tiles, one colour per tile  { pitch: [x, y], size: [w, h], radius, hues: [deg...] | null, chroma, cells }
//            (hues from the trio and near neighbours; chroma near the palette's own, 0.12-0.18; the reel's 0.26 reads as stock neon)
//            cells: data per tile for one row or one column of an odd count (pitch the other axis past the canvas), in reading
//            order: [[ramp window 0..1, centre light 0..1, hue index], ...] up to 8; tiles past the list are not drawn.
//   metal    R4  a ramp compressed at a squircle's rim, cycling      { size: [w, h], n, glow, bg, stack, phase }   (cyclic ramp)
//   contour  R5  the ramp broken into refracting bands, then warped  { ribs, push: [x, height, width], curl: [x, y, angle, radius], glow, depth }
//   trail    R6  staggered copies of one ramp, mirrored, flared       { strips, flare, delay }                       (cyclic ramp)
//   custom   { field: 'float field(vec2 uv, vec2 q, float t){…}' }  or  { shade: 'vec3 shade(vec2 uv, vec2 q, float t){…}' }
//            uv 0..1 from the top-left; q = uv in height units; ramp(v) is available inside shade().
//
//   import { GradientMap } from './gradient-map.js';
//   const gm = new GradientMap(canvas, { preset: 'contour', stops: makeRamp([base, accent], { light: 'sky' }) });
//
// Surface (references/gradients.md §4):
//   dither  (default 1.5/255, static) invisible noise that stops 8-bit banding. Always on.
//   grain   (default 0) visible texture. Off unless the subject is film, print or scanned paper; then 0.02-0.05.
//   grainMotion (default false) re-seeds the grain every frame. Almost never: only to imitate moving film footage, never on UI.
// Motion: `motion` scales time (0 = still). Pauses off screen; one still frame under prefers-reduced-motion; pause()/play() for the
// page's motion control (tells-scan 23.1, WCAG 2.2.2). The field moves through a fixed ramp; the palette never cycles on its own,
// except metal and trail, whose cycling IS the material (keep it slow).
// One context: by default every GradientMap on the page shares one WebGL2 context and copies its frame into its own 2D canvas
// (SKILL rule 10; phones cap and drop contexts). `shared: false` gives a field its own context.
// No WebGL2: the canvas is hidden and its parent gets the CSS gradient of the same stops (rampCSS).
import { buildRamp, rampCSS, hexToRgb } from './ramp.js';

const COMMON = /* glsl */`#version 300 es
precision highp float;
uniform vec2 u_res; uniform float u_time; uniform sampler2D u_lut; uniform float u_seed; uniform float u_cyclic;
uniform float u_dither; uniform float u_grain; uniform float u_grainMotion;
uniform vec4 u_a; uniform vec4 u_b; uniform vec4 u_c; uniform vec4 u_d; uniform vec3 u_bg; uniform float u_c2; uniform vec4 u_blobs[8]; uniform float u_nblobs;
out vec4 o;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), u.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), u.x), u.y); }
float fbm(vec2 p){ float s = 0., a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6); for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = m * p; a *= .5; } return s / .97; }
vec2 twirl(vec2 p, vec2 c, float ang, float r){ vec2 d = p - c; float a = ang * exp(-dot(d, d) / (r * r)); float s = sin(a), k = cos(a); return c + mat2(k, -s, s, k) * d; }
vec3 ramp(float v){ float t = u_cyclic > .5 ? fract(v) : clamp(v, 0., 1.); return texture(u_lut, vec2(t * (255./256.) + .5/256., .5)).rgb; }
float sdRoundBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
vec3 oklch(float L, float C, float hDeg){ float h = radians(hDeg); vec3 c = vec3(L, C * cos(h), C * sin(h));
  float l = c.x + .3963377774*c.y + .2158037573*c.z, m = c.x - .1055613458*c.y - .0638541728*c.z, s = c.x - .0894841775*c.y - 1.2914855480*c.z;
  l = l*l*l; m = m*m*m; s = s*s*s;
  vec3 lr = max(vec3(4.0767416621*l - 3.3077115913*m + .2309699292*s, -1.2684380046*l + 2.6097574011*m - .3413193965*s, -.0041960863*l - .7034186147*m + 1.7076147010*s), 0.);
  return mix(12.92 * lr, 1.055 * pow(lr, vec3(1./2.4)) - .055, step(.0031308, lr)); }
`;

const PRESETS = {
  brush: { field: /* glsl */`
float field(vec2 uv, vec2 q, float t){
  float A = u_res.x / u_res.y;
  vec2 w = uv + .085 * (vec2(fbm(q * 2.2 + u_seed + t * .015), fbm(q * 2.2 + u_seed + 9.1 - t * .012)) - .5);   // liquify
  w += .035 * (vec2(fbm(w * 5.1 + 3.), fbm(w * 5.1 + 7.)) - .5);
  float v = u_a.x;                                          // base: 0 = dark canvas, 1 = white canvas with dark strokes (light pages)
  if (u_a.y > .5) {                                         // stroke: the points are one brush stroke; radius and weight lerp along it
    float best = 0.;
    for (int i = 0; i < 7; i++){ if (float(i + 1) >= u_nblobs) break; vec4 a = u_blobs[i], b = u_blobs[i + 1];
      vec2 pa = (w - a.xy) * vec2(A, 1.), ba = (b.xy - a.xy) * vec2(A, 1.); float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
      float r = mix(a.z, b.z, h), k = mix(a.w, b.w, h); float d = length(pa - ba * h) / r; float c = k * exp(-d * d);
      best = abs(c) > abs(best) ? c : best; }
    return clamp(v + best, 0., 1.);
  }
  for (int i = 0; i < 8; i++){ if (float(i) >= u_nblobs) break; vec4 b = u_blobs[i]; vec2 d = (w - b.xy) / b.z * vec2(A, 1.); v += b.w * exp(-dot(d, d)); }
  return clamp(v, 0., 1.);
}`, pack: (p) => ({ a: [p.base ?? 0, p.stroke ? 1 : 0, 0, 0] }) },

  light: { field: /* glsl */`
float field(vec2 uv, vec2 q, float t){
  float side = u_a.x; vec2 p = side < .5 ? vec2(uv.x, 1. - uv.y) : side < 1.5 ? uv : side < 2.5 ? vec2(uv.y, uv.x) : vec2(uv.y, 1. - uv.x);
  float wave = u_a.z * (fbm(vec2(p.x * 1.6 + u_seed, t * .03)) - .5) + u_a.z * .15 * sin(p.x * 5.3 + u_seed + t * .1);
  return clamp(1. - smoothstep(0., u_a.y, p.y - wave + u_a.w * (fbm(q * 3. + t * .02) - .5) * .2), 0., 1.);
}`, pack: (p) => ({ a: [{ bottom: 0, top: 1, left: 2, right: 3 }[p.from || 'bottom'], p.reach ?? 0.7, p.wave ?? 0.25, p.soft ?? 0.5] }) },

  tiles: { shade: /* glsl */`
vec3 shade(vec2 uv, vec2 q, float t){
  // u_a: pitch x, pitch y, half w, half h   u_b: radius, use hues (0/1), hue count, rim   u_c/u_d: up to 8 hues
  float A = u_res.x / u_res.y;
  vec2 c = vec2(q.x - A * .5, q.y - .5) + u_a.xy * .5, id = floor(c / u_a.xy), l = c - (id + .5) * u_a.xy;
  float d = sdRoundBox(l, u_a.zw, u_b.x), inside = smoothstep(.0025, -.0025, d);
  float edge = 1. - clamp(-d / .04, 0., 1.);
  vec2 n = l / u_a.zw, s = n * (1. + 1.6 * pow(edge, 3.));                     // plane-to-sphere: texture stretches over the edge
  float h0 = hash12(id + 4.1 + u_seed);
  // cells (params.cells, up to 8): per-tile data for one row or one column of an odd count, in reading order.
  // Each cell is [ramp window 0..1, centre light 0..1, hue index]; tiles past the list are not drawn.
  float keep = 1., lo = floor(h0 * 3.) / 4., centre = hash12(id + 9.3 + u_seed) > .45 ? .78 : .12, hk = floor(h0 * u_b.z);
  if (u_nblobs > .5) { float k = id.x + id.y + floor(u_nblobs * .5); keep = step(-.5, k) * step(k, u_nblobs - .5);
    vec4 cd = u_blobs[int(clamp(k, 0., 7.))]; lo = cd.x; centre = cd.y; hk = cd.z; }
  inside *= keep;
  float tex = vnoise(mat2(.8, .6, -.6, .8) * s * 1.1 + id * 3.7 + vec2(t * .08, -t * .06)) * .65 + vnoise(mat2(.6, -.8, .8, .6) * s * 2.3 - id + t * .05) * .35;   // rotated octaves hide the lattice
  // some pillows lit through, some dark in the middle (random, or from cells)
  float v = clamp(centre + (tex - .5) * .3, 0., 1.);
  v = mix(v, 1., pow(smoothstep(0., 1., edge), 2.6) * .8);
  vec3 col;
  if (u_b.y > .5) {                                                            // colorize: one hue per tile (R3)
    int k = int(hk); float hue = k == 0 ? u_c.x : k == 1 ? u_c.y : k == 2 ? u_c.z : k == 3 ? u_c.w : k == 4 ? u_d.x : k == 5 ? u_d.y : k == 6 ? u_d.z : u_d.w;
    hue += 40. * pow(edge, 3.) * (n.y * .8 - n.x * .4);
    col = oklch(clamp(mix(.12, .78, v), 0., .96), u_c2 * smoothstep(.04, .4, v), hue);
  } else {                                                                     // or: each tile reads its own window of the ramp
    col = ramp(lo + v * .5);
  }
  col += pow(edge, 26.) * u_b.w * .45;                                         // thin lit rim
  float glow = exp(-max(d, 0.) / .008) * .4 * (1. - inside) * keep;
  return mix(u_bg, col, inside) + glow * col * (1. - inside);
}`, pack: (p) => { const h = (p.hues || []).slice(0, 8); return { a: [...(p.pitch || [0.284, 0.335]), ...(p.size || [0.132, 0.158])], b: [p.radius ?? 0.075, h.length ? 1 : 0, Math.max(1, h.length), p.rim ?? 1], c: [h[0] ?? 0, h[1] ?? 0, h[2] ?? 0, h[3] ?? 0], d: [h[4] ?? 0, h[5] ?? 0, h[6] ?? 0, h[7] ?? 0] }; }, cyclic: false },

  metal: { shade: /* glsl */`
float sdSq(vec2 p, vec2 b, float n){ vec2 q = abs(p) / b; return (pow(pow(q.x, n) + pow(q.y, n), 1. / n) - 1.) * min(b.x, b.y); }
vec3 object(vec2 p, float ph){
  vec2 b = u_a.xy; float n = u_a.z;
  float d = sdSq(p, b, n); vec2 nn = p / b;
  float k = clamp(pow(pow(abs(nn.x), n) + pow(abs(nn.y), n), 1. / n), 0., 1.);
  float v = nn.y * .5 + .5;                                                    // the grey ramp
  v += .22 * (fbm(nn * 1.3 + vec2(u_time * .12, -u_time * .07) + u_seed) - .5);  // turbulent displace + blur
  v += .62 * pow(k, 6.);                                                       // the sphere wrap compresses the ramp at the rim
  vec3 col = ramp(v * .36 + ph) + pow(k, 22.) * (.55 + .45 * abs(nn.x)) * .9;   // + a hard specular at the rim
  float inside = smoothstep(.003, -.003, d), o1 = max(d, 0.);
  vec3 rimc = ramp((nn.y * .5 + .5) * .36 + .62 * .36 + ph);
  vec3 glow = rimc * u_a.w * (.6 * exp(-o1 / .018) + .1 * exp(-o1 / .07));     // tight glow; the ground stays dark
  return col * inside + glow * (1. - inside);
}
vec3 shade(vec2 uv, vec2 q, float t){
  float A = u_res.x / u_res.y; vec2 p = vec2(q.x - A * .5, q.y - .5);
  float band = u_b.x > .5 ? (p.y < -.28 ? -1. : (p.y > .28 ? 1. : 0.)) : 0.;  // stack: three panels with hard cuts (the reel's layout)
  return u_bg + object(p - vec2(0., band * .62), u_b.y + t * .07 + band * .23);
}`, pack: (p) => ({ a: [...(p.size || [0.142, 0.157]), p.n ?? 4.6, p.glow ?? 0.55], b: [p.stack ? 1 : 0, p.phase ?? 0.22, 0, 0] }), cyclic: true },

  contour: { shade: /* glsl */`
vec3 shade(vec2 uv, vec2 q, float t){
  // u_a: ribs, push x, push height, push width   u_b: curl x, y, angle, radius   u_c.x: glow
  vec2 p = uv;
  float cx = u_a.y + .3 * smoothstep(.95, .35, uv.y);
  p.y += u_a.z * exp(-pow((p.x - cx) / u_a.w, 2.)) * smoothstep(1.05, .35, uv.y) * smoothstep(.05, .45, uv.y);  // amplitude x slope < 1: no loops
  p = twirl(p, u_b.xy, u_b.z, u_b.w);                                                                        // one-to-one: curls, never closes
  p.y += .012 * sin(p.x * 7. + t * .25);
  float g = clamp(p.y, 0., 1.), f = g * u_a.x;
  float aa = clamp(fwidth(f) * 1.1, 0., 1.);
  float rib = mix(pow(sin(3.14159 * fract(f)), 1.7), .5, aa);
  float slice = (floor(f) + .3 + .5 * rib) / u_a.x;
  vec3 col = ramp(slice) * mix(1., .62 + .55 * rib, u_c.y);                   // depth: how hard the bands cut (1 = the reel)
  // glow: each bright rib blooms into the next step of the ramp, and the light end of the field lifts as a whole
  col += ramp(min(1., slice + .14)) * pow(rib, 5.) * .42 * u_c.x;
  col += ramp(g) * .22 * smoothstep(.35, 1., g) * u_c.x;
  return col;
}`, pack: (p) => ({ a: [p.ribs ?? 36, ...(p.push || [0.22, 0.3, 0.22])], b: p.curl || [0.6, 0.52, 2.7, 0.15], c: [p.glow ?? 1, p.depth ?? 1, 0, 0] }) },

  trail: { shade: /* glsl */`
vec3 strip(vec2 q, float t){
  float A = u_res.x / u_res.y, x = q.x - A * .5, y = q.y;
  float hw = .19 + .04 * y + u_a.y * pow(smoothstep(.2, 1.15, y), 2.2);       // squeeze warp: a column flaring into a bell
  float u = abs(x) / hw, i = floor(u * u_a.x), fu = fract(u * u_a.x);          // mirror, strips
  float v = fract(y * .22 - t * .06 + i * u_a.z + fu * .05);                    // one ramp per strip, delayed per strip
  float gap = mix(.5, 1., smoothstep(0., .2, fu) * smoothstep(1., .8, fu));
  return ramp(v) * gap * smoothstep(1.05, .78, u);
}
vec3 shade(vec2 uv, vec2 q, float t){
  float A = u_res.x / u_res.y; vec2 o0 = vec2(A * .5, -.35); vec3 acc = vec3(0.);
  for (int k = 0; k < 16; k++) acc += strip(o0 + (q - o0) * (1. - float(k) * .008), t);   // radial fast blur toward a point above the frame
  return mix(u_bg, acc / 16., clamp(length(acc) * 4., 0., 1.));
}`, pack: (p) => ({ a: [p.strips ?? 4.5, p.flare ?? 0.95, p.delay ?? 0.19, 0] }), cyclic: true },

  // 2.21.0 (I5 G22, after Spell UI "Animated Gradient", preset Prism; mechanism and numbers only, our GLSL): a
  // domain-warped pattern (checks / stripes / edge) swirled in N passes and cut by proportion + softness, so a sheet
  // sweeps diagonally through the box and folds away. Params on Spell's 0–100 scales.
  spell: { field: /* glsl */`
float field(vec2 uv, vec2 q, float t){
  float A = u_res.x / u_res.y, rot = radians(u_b.w);
  vec2 p = q - vec2(A * .5, .5); p = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * p;
  p *= mix(.5, 3.5, 1. - u_b.z * .01);                                             // shape size: 100 = one big shape
  p += u_a.z * .02 * (vec2(fbm(p * .35 + t * .05 + u_seed), fbm(p * .35 + 7.3 - t * .04)) - .5);   // distortion
  float sw = u_a.w * .006;
  for (int i = 1; i < 21; i++){ if (float(i) >= u_b.x) break; float fi = float(i);   // swirl passes
    p.x += sw / fi * cos(t * .6 + fi * 1.5 * p.y);
    p.y += sw / fi * cos(t * .6 + fi * 1.0 * p.x); }
  float v = u_b.y < .5 ? .5 + .5 * sin(p.x + 1.5708) * sin(p.y)                   // checks (a quarter period off, so no corner sits mid-frame)
          : u_b.y < 1.5 ? .5 + .5 * sin(p.x + p.y * .2)                           // stripes
          : 1. - abs(sin(p.x * .5));                                              // edge
  float soft = max(.004, u_a.y * .005);
  return smoothstep(.5 - soft, .5 + soft, v + (u_a.x * .01 - .5));                // proportion shifts the cut
}`, pack: (p) => ({ a: [p.proportion ?? 35, p.softness ?? 47, p.distortion ?? 0, p.swirl ?? 50],
                    b: [p.iterations ?? 16, { checks: 0, stripes: 1, edge: 2 }[p.shape ?? 'checks'] ?? 0, p.shapeSize ?? 45, p.rotation ?? -50] }) },
};
PRESETS.ribs = PRESETS.contour; PRESETS.strips = PRESETS.trail;   // earlier names
export const PRESET_NAMES = ['brush', 'light', 'tiles', 'metal', 'contour', 'trail'];   // the six reels
export const EXTRA_PRESETS = ['spell'];   // 2.21.0: library-derived, not one of the six reel elements
// Spell UI's Prism, turned for a light page (Spell's light colours weren't measured; this triple is ours). Never Lava.
export const SPELL_STOPS = { light: ['#F3F5F9', '#66B3FF', '#1F3C88'], prism: ['#050505', '#66B3FF', '#FFFFFF'] };

const MAIN = (shade) => /* glsl */`
void main(){
  vec2 fc = gl_FragCoord.xy, uv = vec2(fc.x, u_res.y - fc.y) / u_res, q = vec2(uv.x * u_res.x / u_res.y, uv.y);
  vec3 c = ${shade ? 'shade(uv, q, u_time)' : 'ramp(field(uv, q, u_time))'};
  // dither: triangular noise, static, ~1.5/255 (invisible; stops banding). grain: visible texture, static unless grainMotion.
  float k = u_grainMotion > .5 ? floor(u_time * 24.) : 0.;
  float n = hash12(fc + k * vec2(37.1, 17.7) + u_seed) + hash12(fc.yx * 1.31 + k * vec2(11.3, 59.9) + 7.) - 1.;
  c += n * (u_dither + u_grain);
  o = vec4(c, 1.);
}`;

const VERT = '#version 300 es\nin vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';
const DEFAULT_BLOBS = [[0.4, 0.35, 0.3, 0.9], [0.65, 0.65, 0.22, 0.6]];

// One WebGL2 context for every field on the page (SKILL rule 10; phones cap and drop contexts). Each field renders into
// the shared canvas at its own size and copies the pixels into its own 2D canvas in the same frame. `shared: false` gives
// a field its own context instead (one big field alone on a page, or a page that reads the canvas as WebGL).
const SHARED = { canvas: null, gl: null, users: new Set() };
function sharedGL() {
  if (SHARED.gl) return SHARED.gl;
  const c = document.createElement('canvas'); c.width = c.height = 1;
  const gl = c.getContext('webgl2', { antialias: false, premultipliedAlpha: false, alpha: false, preserveDrawingBuffer: false });
  if (!gl) return null;
  c.addEventListener('webglcontextlost', (e) => e.preventDefault());
  c.addEventListener('webglcontextrestored', () => SHARED.users.forEach((u) => { u.init(); u.kick(); }));
  return Object.assign(SHARED, { canvas: c, gl }).gl;
}

export class GradientMap {
  constructor(canvas, { preset, field, stops, space = 'oklab', cyclic, dither = 0.006, grain = 0, grainMotion = false, motion = 1, seed = 1, params = {}, bg, scale = 1, dpr = 1.5, shared = true, fallbackAngle = '180deg' } = {}) {
    const name = preset || (typeof field === 'string' ? field : null), def = name ? PRESETS[name] : null;
    if (name && !def) throw new Error(`GradientMap: unknown preset "${name}" (${[...PRESET_NAMES, ...EXTRA_PRESETS].join(', ')})`);
    Object.assign(this, { canvas, name, stops, space, cyclic: cyclic ?? def?.cyclic ?? false, dither, grain, grainMotion, motion, seed, params, scale, def });
    // the ground behind shaded presets: given, or the ramp's darkest stop
    this.bg = (bg || (Array.isArray(stops[0]) ? stops[0][1] : stops[0]));
    const custom = !def && field && typeof field === 'object' ? field : null;
    const body = def ? (def.shade || def.field) : custom.shade || custom.field || custom.glsl;
    this.src = COMMON + body + MAIN(!!(def ? def.shade : custom.shade));
    this.shared = shared;
    const gl = (this.gl = shared ? sharedGL() : canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false }));
    if (!gl) { canvas.hidden = true; canvas.parentElement.style.background = rampCSS(stops, { angle: fallbackAngle }); this.failed = true; return; }
    if (shared) { this.ctx = canvas.getContext('2d', { alpha: false }); SHARED.users.add(this); }
    this.init();
    this.dpr = Math.min(dpr, devicePixelRatio || 1);
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)');
    this.t0 = performance.now(); this.visible = true; this.tFixed = null;
    this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; if (this.visible) this.kick(); }); this.io.observe(canvas);
    this.kick();
  }
  // GL resources (again after a lost context comes back)
  init() {
    const gl = this.gl;
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const pr = (this.pr = gl.createProgram()); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, this.src)); gl.linkProgram(pr); gl.useProgram(pr);
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const locs = new Map(); this.u = (n) => { if (!locs.has(n)) locs.set(n, gl.getUniformLocation(pr, n)); return locs.get(n); };
    this.tex = gl.createTexture(); this.setStops(this.stops);
  }
  setStops(stops) {
    const gl = this.gl; this.stops = stops; if (!gl || this.failed) return;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, buildRamp(stops, { space: this.space, cyclic: this.cyclic }));
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.kick();
  }
  kick() { if (!this.raf && this.gl && !this.failed) this.raf = requestAnimationFrame(() => { this.raf = 0; this.frame(); }); }
  still(t) { this.tFixed = t; this.kick(); }
  now() { return ((performance.now() - this.t0) / 1000) * this.motion; }
  pause() { if (this.tFixed == null) this.tFixed = this.now(); }
  play() { if (this.tFixed != null) { this.t0 = performance.now() - (this.tFixed / (this.motion || 1)) * 1000; this.tFixed = null; this.kick(); } }
  frame() {
    const gl = this.gl, c = this.canvas; if (!this.visible || gl.isContextLost()) return;
    const w = Math.max(1, Math.round(c.clientWidth * this.dpr * this.scale)), h = Math.max(1, Math.round(c.clientHeight * this.dpr * this.scale));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    let H = h;
    if (this.shared) {   // the shared canvas only grows; each field draws in its bottom-left corner
      const s = SHARED.canvas; if (s.width < w) s.width = w; if (s.height < h) s.height = h; H = s.height;
    }
    gl.viewport(0, 0, w, h); gl.useProgram(this.pr); gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex);
    const moving = this.motion > 0 && !this.reduce.matches && this.tFixed == null;
    const t = this.tFixed ?? (moving ? this.now() : 6), u = this.u;
    gl.uniform2f(u('u_res'), w, h); gl.uniform1f(u('u_time'), t); gl.uniform1f(u('u_seed'), this.seed); gl.uniform1f(u('u_cyclic'), this.cyclic ? 1 : 0);
    gl.uniform1f(u('u_dither'), this.dither); gl.uniform1f(u('u_grain'), this.grain); gl.uniform1f(u('u_grainMotion'), this.grainMotion ? 1 : 0);
    gl.uniform1i(u('u_lut'), 0);
    const pk = this.def?.pack ? this.def.pack(this.params) : {}, z = [0, 0, 0, 0];
    gl.uniform4f(u('u_a'), ...(pk.a || this.params.a || z)); gl.uniform4f(u('u_b'), ...(pk.b || this.params.b || z));
    gl.uniform4f(u('u_c'), ...(pk.c || this.params.c || z)); gl.uniform4f(u('u_d'), ...(pk.d || this.params.d || z));
    gl.uniform3f(u('u_bg'), ...hexToRgb(this.bg).map((v) => v / 255)); gl.uniform1f(u('u_c2'), this.params.chroma ?? 0.16);
    // brush: blobs or stroke points; tiles: cells [window, centre light, hue index]
    const cells = this.params.cells && this.params.cells.map(([a, b, k = 0]) => [a, b, k, 0]);
    const blobs = (cells || this.params.blobs || (this.name === 'tiles' ? [] : DEFAULT_BLOBS)).slice(0, 8);
    gl.uniform4fv(u('u_blobs'), new Float32Array(blobs.flat().concat(Array(32 - blobs.length * 4).fill(0)))); gl.uniform1f(u('u_nblobs'), blobs.length);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.shared) this.ctx.drawImage(SHARED.canvas, 0, H - h, w, h, 0, 0, w, h);
    // keep drawing only while something moves: the field, or grain that is meant to move
    if (moving) this.kick();
  }
  destroy() {
    cancelAnimationFrame(this.raf); this.io?.disconnect();
    if (this.failed) return;
    if (this.shared) { SHARED.users.delete(this); const gl = this.gl; gl.deleteProgram(this.pr); gl.deleteTexture(this.tex); gl.deleteVertexArray(this.vao); }
    else this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
