// ui-morph.js — one shape morphs, never cuts, through UI states; its content swaps under a short blur; one seek(t) drives
// everything (studio-web 2.20.0, scroll mode only). Springs are closed-form step responses summed per change, so every
// frame is a pure function of t.
// Changed here: each state follows its own step of text instead of an even share of the scroll, and the four quarters of the
// clean hour are one set of elements that travels between states.
import { motion } from '../../lib/motion.js';
import { LIB, pulse } from './states.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
// closed-form unit step response of a damped spring, 0 → 1 (z < 1 overshoots a little, z = 1 never does)
const spring = (x, w = 18, z = 0.86) => {
  if (x <= 0) return 0;
  if (z >= 1) return 1 - Math.exp(-w * x) * (1 + w * x);
  const wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * x);
  return 1 - e * (Math.cos(wd * x) + ((z * w) / wd) * Math.sin(wd * x));
};
// a value that changes target many times = the sum of one spring per change
function track(keys, w = 18, z = 0.86) {
  const ch = [];
  for (let i = 1; i < keys.length; i++) { const d = keys[i][1] - keys[i - 1][1]; if (d) ch.push([keys[i][0], d]); }
  return (t) => ch.reduce((v, [ti, d]) => v + d * spring(t - ti, w, z), keys[0][1]);
}

// CSS colour (any syntax) → [r, g, b]
const cv = document.createElement('canvas'); cv.width = cv.height = 1;
const cx2 = cv.getContext('2d', { willReadFrequently: true });
function rgbOf(css) { cx2.clearRect(0, 0, 1, 1); cx2.fillStyle = css; cx2.fillRect(0, 0, 1, 1); return cx2.getImageData(0, 0, 1, 1).data.slice(0, 3); }

const CURSOR = '<svg class="um-cursor" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l13.4 9.3-5.8 1.2 3.3 6.4-2.6 1.4-3.3-6.5L5 19.3z"/></svg>';
const FILL = [0.82, 0.78], FILL_NARROW = [0.94, 0.94];   // the share of the stage's width and height a state fills (the camera zooms to it)
const ZOOM = [0.55, 2.5];               // small states never blow up past 2.5×
const CHASE = 0.1;                      // the shown t chases the scroll position with this time constant (s)

