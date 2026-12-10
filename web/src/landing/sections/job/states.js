// states.js — the four states of one WattWindow job, in studio-web's ui-morph state format.
//   dur       seconds the state owns on the timeline
//   phase(n)  the shape's geometry: w, h, r, tone ('base' | 'ink' | 'card'), tear (depth of the torn edge), fill (share of
//             the stage it takes). n = the narrow stage: { w } is the widest it may be
//   html(c, g, narrow)  markup at its fitted size. `data-um-hour` marks where the four quarters of the clean hour sit; the engine
//             carries them from state to state, so the hour that was chosen is the hour that runs and the hour on the receipt
//   hour      how those quarters look at rest: `solid` (strength of the unfilled part) and `ring` (an edge, for light paper);
//             `lag` = seconds between one quarter leaving for this state and the next
//   cursor    the drawn cursor's script: { keys: [[τ, aim | {x,y}, dx, dy]], press: [τ] }
//   update(el, k) writes the layer for this frame, pure in k.tau (seconds into the state); may return { grow(j), p: [4] }
//   rest      the moment the still shows
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const $ = (el, s) => el.querySelector(s);
const write = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const quarters = (style = () => '') => [0, 1, 2, 3].map((j) => `<i class="um-hour" data-um-hour="${j}" style="${style(j)}"></i>`).join('');

// a press: down fast, up slower (0 → 1 → 0)
export const pulse = (S, x, len = 0.1) => S(x + 0.04, 55) - S(x + 0.04 - len, 32);

const TOP = 500;                                              // g per kWh at the top of the plot, like the dashboard's axis
const plotOf = (g, narrow) => ({ w: g.w - 2 * (narrow ? 20 : 34), h: narrow ? 136 : 206 });

const barsPath = (c, P, a, b, grow = () => 1) => { let d = ''; const x = P.w / 96;
  for (let i = a; i < b; i++) d += `M${((i + 0.09) * x).toFixed(2)} ${P.h}v${(-(c.grams[i] / TOP) * P.h * grow(i)).toFixed(2)}h${(x * 0.82).toFixed(2)}V${P.h}z`;
  return d; };

export const LIB = {
  button: {
    dur: 1.4,
    phase: (n) => ({ w: 240, h: 72, r: 14, tone: 'base', fill: n ? 0.72 : 0.74 }),
    html: (c) => `<span class="um-btn" data-um-aim="btn">${c.label}</span>`,
    cursor: { keys: [[0, { x: 168, y: 120 }], [0.18, 'btn', 52, 14]], press: [0.95] }, shapePress: [0.95],
    say: (c) => `a ${c.label} button`,
  },

  wait: {
    dur: 2.4, rest: 1.35,
    phase: (n) => (n ? { w: Math.min(n.w, 380), h: 290, r: 16, tone: 'base' } : { w: 620, h: 410, r: 20, tone: 'base' }),
    hour: { solid: 1, ring: 0 },
    html: (c, g, narrow) => {
      const P = plotOf(g, narrow), x = P.w / 96;
      return `<div class="um-wait"><p class="um-cmd">${c.command}</p><p class="um-head">Waits until ${c.start}</p>
        <div class="um-plot" style="width:${P.w}px;height:${P.h}px">
          <svg width="${P.w}" height="${P.h}" viewBox="0 0 ${P.w} ${P.h}" aria-hidden="true"><path class="um-past"/><path class="um-ahead"/><path class="um-clean" d="${barsPath(c, P, c.from, c.to)}"/></svg>
          ${quarters((j) => { const h = (c.grams[c.from + j] / TOP) * P.h; return `left:${((c.from + j) * x + x * 0.09).toFixed(2)}px;width:${(x * 0.82).toFixed(2)}px;top:${(P.h - h).toFixed(2)}px;height:${h.toFixed(2)}px`; })}
          <span class="um-now"><b></b></span></div>
        <p class="um-axis" style="width:${P.w}px"><span>Midnight</span><span>6 AM</span><span>Noon</span><span>6 PM</span></p></div>`;
    },
    cursor: { keys: [[0.05, { x: 330, y: 250 }]] },
    update(el, k) {
      const { c, S, tau } = k, P = plotOf(k.g, k.narrow), x = P.w / 96;
      const grow = (i) => S(tau - 0.12 - i * 0.0035, 13, 1);
      // the clock walks from midnight to the chosen hour; quarters it has passed go dark
      const at = c.from * clamp((tau - 0.7) / 1.45), past = Math.floor(at + 1e-6);
      const key = tau > 1.2 ? past : tau;
      if (el._key !== key) {
        el._key = key;
        $(el, '.um-past').setAttribute('d', barsPath(c, P, 0, past, grow));
        $(el, '.um-ahead').setAttribute('d', barsPath(c, P, past, c.from, grow) + barsPath(c, P, c.to, 96, grow));
      }
      const now = $(el, '.um-now'), label = now.firstElementChild;
      now.style.transform = `translateX(${(at * x).toFixed(2)}px)`; now.style.opacity = S(tau - 0.45, 20, 1).toFixed(3);
      write(label, c.timeAt(past * 15));
      return { grow: (j) => grow(c.from + j), p: [1, 1, 1, 1] };
    },
    say: (c) => `${c.command} waiting until ${c.start}, with the day's forecast and the cleanest hour marked`,
  },

  run: {
    dur: 2.4, rest: 1.2,
    phase: (n) => (n ? { w: Math.min(n.w, 380), h: 240, r: 16, tone: 'ink' } : { w: 640, h: 336, r: 20, tone: 'ink' }),
    hour: { solid: 0.26, ring: 0 },
    html: (c) => `<div class="um-run"><p class="um-cmd"><span class="um-prompt">$</span> ${c.command}</p><p class="um-status">Running</p>
      <p class="um-clock">${c.start}</p><div class="um-hours">${quarters()}</div><p class="um-ends"><span>${c.start}</span><span>${c.end}</span></p></div>`,
    update(el, k) {
      const done = clamp((k.tau - 0.4) / 1.65);
      write($(el, '.um-clock'), k.c.timeAt(k.c.from * 15 + Math.round(done * 60)));
      return { p: [0, 1, 2, 3].map((j) => clamp(done * 4 - j)) };
    },
    say: (c) => `the same command running from ${c.start} to ${c.end}`,
  },

  receipt: {
    dur: 1.2, rest: 1.2,
    phase: (n) => (n ? { w: Math.min(n.w, 328), h: 312, r: 3, tone: 'card', tear: 8 } : { w: 430, h: 556, r: 4, tone: 'card', tear: 9 }),
    hour: { solid: 1, ring: 1, lag: 0.02 },
    html: (c) => `<div class="um-receipt"><p class="um-cmd">${c.command}</p><p class="um-ran">Ran ${c.start} to ${c.end}</p>
      <div class="um-compare"><p><b>${c.then} g</b> per kWh</p><div class="um-hours" style="width:${c.share}%">${quarters()}</div>
        <p>instead of <b>${c.now} g</b> at midnight</p><div class="um-dirty"></div></div>
      <p class="um-total"><b>${c.percent}%</b> <span>less CO<sub>2</sub>e</span></p></div>`,
    say: (c) => `a receipt: ran ${c.start} to ${c.end}, ${c.then} g per kWh instead of ${c.now} g at midnight, ${c.percent}% less CO2e`,
  },
};
