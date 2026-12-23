/* ── The home page, moving ────────────────────────────────────────────
   Everything here is extra. The page is complete without this file; it
   runs only when the visitor allows motion (the inline script in <head>
   decides, and holds the hero still until this takes over).

   Two libraries, one job each, so they never fight over an element:
     Motion   — springs and scroll: the hero's opening (headline, then the
                scene, then the crew popping in), the panels arriving, and
                the working app standing up as it scrolls in.
     Anime.js — the install command typing itself.
   The working app's own states (channels, calls, settings) are CSS
   transitions driven by app-demo.js, and the characters are driven by the
   persona-icons engine (home.js), so both work with or without this file.
   Both libraries are vendored in vendor/ (see vendor/README.md). */

const REDUCE = matchMedia('(prefers-reduced-motion: reduce)');
const html = document.documentElement;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* Whatever happens, nothing stays hidden. Called on success, on failure,
   and if reduced motion is switched on mid-visit. */
function release() {
  clearTimeout(window.__animTimer);
  html.classList.remove('anim');
}
function settle(el) {
  el.removeAttribute('data-held');
  el.style.opacity = ''; el.style.transform = ''; el.style.filter = '';
}
function unhideAll() {
  $$('[data-held]').forEach(settle);
  release();
}
/* Hold an element at its start state before the hold class goes, so the
   handover from CSS to script never shows a frame of the final layout. */
function hold(el) { el.style.opacity = '0'; el.setAttribute('data-held', ''); return el; }

if (!REDUCE.matches) {
  Promise.all([import('./vendor/anime-4.5.0.js'), import('./vendor/motion-14.9.0.js')])
    .then(([anime, motion]) => start(anime, motion))
    .catch((err) => { unhideAll(); console.warn('site-motion: running without motion', err); });
}

function start(anime, motion) {
  const { animate: aAnimate } = anime;
  const { animate: mAnimate, scroll, inView, spring: motionSpring } = motion;
  // Reduced motion may have been switched on while the modules were loading: the
  // change listener below is only added in here, so it would never fire.
  if (REDUCE.matches) { unhideAll(); return; }
  const stops = [];   // teardown for reduced motion switched on later
  const running = []; // animations in flight, so the teardown can halt them too
  const halt = (a) => { try { (a.stop || a.pause || a.cancel).call(a); } catch (e) { /* already finished */ } };

  const h1 = $('[data-split]');
  const stage = $('#stage');
  if (!h1 || !stage) { release(); return; }

  /* Late: the 2.5 s safety timer already showed the page, and the visitor
     may be reading it. Never hide what is on screen to replay it — keep
     only the parts that add motion to a page already there (scroll). */
  const late = !html.classList.contains('anim');
  const panels = late ? [] : $$('.c-panel');

  /* ── Springs ───────────────────────────────────────────────────────
     The house arrival for everything that arrives; the crew get the
     livelier one. The blur is the site's one switch (world.css), 0 when
     the visitor asks for less transparency. */
  const ARRIVE = { stiffness: 180, damping: 21.5 };
  const CREW = { stiffness: 250, damping: 19 };
  const blur = parseFloat(getComputedStyle(html).getPropertyValue('--fx-blur')) || 0;

  function arrive(el, from, to, delay, spring = ARRIVE, focus = blur) {
    const frames = { opacity: [0, 1], transform: [from, to] };
    if (focus) frames.filter = [`blur(${focus}px)`, 'blur(0px)'];
    const a = mAnimate(el, frames, { type: motionSpring, ...spring, delay });
    running.push(a);
    a.then(() => settle(el));
  }

  /* ── Hero: the opening ─────────────────────────────────────────── */
  if (!late) {
    // Each word rises on its own; the headline's text stays what it was.
    const words = h1.textContent.trim().split(/\s+/).map((word) => {
      const span = document.createElement('span');
      span.className = 'w';
      span.textContent = word;
      return span;
    });
    h1.textContent = '';
    words.forEach((span, i) => h1.append(...(i ? [' ', span] : [span])));
    words.forEach(hold);
    const copy = ['.c-lede', '.c-hero .cta-row', '.c-meta'].map((s) => hold($(s)));
    const device = ['.c-mon', '.c-phone-in'].map((s) => hold($(s)));   // the phone's own tilt stays on its parent
    const crew = $$('.c-scene .pc').map(hold);
    panels.forEach(hold);
    release();

    words.forEach((el, i) => arrive(el, 'translateY(0.45em)', 'translateY(0em)', i * 0.033));
    const after = words.length * 0.033;   // the rest follows the headline
    copy.forEach((el, i) => arrive(el, 'translateY(16px)', 'translateY(0px)', after + i * 0.033));
    device.forEach((el, i) => arrive(el, `translateY(${[56, 64][i]}px)`, 'translateY(0px)', after + i * 0.033));
    crew.forEach((el, i) => arrive(el, 'scale(0.7)', 'scale(1)', 0.3 + i * 0.09, CREW, 0));
  }

  /* ── The working app stands up as you scroll to it ─────────────────
     It starts tipped back, as if lying on the desk, and stands up as it
     reaches the middle of the screen. Wide screens only: on a phone it is
     the thing you touch, and a scaled-down stage would shrink its 48px
     tabs under the 44px minimum. */
  if (matchMedia('(min-width: 761px)').matches) {
    stops.push(scroll(
      mAnimate(stage, { transform: ['rotateX(14deg) scale(.95)', 'rotateX(0deg) scale(1)'] }, { ease: 'linear' }),
      { target: stage, offset: ['start end', 'center center'] }
    ));
  }

  /* ── Panels spring in as they arrive ───────────────────────────────── */
  panels.forEach((panel) => {
    stops.push(inView(panel, () => {
      arrive(panel, 'translateY(40px)', 'translateY(0px)', 0);
    }, { amount: 0.12 }));
  });

  /* ── The install command types itself, once ──────────────────────── */
  const cmd = $('#term-cmd');
  if (cmd && !late) {    // late: the command is already on screen, leave it
    // Cleared up front, or it would show whole for a moment and snap back;
    // the Copy button and the .sr-only copy always carry the whole command.
    const full = cmd.textContent;
    cmd.textContent = '';
    stops.push(inView(cmd, () => {
      const n = { c: 0 };
      running.push(aAnimate(n, { c: full.length, duration: 1500, ease: 'linear',
        onUpdate: () => { cmd.textContent = full.slice(0, Math.round(n.c)); },
        onComplete: () => { cmd.textContent = full; } }));
    }, { amount: 0.6 }));
  }

  /* ── Printing ──────────────────────────────────────────────────────
     Paper has no scroll to reveal anything: the whole command goes in
     before the page is printed (home.css shows any panel still waiting). */
  window.addEventListener('beforeprint', () => {
    if (cmd) cmd.textContent = cmd.nextElementSibling.textContent;
  });

  /* ── Teardown if motion is switched off mid-visit ─────────────────── */
  REDUCE.addEventListener('change', () => {
    if (!REDUCE.matches) return;
    stops.forEach((s) => { try { typeof s === 'function' ? s() : s && s.stop && s.stop(); } catch (e) { /* already gone */ } });
    running.forEach(halt);
    $$('#stage, .c-panel').forEach((el) => { el.style.transform = ''; el.style.filter = ''; });
    if (cmd) cmd.textContent = cmd.nextElementSibling.textContent;
    unhideAll();
  });

  window.__motionReady = true;
}