/** section: the pinned section · root: .um · steps: one text block per state · states: [{ type, …content }] */
export function uiMorph({ section, root, steps, states, onFrame }) {
  const stage = root.querySelector('.um-stage'), pin = root.querySelector('.um-pin'), stacked = matchMedia('(max-width: 899px) and (orientation: portrait)');
  const colours = Object.fromEntries(['base', 'ink'].map((k) => [k, rgbOf(getComputedStyle(root).getPropertyValue(`--um-${k}`).trim())]));
  stage.insertAdjacentHTML('beforeend', `<div class="um-cam"><div class="um-shade"></div><div class="um-shape"></div></div>${CURSOR}`);
  const cam = stage.querySelector('.um-cam'), shade = stage.querySelector('.um-shade'), shape = stage.querySelector('.um-shape'), cur = stage.querySelector('.um-cursor');
  stage.setAttribute('role', 'img');
  stage.setAttribute('aria-label', `One shape that becomes ${states.map((c) => LIB[c.type].say(c)).join(', then ')}.`);
  const hours = [0, 1, 2, 3].map(() => Object.assign(document.createElement('i'), { className: 'um-hour' }));

  // ---------- build: geometry, layers, measurements, tracks ----------
  let SW = 0, SH = 0, T = 1, st = [], tr = {}, trHour = [];
  function build() {
    SW = stage.clientWidth; SH = stage.clientHeight;
    const narrow = SW < 600 || SH < 500, room = narrow ? { w: SW - 32 } : null;
    shape.innerHTML = ''; st = [];
    let t0 = 0;
    states.forEach((c, i) => {
      const def = LIB[c.type], g = def.phase(room), el = document.createElement('div');
      el.className = `um-layer um-on-${g.tone}${narrow ? ' um-narrow' : ''}`; el.setAttribute('aria-hidden', 'true'); el.inert = true;
      el.style.width = g.w + 'px'; el.style.height = g.h + 'px'; el.innerHTML = def.html(c, g, narrow);
      shape.append(el);
      st.push({ i, def, c, g, el, narrow, start: t0, end: (t0 += def.dur), m: {}, hour: [] });
    });
    shape.append(...hours);
    T = t0;
    // measure aims and hour slots at scale 1, from the shape's centre
    for (const s of st) {
      s.el.style.display = 'block';
      s.el.querySelectorAll('[data-um-aim], [data-um-hour]').forEach((a) => {
        let x = -s.g.w / 2, y = -s.g.h / 2, e = a; while (e && e !== s.el) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; }
        // offsets are whole pixels; the hour's quarters are thinner than that, so add the fraction back from the style
        const fx = parseFloat(a.style.left), box = { x: x + (fx ? fx - a.offsetLeft : 0), y, w: parseFloat(a.style.width) || a.offsetWidth, h: parseFloat(a.style.height) || a.offsetHeight };
        if (a.dataset.umHour) s.hour[a.dataset.umHour] = box; else s.m[a.dataset.umAim] = { x: x + box.w / 2, y: y + box.h / 2 };
      });
      s.el.style.display = 'none';
    }
    const zoomOf = (g) => { const [fw, fh] = narrow ? FILL_NARROW : FILL; if (g.box) return Math.min((SW * 0.98) / g.box[0], (SH - (narrow ? 0 : 96)) / g.box[1], 1.6); return clamp(Math.min((SW * (g.fill || fw)) / g.w, (SH * fh) / g.h), ...ZOOM); };
    const at = (f) => st.map((s) => [s.start, f(s)]);
    tr = { w: track(at((s) => s.g.w)), h: track(at((s) => s.g.h)), r: track(at((s) => s.g.r)), z: track(at((s) => Math.log(zoomOf(s.g))), 20, 1), dy: track(at((s) => (s.g.dy ?? 0) + (s.g.box && !narrow ? 8 : 0)), 18, 1) };
    tr.col = [0, 1, 2].map((ch) => track(at((s) => colours[s.g.tone][ch]), 20, 1));
    // the drawn cursor: presses the button, then leaves the computer to it
    const K = { x: [], y: [] };
    for (const s of st) for (const [tau, a, dx = 0, dy = 0] of s.def.cursor?.keys || []) { const p = typeof a === 'string' ? s.m[a] : a; K.x.push([s.start + tau, p.x + dx]); K.y.push([s.start + tau, p.y + dy]); }
    tr.cx = track(K.x, 15, 1); tr.cy = track(K.y, 15, 1);
    // the clean hour's four quarters
    const carry = st.filter((s) => s.hour.length);
    trHour = hours.map((_, j) => { const of = (f, w, z) => track(carry.map((s) => [s.start + j * (s.def.hour.lag || 0), f(s)]), w, z);
      return { x: of((s) => s.hour[j].x, 16), y: of((s) => s.hour[j].y, 16), w: of((s) => s.hour[j].w, 16), h: of((s) => s.hour[j].h, 16), solid: of((s) => s.def.hour.solid, 22, 1), ring: of((s) => s.def.hour.ring, 22, 1) }; });
    trHour.from = carry[0].start; trHour.until = carry.at(-1).end;
  }

  // ---------- one frame, a pure function of t ----------
  const first = (s) => s.i === 0, last = (s) => s.i === st.length - 1;
  const vis = (t, s) => (first(s) ? 1 : spring(t - s.start - 0.05, 24)) * (1 - (last(s) ? 0 : spring(t - s.end, 40)));
  function seek(t) {
    t = clamp(t, 0, T);
    const z = Math.exp(tr.z(t)), own = st.find((s) => t < s.end) || st[st.length - 1];
    const w = tr.w(t), h = tr.h(t), r = Math.min(tr.r(t), w / 2, h / 2), dy = tr.dy(t);
    const press = 1 - 0.045 * st.reduce((v, s) => v + (s.def.shapePress || []).reduce((u, tp) => u + pulse(spring, t - s.start - tp), 0), 0);
    cam.style.transform = `scale(${z.toFixed(5)})`;
    for (const el of [shade, shape]) Object.assign(el.style, { left: (-w / 2).toFixed(2) + 'px', top: (dy - h / 2).toFixed(2) + 'px', width: w.toFixed(2) + 'px', height: h.toFixed(2) + 'px', borderRadius: r.toFixed(2) + 'px', transform: press < 0.9999 ? `scale(${press.toFixed(4)})` : '' });
    shape.style.background = `rgb(${tr.col.map((c) => Math.round(clamp(c(t), 0, 255)))})`;

    let hour = null;
    for (const s of st) {
      const p = clamp(vis(t, s)), ls = s.el.style;
      const out = p < 0.002 && s !== own ? null : s.def.update?.(s.el, { tau: t - s.start, c: s.c, g: s.g, narrow: s.narrow, S: spring });
      if (s === own) hour = out;
      if (p < 0.002) { ls.display = 'none'; continue; }
      ls.display = 'block'; ls.opacity = p.toFixed(4); ls.filter = p > 0.995 ? 'none' : `blur(${(((1 - p) * 12) / z).toFixed(3)}px)`;
      ls.left = ((w - s.g.w) / 2).toFixed(2) + 'px'; ls.top = ((h - s.g.h) / 2).toFixed(2) + 'px';
    }
    hours.forEach((el, j) => {
      const k = trHour[j], left = spring(t - trHour.until, 40, 1), on = t > trHour.from && left < 0.99, H = k.h(t), grow = hour?.grow ? hour.grow(j) : 1;
      el.style.display = on ? 'block' : 'none'; if (!on) return;
      el.style.opacity = (1 - left).toFixed(3);
      // laid out 8 times too big and scaled down: boxes snap to whole pixels, and these are 3 px wide on a phone
      Object.assign(el.style, { transform: `translate(${(w / 2 + k.x(t)).toFixed(2)}px, ${(h / 2 + k.y(t) + H * (1 - grow)).toFixed(2)}px) scale(0.125)`, width: (k.w(t) * 8).toFixed(1) + 'px', height: (H * grow * 8).toFixed(1) + 'px' });
      el.style.setProperty('--p', (hour?.p?.[j] ?? 1).toFixed(4)); el.style.setProperty('--solid', clamp(k.solid(t)).toFixed(3)); el.style.setProperty('--ring', clamp(k.ring(t)).toFixed(3));
    });

    const cp = clamp(st.reduce((v, s) => v + (s.def.cursor?.press || []).reduce((u, tp) => u + pulse(spring, t - s.start - tp), 0), 0));
    const sx = clamp(SW / 2 + tr.cx(t) * z - 5, 6, SW - 28), sy = clamp(SH / 2 + tr.cy(t) * z - 3, 6, SH - 30);   // parked aside, never off the stage
    cur.style.transform = `translate(${sx.toFixed(2)}px, ${sy.toFixed(2)}px) scale(${(1 - 0.14 * cp).toFixed(4)})`;
    cur.style.opacity = (1 - smooth((t - st[0].end - 0.15) / 0.35)).toFixed(3);
    steps.forEach((li, i) => li.toggleAttribute('data-on', i === own.i));
    onFrame?.(t - st.at(-1).start, dy - st.at(-1).g.dy);
  }

  // ---------- the scroll clock: state i runs from the moment step i comes up beside the stage until step i + 1 does ----------
  let t = 0, target = 0, raf = 0, prev = 0, inView = false, still = null;
  function readScroll() {
    const vh = innerHeight, box = root.getBoundingClientRect(), line = vh * (stacked.matches ? 0.9 : 0.78);
    const passed = [(stacked.matches ? vh * 0.3 : 0) - box.top, ...steps.slice(1).map((li) => line - li.getBoundingClientRect().top), pin.offsetHeight - box.bottom];
    let i = passed.findLastIndex((d) => d >= 0);
    target = i < 0 ? 0 : i >= st.length ? T : st[i].start + st[i].def.dur * (passed[i] / (passed[i] - passed[i + 1]));
  }
  function frame(ms) {
    raf = 0;
    const dt = Math.min(0.05, prev ? (ms - prev) / 1000 : 0.016); prev = ms;
    t += (target - t) * (1 - Math.exp(-dt / CHASE));
    if (Math.abs(target - t) < 1e-3) t = target;
    seek(t);
    if (t !== target && inView && !still) raf = requestAnimationFrame(frame); else prev = 0;
  }
  const onScroll = () => { if (!inView || still) return; readScroll(); if (!raf && t !== target) raf = requestAnimationFrame(frame); };
  const jump = () => { if (still) return; build(); readScroll(); t = target; seek(t); };
  new IntersectionObserver(([e]) => { inView = e.isIntersecting; if (inView && !still) { readScroll(); t = target; seek(t); } }).observe(root);
  addEventListener('scroll', onScroll, { passive: true });

  // ---------- paused or reduced motion: every state at rest, above its own step ----------
  function buildStill() {
    const cells = states.map((c, i) => {
      const def = LIB[c.type], g = def.phase({ w: 340 }), cell = document.createElement('div');
      cell.className = 'um-cellbox'; cell.setAttribute('role', 'img'); cell.setAttribute('aria-label', def.say(c));
      cell.innerHTML = def.still ?? `<div class="um-shape" style="width:${g.w}px;height:${g.h}px;border-radius:${g.r}px;background:var(--um-${g.tone})" aria-hidden="true"><div class="um-layer um-narrow um-on-${g.tone}" style="display:block;inset:0">${def.html(c, g, true)}</div></div>`;
      if (def.still) { steps[i].prepend(cell); return { cell, g }; }
      const layer = cell.querySelector('.um-layer'), out = def.update?.(layer, { tau: def.rest, c, g, narrow: true, S: spring });
      layer.querySelectorAll('.um-hour').forEach((el, j) => { el.style.setProperty('--p', out?.p[j] ?? 1); el.style.setProperty('--solid', def.hour.solid); el.style.setProperty('--ring', def.hour.ring); });
      steps[i].prepend(cell);
      return { cell, g };
    });
    const fit = () => cells.forEach(({ cell, g }) => { if (g.box) return; cell.firstElementChild.style.transform = `translate(-50%, -50%) scale(${Math.min(1.5, (cell.clientWidth * 0.88) / g.w, (cell.clientHeight * 0.86) / g.h).toFixed(4)})`; });
    fit();
    return { fit, remove: () => cells.forEach(({ cell }) => cell.remove()) };
  }

  let rz = 0;
  const ro = new ResizeObserver(() => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => {
    if (still) still.fit(); else if (Math.abs(stage.clientWidth - SW) + Math.abs(stage.clientHeight - SH) > 1) jump();
  }); });
  ro.observe(stage); ro.observe(steps[0]);

  // The two layouts differ in height, so hold whatever the visitor is looking at where it is.
  let started = false;
  motion.subscribe((paused) => {
    const box = section.getBoundingClientRect(), mid = innerHeight / 2;
    const off = (li) => Math.abs(li.getBoundingClientRect().top - mid) - li.hasAttribute('data-on');   // two steps share a row: the one that was on wins
    const near = box.bottom <= mid ? section : box.top >= mid ? null : steps.reduce((a, b) => (off(b) < off(a) ? b : a));
    const edge = near === section ? 'bottom' : 'top', y = near?.getBoundingClientRect()[edge];
    const page = document.documentElement.style; page.overflowAnchor = 'none';   // the browser's own correction would add to this one
    still?.remove(); still = null;
    section.toggleAttribute('data-still', paused);
    if (paused) still = buildStill(); else jump();
    if (near && started) { const d = near.getBoundingClientRect()[edge] - y; if (Math.abs(d) > 1) scrollBy({ top: d, behavior: 'instant' }); if (!paused) jump(); }
    started = true;
    requestAnimationFrame(() => requestAnimationFrame(() => { page.overflowAnchor = ''; }));
  });
  document.fonts.ready.then(jump);
  return { seek, get t() { return t; }, get T() { return T; } };
}
