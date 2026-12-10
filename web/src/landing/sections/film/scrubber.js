// scrubber.js — a pre-rendered frame sequence on <canvas> for photographic mode (MODES_RESEARCH M9, M10).
// Built from render-sequence/frames.js (progressive order, nearest-ready frame, cover geometry with edge
// extension) and scroll-video/scrub.js (damped scroll progress, reduced-motion fallback), plus what those two
// lacked for a full-page film: a byte budget, per-device sets, and a sliding DECODE window.
//
//   import { FrameScrubber, progressOf } from './scrubber.js';
//   const s = new FrameScrubber(canvas, { manifest: 'seq/turn/manifest.json', poster: posterImg });
//   transparent: true for RGBA frames (a subject layer in front of DOM type): clears per draw, no edge extension.
//   const r = await s.ready;            // { ok, set, reason }  — ok:false = refused/failed, the poster stays
//   // rAF: s.set(filmProgressOf(section) * (s.count - 1));   // float frame; damping is inside (scrub.js 0.15)
//   // progressOf() is pinned travel, for cues. Frames follow the section's whole life on screen, or a sticky stage
//   // freezes while it slides in and out (scroll.md "Media runs on visible life").
//
// Memory model (M10): a 2400×1500 frame is ≈ 14 MB decoded (RGBA). Compressed files stay in memory as Blobs
// (≈ their byte size); only frames within ±window of the playhead are decoded to ImageBitmaps, and bitmaps
// that leave the window are close()d. Peak decoded = 2·window + 1 frames (+ in-flight decodes).
// Budgets (defaults, MODES_RESEARCH "Weight"): desktop set ≤ 8 MB, phone ≤ 4 MB, first view ≤ 1.5 MB
// (poster + first keyframe pass). Over budget → try a smaller set of the same orientation → else refuse
// with a logged reason and keep the poster (a static photographic page is still a page).

const reducedMQ = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const MB = 1e6;
export function progressOf(section) {   // scroll-video/scrub.js
  const r = section.getBoundingClientRect(), t = r.height - innerHeight;
  return t > 0 ? Math.min(1, Math.max(0, -r.top / t)) : 0;
}
export function filmProgressOf(section) {   // scroll-video/scrub.js
  const r = section.getBoundingClientRect(), top = r.top + scrollY, max = document.documentElement.scrollHeight - innerHeight;
  // A stage at the top of the page is on screen from the start, and one at the bottom never fully leaves: both still run 0 to 1.
  const start = Math.max(0, top - innerHeight), end = Math.min(max, top + r.height);
  return end > start ? Math.min(1, Math.max(0, (scrollY - start) / (end - start))) : 0;
}

