// visitor-controls/motion-switch.js — one "Pause all motion" switch in the header (I3-08, after Figma's "Software Is Culture").
// Read references/accessibility.md → "One Pause all motion switch" and motion-language.md §9 first.
//
// One press stops everything that moves on its own (WCAG 2.2.2: anything automatic that lasts more than 5 s): looping or
// long CSS animations and Web Animations, now and any that start later; videos that play by themselves; GSAP's global
// timeline; and any canvas or WebGL loop that subscribes. Short, finite animations (an entrance, a hover, a press) are left
// alone, because freezing one at its first frame can leave content invisible. The label flips "Pause all motion" ⇄
// "Play all motion"; the label carries the state, so there is no aria-pressed (a button reading "Play" and marked pressed
// says two things). The choice is remembered; with no choice stored, the switch follows prefers-reduced-motion live.
//
// Head snippet (inline, classic, before the CSS) so a paused visitor never sees a frame of a marked loop:
//   <script>try{var m=localStorage.getItem('site:motion');if(m!=='on'&&m!=='paused')m=matchMedia('(prefers-reduced-motion: reduce)').matches?'paused':'on';document.documentElement.dataset.motion=m}catch(e){}</script>
// CSS (motion-switch.css): :root[data-motion="paused"] [data-loop] holds marked CSS loops from the first paint.
//
// const motion = motionSwitch(document.getElementById('motion'), { storage: store('site') });
// motion.paused            → boolean
// motion.subscribe(fn)     → fn(paused) now and on every change; returns an unsubscribe. Loops: stop the clock, draw the still.
// document 'motionchange'  → CustomEvent, detail { paused, cause: 'visitor' | 'system' | 'start' }
// [data-motion-keep]       → never paused (a loader that must show work is happening, a film the visitor started)
// No dependencies. MIT, studio-web.

const KEY = 'motion';

// Ambient = runs forever or for more than 5 s, isn't a transition, and isn't inside [data-motion-keep].
function ambient(a) {
  if (typeof CSSTransition !== 'undefined' && a instanceof CSSTransition) return false;
  const el = a.effect && a.effect.target; if (el && el.closest && el.closest('[data-motion-keep]')) return false;
  const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
  return !t || t.endTime === Infinity || t.endTime > 5000;
}

export function motionSwitch(button, { storage = null, labels = ['Pause all motion', 'Play all motion'], catchNew = true, onChange } = {}) {
  const root = document.documentElement;
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  const label = button.querySelector('[data-motion-label]') || button;
  const subs = new Set();
  const heldVideos = new WeakSet();                  // only videos this switch paused are restarted by it
  const heldAnims = new Set();
  let paused = false;
  const hold = (a) => { a.pause(); heldAnims.add(a); };

  // Animations that start after the press are caught too: CSS ones on animationstart, Web Animations at birth.
  document.addEventListener('animationstart', (e) => {
    if (!paused) return;
    for (const a of document.getAnimations()) if (a.animationName === e.animationName && a.playState === 'running' && ambient(a)) hold(a);
  }, true);
  if (catchNew && Element.prototype.animate && !Element.prototype.animate.__motionSwitch) {
    const native = Element.prototype.animate;
    const wrapped = function (...args) { const a = native.apply(this, args); if (paused && ambient(a)) hold(a); return a; };
    wrapped.__motionSwitch = true; Element.prototype.animate = wrapped;
  }

  const saved = () => { const v = storage ? storage.get(KEY) : null; return v === 'paused' || v === 'on' ? v : null; };

  function apply(next, cause) {
    paused = next;
    root.dataset.motion = next ? 'paused' : 'on';
    label.textContent = next ? labels[1] : labels[0];
    // Web Animations and CSS animations already running. CSS transitions are left alone: they are the answer to a
    // hover or a press, not motion that starts on its own, and freezing one mid-way leaves a control half-drawn.
    for (const a of document.getAnimations()) {
      if (next && a.playState === 'running' && ambient(a)) hold(a);
      else if (!next && heldAnims.has(a)) a.play();
    }
    if (!next) heldAnims.clear();
    for (const v of document.querySelectorAll('video')) {
      if (v.closest('[data-motion-keep]') || (v.controls && !v.autoplay)) continue;   // a film the visitor started is theirs
      if (next && !v.paused) { v.pause(); heldVideos.add(v); }
      else if (!next && heldVideos.has(v)) { heldVideos.delete(v); v.play().catch(() => {}); }
    }
    if (window.gsap && gsap.globalTimeline) next ? gsap.globalTimeline.pause() : gsap.globalTimeline.resume();
    subs.forEach((fn) => fn(next));
    document.dispatchEvent(new CustomEvent('motionchange', { detail: { paused: next, cause } }));
    if (onChange) onChange(next, cause);
  }

  button.addEventListener('click', () => {
    const next = !paused;
    if (storage) storage.set(KEY, next ? 'paused' : 'on');
    apply(next, 'visitor');
  });
  // The OS setting decides only until the visitor chooses; their press wins from then on, in both directions.
  mq.addEventListener('change', () => { if (!saved()) apply(mq.matches, 'system'); });

  const s = saved();
  apply(s ? s === 'paused' : mq.matches, 'start');

  return {
    get paused() { return paused; },
    set(next) { if (storage) storage.set(KEY, next ? 'paused' : 'on'); apply(!!next, 'visitor'); },
    subscribe(fn) { subs.add(fn); fn(paused); return () => subs.delete(fn); },
    forget() { if (storage) storage.clear(KEY); apply(mq.matches, 'system'); },
  };
}

// A rAF loop that obeys the switch and stops when its element is off screen. draw(t) gets a clock that does not jump
// on resume (time spent paused or off screen is skipped). Call still() yourself for the designed paused frame.
export function motionLoop(el, draw, { motion, still } = {}) {
  let raf = 0, last = 0, t = 0, visible = true, paused = motion ? motion.paused : false;
  const frame = (now) => { if (last) t += Math.min(now - last, 100) / 1000; last = now; draw(t); raf = requestAnimationFrame(frame); };
  const sync = () => {
    const run = visible && !paused && !document.hidden;
    if (run && !raf) { last = 0; raf = requestAnimationFrame(frame); }
    if (!run && raf) { cancelAnimationFrame(raf); raf = 0; }
    if (paused && still) still(t);
  };
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); });
  io.observe(el);
  document.addEventListener('visibilitychange', sync);
  const off = motion ? motion.subscribe((p) => { paused = p; sync(); }) : null;
  sync();
  return { stop() { io.disconnect(); document.removeEventListener('visibilitychange', sync); if (off) off(); cancelAnimationFrame(raf); raf = 0; } };
}
