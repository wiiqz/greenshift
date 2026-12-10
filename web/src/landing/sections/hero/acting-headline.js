// From studio-web templates/replicas/I7-C2 (after the chapter headlines on rivian.com/r2; our code). The acting letter is the
// real "o": its halves are clipped and pulled apart, and bars of its own measured stroke fill the gap, so frame 0 is the
// font's o exactly. Here the o of "window" opens and fills with the clean hour's yellow.

const F = 1 / 30;
export const OPT = {
  window: { stretch: 1.85, dur: 36 * F, ease: [0.33, 0, 0.2, 1], fill: 48 * F, fillEase: [0.333, 0, 0.3, 1] },
  margin: 8,          // px kept between the stretched word and the column edge
};

function bezier([x1, y1, x2, y2]) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = t => ((ax * t + bx) * t + cx) * t, Y = t => ((ay * t + by) * t + cy) * t;
  const dX = t => (3 * ax * t + 2 * bx) * t + cx;
  return x => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) { const e = X(t) - x, d = dX(t); if (Math.abs(e) < 1e-6 || !d) break; t -= e / d; }
    return Y(Math.max(0, Math.min(1, t)));
  };
}
const ease = {};
const E = arr => (ease[arr.join()] ||= bezier(arr));
const prog = (t, a, d, e) => E(e)((t - a) / d);