export class FrameScrubber {
  constructor(canvas, {
    manifest, poster = null, window: win = 8, keyEvery = 8, dprCap = 2, damping = 0.15, concurrency = 4, decodeConcurrency = 3,
    budgets = {}, reducedMotion = reducedMQ(), crossfadeMs = 180, scale = 1, shiftX = 0, onState = () => {}, transparent = false,
  } = {}) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.budgets = { desktop: 8 * MB, phone: 4 * MB, firstView: 1.5 * MB, ...budgets };
    Object.assign(this, { poster, win, keyEvery, dprCap, damping, concurrency, decodeConcurrency, reducedMotion, onState, scale, shiftX, transparent });
    this.crossfadeMs = Math.min(200, crossfadeMs);                  // reduced motion: ≤ 200 ms dissolves only
    this.base = manifest.slice(0, manifest.lastIndexOf('/') + 1);
    this.bmp = new Map(); this.decoding = new Map(); this.blobs = [];
    this.cur = 0; this.target = 0; this.drawn = -2; this.peak = 0; this.bytesLoaded = 0; this.state = 'init';
    this.fade = null; this.station = -1;
    canvas.style.opacity = '0';
    this.ready = this.init(manifest).catch((e) => this.refuse(`failed: ${e.message}`));
    this.resize = this.resize.bind(this); addEventListener('resize', this.resize);
    // Offscreen, a frame sequence has nothing to show: stop decoding and drawing until it comes back.
    this.onScreen = true; this.io = new IntersectionObserver(([e]) => { this.onScreen = e.isIntersecting; }, { rootMargin: '20% 0px' }); this.io.observe(canvas);
    this.tick = this.tick.bind(this); this.raf = requestAnimationFrame(this.tick);
  }

  log(msg) { console.info(`[frame-scrubber] ${msg}`); }
  setState(s) { this.state = s; this.onState(s); }
  refuse(reason) { this.setState('refused'); this.reason = reason; console.warn(`[frame-scrubber] ${reason} — showing the poster only`); return { ok: false, reason }; }

  pickSet(m) {
    const portrait = innerHeight > innerWidth;
    const phone = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 700;
    const budget = phone ? this.budgets.phone : this.budgets.desktop;
    const dpr = Math.min(devicePixelRatio || 1, this.dprCap);
    const needW = innerWidth * dpr, needH = innerHeight * dpr;
    const sets = Object.entries(m.sets).map(([name, s]) => ({ name, ...s, orient: s.orient || (s.h > s.w ? 'portrait' : 'landscape') }));
    let cands = sets.filter((s) => (s.orient === 'portrait') === portrait);
    if (!cands.length) cands = sets;
    cands.sort((a, b) => a.w - b.w);
    // smallest set that covers the viewport at the capped DPR (cover-fit), else the largest
    const covers = (s) => Math.max(needW / s.w, needH / s.h) <= 1;
    const ideal = cands.find(covers) || cands[cands.length - 1];
    const fits = cands.filter((s) => s.total <= budget);
    const choice = ideal.total <= budget ? ideal : fits.filter((s) => s.w <= ideal.w).pop();
    return { choice, ideal, budget, phone, portrait, dpr };
  }

  async init(url) {
    const m = await (await fetch(url)).json();
    this.m = m; this.count = m.count; this.stations = m.stations || [0];
    const p = this.pickSet(m);
    if (!p.choice) {
      return this.refuse(`refused set "${p.ideal.name}": ${(p.ideal.total / MB).toFixed(2)} MB > ${(p.budget / MB).toFixed(2)} MB ${p.phone ? 'phone' : 'desktop'} budget, and no smaller ${p.portrait ? 'portrait' : 'landscape'} set fits (M10)`);
    }
    if (p.choice !== p.ideal) this.log(`set "${p.ideal.name}" is ${(p.ideal.total / MB).toFixed(2)} MB > budget; using "${p.choice.name}" (${(p.choice.total / MB).toFixed(2)} MB)`);
    const s = this.set_ = p.choice;
    // first view: poster + the first keyframe pass must fit; widen the keyframe stride until it does
    const posterBytes = m.posterBytes?.[s.orient] ?? 0;
    const keyBytes = (k) => s.bytes.reduce((a, b, i) => a + (i % k === 0 ? b : 0), 0);
    let k = this.keyEvery;
    while (posterBytes + keyBytes(k) > this.budgets.firstView && k < this.count / 2) k *= 2;
    if (k !== this.keyEvery) this.log(`keyframe stride ${this.keyEvery} → ${k} so the first view (${((posterBytes + keyBytes(k)) / MB).toFixed(2)} MB) stays ≤ ${(this.budgets.firstView / MB).toFixed(2)} MB`);
    this.keyEvery = k; this.firstViewBytes = posterBytes + keyBytes(k);
    this.frameW = s.w; this.frameH = s.h;
    this.urls = s.bytes.map((_, i) => `${this.base}${s.dir}/${String(i).padStart(m.pad || 3, '0')}.${s.ext}`);
    this.resize();
    this.setState('loading');
    // reduced motion: only the station frames are needed
    const all = [...Array(this.count).keys()];
    const order = this.reducedMotion ? [...this.stations]
      : all.sort((a, b) => ((a % k === 0) ? 0 : 1) - ((b % k === 0) ? 0 : 1) || a - b);
    await this.fetchAll(order);
    this.setState('ready');
    return { ok: true, set: s.name, keyEvery: k };
  }

  async fetchAll(order) {
    let next = 0;
    const worker = async () => {
      while (next < order.length) {
        const i = order[next++];
        try {
          const r = await fetch(this.urls[i]); if (!r.ok) throw new Error(r.status);
          const b = await r.blob(); this.blobs[i] = b; this.bytesLoaded += b.size;
        } catch (e) { this.log(`frame ${i} failed (${e.message}); neighbours will stand in`); }
        if (this.state === 'loading' && this.blobs[order[0]]) this.setState('playable');
      }
    };
    await Promise.all(Array.from({ length: this.concurrency }, worker));
  }

  set(frame) { this.target = Math.max(0, Math.min((this.count ?? 1) - 1, frame)); }

  // decode window: keep ImageBitmaps for [c − win, c + win] only (stations only in reduced motion)
  manage(c) {
    const want = this.reducedMotion
      ? new Set([this.station, this.prevStation].filter((x) => x >= 0))
      : new Set(Array.from({ length: 2 * this.win + 1 }, (_, k) => c - this.win + k).filter((i) => i >= 0 && i < this.count));
    for (const [i, b] of this.bmp) if (!want.has(i)) { b.close(); this.bmp.delete(i); }
    const todo = [...want].filter((i) => this.blobs[i] && !this.bmp.has(i) && !this.decoding.has(i)).sort((a, b) => Math.abs(a - c) - Math.abs(b - c));
    for (const i of todo) {
      if (this.decoding.size >= this.decodeConcurrency) break;
      const p = createImageBitmap(this.blobs[i]).then((b) => {
        this.decoding.delete(i);
        if (this.wanted(i)) { this.bmp.set(i, b); this.peak = Math.max(this.peak, this.bmp.size); } else b.close();
      }, () => this.decoding.delete(i));
      this.decoding.set(i, p);
    }
  }
  wanted(i) {
    const c = Math.round(this.cur);
    return this.reducedMotion ? i === this.station || i === this.prevStation : Math.abs(i - c) <= this.win;
  }
  nearest(c) {   // frames.js: draw the nearest READY frame instead of stalling
    for (let d = 0; d < this.count; d++) { if (this.bmp.has(c - d)) return c - d; if (this.bmp.has(c + d)) return c + d; }
    return -1;
  }

  tick(t) {
    this.raf = requestAnimationFrame(this.tick);
    if (!this.urls || this.state === 'refused' || !this.onScreen) return;
    if (this.reducedMotion) return this.tickReduced(t);
    const dt = Math.min(0.1, (t - (this.lastT ?? t)) / 1000); this.lastT = t;
    this.cur += (this.target - this.cur) * (1 - Math.pow(1 - this.damping, dt * 60));   // same feel at 60 and 120 Hz
    if (Math.abs(this.target - this.cur) < 0.01) this.cur = this.target;
    const c = Math.round(this.cur);
    this.manage(c);
    const at = this.nearest(c);
    if (at >= 0 && at !== this.drawn) { this.draw(this.bmp.get(at)); this.drawn = at; }
  }

  tickReduced(t) {   // hold stills at stations; ≤ 200 ms cross-fade between them
    const st = this.stations.reduce((a, b) => (Math.abs(b - this.target) < Math.abs(a - this.target) ? b : a));
    if (st !== this.station) { this.prevStation = this.station; this.station = st; this.fade = { t0: t, from: this.prevStation }; }
    this.cur = this.station;
    this.manage(st);
    const b = this.bmp.get(st); if (!b) return;
    const k = this.fade ? Math.min(1, (t - this.fade.t0) / this.crossfadeMs) : 1;
    const prev = this.fade && this.bmp.get(this.fade.from);
    if (k < 1 && prev) { this.draw(prev, 1); this.draw(b, k, true); }
    else if (this.drawn !== st || this.fade) { this.draw(b); this.drawn = st; this.fade = null; this.prevStation = -1; }
  }

  // cover-fit with optional scale/shift; edge pixels extended where the frame does not cover (frames.js)
  draw(img, alpha = 1, over = false) {
    const ctx = this.ctx, { width: cw, height: ch } = this.canvas, iw = img.width, ih = img.height;
    const s = Math.max(cw / iw, ch / ih) * this.scale, w = iw * s, h = ih * s;
    const x0 = (cw - w) / 2 + this.shiftX * cw, y0 = (ch - h) / 2, x1 = x0 + w, y1 = y0 + h;
    ctx.globalAlpha = alpha;
    // transparent: frames with alpha (a subject layer over DOM type, e.g. a figure walking in front of a word): clear
    // first, and don't extend edge pixels (they'd smear the subject across the letterbox). (ethereal round)
    if (this.transparent) { if (!over) ctx.clearRect(0, 0, cw, ch); }
    else if (!over || alpha === 1) {
      if (y0 > 0) ctx.drawImage(img, 0, 0, iw, 1, x0, 0, w, y0 + 1);
      if (y1 < ch) ctx.drawImage(img, 0, ih - 1, iw, 1, x0, y1 - 1, w, ch - y1 + 1);
      if (x0 > 0) ctx.drawImage(img, 0, 0, 1, ih, 0, Math.max(0, y0), x0 + 1, Math.min(h, ch));
      if (x1 < cw) ctx.drawImage(img, iw - 1, 0, 1, ih, x1 - 1, Math.max(0, y0), cw - x1 + 1, Math.min(h, ch));
    }
    ctx.drawImage(img, x0, y0, w, h);
    ctx.globalAlpha = 1;
    if (this.canvas.style.opacity !== '1') { this.canvas.style.opacity = '1'; if (this.poster) this.poster.style.visibility = 'hidden'; }
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, this.dprCap);
    const w = Math.round(this.canvas.clientWidth * dpr), h = Math.round(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; this.drawn = -2; }
  }

  stats() {
    let decodedBytes = 0; for (const b of this.bmp.values()) decodedBytes += b.width * b.height * 4;
    return { state: this.state, reason: this.reason, set: this.set_?.name, frame: Math.round(this.cur), drawn: this.drawn,
      decoded: this.bmp.size, decodedMB: +(decodedBytes / MB).toFixed(1), peakDecoded: this.peak, window: this.win,
      blobs: this.blobs.filter(Boolean).length, loadedMB: +(this.bytesLoaded / MB).toFixed(2), setMB: +((this.set_?.total ?? 0) / MB).toFixed(2),
      firstViewMB: +((this.firstViewBytes ?? 0) / MB).toFixed(2), keyEvery: this.keyEvery, reducedMotion: this.reducedMotion };
  }

  destroy() {
    cancelAnimationFrame(this.raf); removeEventListener('resize', this.resize); this.io?.disconnect();
    for (const b of this.bmp.values()) b.close(); this.bmp.clear(); this.blobs = [];
  }
}
