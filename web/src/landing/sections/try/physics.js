// physics.js — interaction physics for the web, no dependencies: a spring with Apple's designer parameters (damping ratio
// + response), a velocity tracker, momentum projection, rubber-banding. Distilled from Emil Kowalski's `apple-design` skill
// (MIT, github.com/emilkowalski/skills), itself from Apple's WWDC 2018 "Designing Fluid Interfaces". See
// references/interaction-physics.md. Tested by index.html (a draggable sheet) and test.mjs.

// Spring: dampingRatio 1 = no overshoot (default UI); ~0.8 = a little bounce, only after a gesture with momentum.
// response = seconds to reach the target (NOT a duration: settle time emerges). Always starts from the CURRENT value and
// velocity, so a new target mid-flight never jumps (interruptible; carries velocity through a reversal).
export function spring({ value = 0, velocity = 0, dampingRatio = 1, response = 0.4, onUpdate = () => {}, onRest = () => {} } = {}) {
  const k = (2 * Math.PI / response) ** 2, c = 4 * Math.PI * dampingRatio / response;   // stiffness, damping (mass 1)
  let x = value, v = velocity, target = value, raf = 0, last = 0;
  function step(t) {
    const dt = Math.min(0.064, last ? (t - last) / 1000 : 1 / 60); last = t;
    for (let i = 0, n = Math.ceil(dt / 0.004), h = dt / n; i < n; i++) { v += (-k * (x - target) - c * v) * h; x += v * h; }   // semi-implicit, 4 ms substeps
    onUpdate(x, v);
    if (Math.abs(x - target) < 0.01 && Math.abs(v) < 0.05) { x = target; v = 0; onUpdate(x, v); raf = 0; last = 0; onRest(x); return; }
    raf = requestAnimationFrame(step);
  }
  return {
    to(t, opts = {}) { target = t; if (opts.velocity != null) v = opts.velocity; if (!raf) raf = requestAnimationFrame(step); return this; },
    set(val) { cancelAnimationFrame(raf); raf = 0; last = 0; x = target = val; v = 0; onUpdate(x, v); return this; },   // direct manipulation: 1:1
    stop() { cancelAnimationFrame(raf); raf = 0; last = 0; return this; },
    get value() { return x; }, get velocity() { return v; }, get moving() { return !!raf; },
  };
}

// Velocity from a short history of pointer samples (last ~100 ms), px/s. One sample is noise; the release velocity is
// what the spring must inherit (velocity handoff).
export function velocityTracker(windowMs = 100) {
  const s = [];
  return {
    add(pos, t = performance.now()) { s.push([pos, t]); while (s.length > 2 && t - s[0][1] > windowMs) s.shift(); },
    get() { if (s.length < 2) return 0; const [p0, t0] = s[0], [p1, t1] = s[s.length - 1]; return t1 > t0 ? ((p1 - p0) / (t1 - t0)) * 1000 : 0; },
    reset() { s.length = 0; },
  };
}

// Where a flick is GOING (Apple's projection, exponential decay; not v²/2a). decelerationRate 0.998 ≈ scroll, 0.99 snappier.
export const project = (velocity, decelerationRate = 0.998) => ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);

// Soft boundary: the further past the edge, the less the element follows (it slows before it stops).
export const rubberband = (overshoot, dimension, constant = 0.55) => (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));

// Nearest of a set of snap points to a value.
export const nearest = (x, points) => points.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