// the o's ink, measured on a canvas in the page's own face: strokes at the centre column and the centre row
function inkOf(el) {
  const cs = getComputedStyle(el);
  const fs = 400, c = document.createElement('canvas');
  c.width = fs * 2; c.height = fs * 2;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.font = `${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
  g.fillStyle = '#000'; g.textBaseline = 'alphabetic';
  const ox = fs * 0.5, oy = fs * 1.4;
  g.fillText('o', ox, oy);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const ink = (x, y) => d[(y * c.width + x) * 4 + 3] > 127;
  let l = c.width, r = 0, t = c.height, b = 0;
  for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) if (ink(x, y)) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
  const cx = Math.round((l + r) / 2), cy = Math.round((t + b) / 2);
  const col = []; for (let y = t - 2; y <= b + 2; y++) col.push(ink(cx, y));
  const row = []; for (let x = l - 2; x <= r + 2; x++) row.push(ink(x, cy));
  const runs = (a, o) => { const out = []; let s = -1; a.forEach((v, i) => { if (v && s < 0) s = i; if (!v && s >= 0) { out.push([s + o, i + o]); s = -1; } }); return out; };
  const [v1, v2] = runs(col, t - 2), [h1, h2] = runs(row, l - 2);
  const k = 1 / fs;   // to em, origin at the glyph origin and the baseline
  return {
    cx: (cx - ox) * k, cy: (cy - oy) * k,
    top: [(v1[0] - oy) * k, (v1[1] - oy) * k], bot: [(v2[0] - oy) * k, (v2[1] - oy) * k],
    left: [(h1[0] - ox) * k, (h1[1] - ox) * k], right: [(h2[0] - ox) * k, (h2[1] - ox) * k],
  };
}

const span = (cls, txt) => { const s = document.createElement('span'); s.className = cls; if (txt) s.textContent = txt; return s; };

class Head {
  constructor(h) {
    this.h = h; this.kind = h.dataset.act; this.o = OPT[this.kind];
    this.t0 = null;
    // screen readers get one clean copy of the head; the split visual is aria-hidden (as at the source)
    const sr = span('sr', [...h.childNodes].map(n => (n.nodeName === 'BR' ? ' ' : n.textContent)).join('').replace(/\s+/g, ' ').trim());
    const vis = span('act__vis'); vis.setAttribute('aria-hidden', 'true');
    vis.append(...h.childNodes); h.append(sr, vis);
    // the acting o
    const o = h.querySelector('.o');
    const so = span('so'); o.replaceWith(so);
    this.real = span('so__h', 'o');
    this.copy = span('so__copy', 'o'); this.copy.setAttribute('aria-hidden', 'true');
    this.base = span('so__base'); this.base.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    this.bars = [span('so__bar'), span('so__bar')];
    this.fill = span('so__fill');
    so.append(this.fill, this.real, this.base, this.copy, ...this.bars);
    this.so = so;
    // the words that move: whole words, or the letters around the o in its own word
    this.words = [...h.querySelectorAll('.wd')].map(wd => {
      if (!wd.contains(so)) return wd;
      const parts = [];
      [...wd.childNodes].forEach(n => { if (n.nodeType === 3 && n.textContent) { const p = span('wp', n.textContent); p.style.display = 'inline-block'; n.replaceWith(p); parts.push(p); } });
      return parts;
    });
  }
  measure() {
    this.so.style.width = '';
    const fs = parseFloat(getComputedStyle(this.h).fontSize);
    this.fs = fs;
    this.ink = inkOf(this.real);
    this.adv = this.real.getBoundingClientRect().width;
    this.hh = this.real.offsetHeight;
    this.baseY = this.base.offsetTop;
    const wd = this.so.closest('.wd'), hr = this.h.getBoundingClientRect();
    const room = hr.right - parseFloat(getComputedStyle(this.h).paddingRight) - wd.getBoundingClientRect().right - OPT.margin;
    this.S = Math.max(0, Math.min(this.o.stretch * fs, room));
  }
  render(t) {             // t: seconds since the head started (Infinity = end frame)
    const { ink, fs, baseY } = this, px = v => (v * fs).toFixed(2) + 'px';
    const cx = ink.cx * fs, cy = baseY + ink.cy * fs;
    let s = 0;
    s = this.S * prog(t, 0, this.o.dur, this.o.ease);
    this.so.style.width = (this.adv + s).toFixed(2) + 'px';
    this.real.style.clipPath = `inset(-50% calc(100% - ${cx.toFixed(2)}px) -50% -20%)`;
    this.copy.style.clipPath = `inset(-50% -20% -50% ${cx.toFixed(2)}px)`;
    this.copy.style.transform = `translateX(${s.toFixed(2)}px)`;
    const show = s > 0.5;
    [ink.top, ink.bot].forEach(([a, b], i) => {
      const bar = this.bars[i]; bar.style.display = show ? '' : 'none';
      if (show) Object.assign(bar.style, { left: (cx - 0.5).toFixed(2) + 'px', width: (s + 1).toFixed(2) + 'px', top: (baseY + a * fs).toFixed(2) + 'px', height: px(b - a) });
    });
    if (this.fill) {
      const f = prog(t, 0, this.o.fill, this.o.fillEase);
      const top = baseY + ink.top[1] * fs - 1, h = (ink.bot[0] - ink.top[1]) * fs + 2;
      const full = (ink.right[0] - ink.left[1]) * fs + s + 2;
      Object.assign(this.fill.style, { left: (ink.left[1] * fs - 1).toFixed(2) + 'px', top: top.toFixed(2) + 'px', height: h.toFixed(2) + 'px',
        width: (full * f).toFixed(2) + 'px', borderRadius: (h / 2).toFixed(2) + 'px', display: f > 0 ? '' : 'none' });
    }
  }
}

/** Plays once: `hold` keeps the plain word for a beat, then the o opens. Still mode shows the open window at once. */
export function actingHeadline(h, { still, hold = 0.25, onDone = () => {} }) {
  const head = new Head(h); let done = still, t0 = null;
  document.fonts.ready.then(() => {
    head.measure();
    if (still) { head.render(Infinity); onDone(); return; }
    head.render(0);
    const frame = (now) => {
      t0 ??= now; const t = (now - t0) / 1000 - hold;
      head.render(document.hidden ? Infinity : Math.max(0, t));
      if (t > 1.7 || document.hidden) { done = true; onDone(); } else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  let timer = 0;
  addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(() => { head.measure(); if (done) head.render(Infinity); }, 120); });
}
