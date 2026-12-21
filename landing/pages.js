/* ── Roadmap and changelog rendering ───────────────────────────────────
   Shared chrome (sprite, top bar, footer) plus whichever feed the page
   asks for. Content comes from content.js, which is lifted from the
   app-shell page so both stay in step. */
(function () {
  'use strict';

  var R = window.SKYCORD_RENDER;
  var $ = function (s, r) { return (r || document).querySelector(s); };

  var SPRITE =
    '<symbol id="i-mark" viewBox="0 0 256 256"><path fill="currentColor" fill-rule="evenodd" d="M56,150A72,72 0 0 1 200,150V170A48,48 0 0 1 152,218H104A48,48 0 0 1 56,170ZM90,156a14,14 0 1 0 28,0a14,14 0 1 0 -28,0ZM138,156a14,14 0 1 0 28,0a14,14 0 1 0 -28,0ZM12,170V130A17,17 0 0 1 26.47,113.19A108,108 0 0 1 229.53,113.19A17,17 0 0 1 244,130V170A17,17 0 0 1 210,170V130A17,17 0 0 1 212.99,120.38A90,90 0 0 0 43.01,120.38A17,17 0 0 1 46,130V170A17,17 0 0 1 12,170Z"/></symbol>' +
    '<symbol id="i-chevron" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6"/></symbol>';

  // Pre-rendered pages (build-landing.mjs) arrive with the bar, footer and
  // feeds already in the HTML; only an empty host is filled here.
  function fill(el, html) { if (el && !el.firstElementChild) el.innerHTML = html; }

  function chrome(active) {
    // insertAdjacentHTML, not createElement('svg'): createElement makes an
    // HTML element called "svg" in the wrong namespace, and <use> then
    // resolves to nothing. Parsing markup puts it in the SVG namespace.
    document.body.insertAdjacentHTML('afterbegin',
      '<svg width="0" height="0" aria-hidden="true" style="position:absolute">' + SPRITE + '</svg>');
    fill($('#topbar'), R.topbar(active));
    fill($('#foot'), R.footer());
  }

  /* Everything below only adds to markup that is already complete: without this
     script the pages show every release and every card. */
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var W = window.SkycordWorld;
  var REDUCE = window.matchMedia('(prefers-reduced-motion: reduce)');
  var WIDE = window.matchMedia('(min-width: 1101px)');   // the version index is a rail here
  var EASE = 'cubic-bezier(.215,.61,.355,1)';
  function blur() { return getComputedStyle(document.documentElement).getPropertyValue('--fx-blur').trim() || '0px'; }
  function inView(el) { var r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }
  function onScroll(run) {
    var ticking = false;
    window.addEventListener('scroll', function () {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () { ticking = false; run(); });
    }, { passive: true });
  }
  var live;
  function announce(text) {
    if (!live) {
      live = document.createElement('p');
      live.className = 'sr-only';
      live.setAttribute('role', 'status');
      document.body.appendChild(live);
    }
    live.textContent = '';
    requestAnimationFrame(function () { live.textContent = text; });
  }

  /* ── Roadmap ──────────────────────────────────────────────────────── */
  function glideFold(fold) {
    var grid = $('.rm-grid', fold), running = null;
    $('summary', fold).addEventListener('click', function (e) {
      if (REDUCE.matches || !grid.animate) return;
      e.preventDefault();
      if (running) return;
      var opening = !fold.open;
      if (opening) fold.open = true;
      var full = { height: grid.offsetHeight + 'px', opacity: 1, filter: 'blur(0px)' };
      var shut = { height: '0px', opacity: 0, filter: 'blur(' + (blur() === '0px' ? '0px' : '2px') + ')' };
      grid.style.overflow = 'hidden';
      running = grid.animate(opening ? [shut, full] : [full, shut], { duration: 350, easing: EASE });
      running.onfinish = function () { if (!opening) fold.open = false; grid.style.overflow = ''; running = null; };
    });
  }

  function renderRoadmap(host) {
    fill(host, R.roadmap(window.SKYCORD_ROADMAP || []));
    var fold = $('#stage-shipped', host), chips = $('.stage-chips', host);
    if (fold) glideFold(fold);
    if (W) W.surface('.rm-grid', '.rm-card');

    // A link that names the folded stage opens it.
    function openFold() { if (fold && location.hash === '#stage-shipped') fold.open = true; }
    window.addEventListener('hashchange', openFold);
    openFold();

    if (!chips || !W) return;
    var pill = W.indicator(chips, null, 300, 30), stages = $$('.stage, .stage-fold', host), marked = null, held = 0;
    function mark(chip) {
      if (chip === marked) return;
      if (marked) marked.removeAttribute('aria-current');
      marked = chip;
      chip.setAttribute('aria-current', 'true');
      pill.to(chip);
    }
    function track() {
      if (Date.now() < held) return;
      var at = stages[0];
      stages.forEach(function (st) { if (st.getBoundingClientRect().top <= 160) at = st; });
      if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) at = stages[stages.length - 1];
      var chip = $('a[href="#' + at.id + '"]', chips);
      if (chip) mark(chip);
    }
    chips.addEventListener('click', function (e) {
      var chip = e.target.closest('.chip');
      if (!chip) return;
      if (fold && chip.getAttribute('data-stage') === 'shipped') fold.open = true;
      held = Date.now() + 900;               // the jump scrolls past the others
      mark(chip);
    });
    onScroll(track);
    track();
    if (document.fonts) document.fonts.ready.then(function () { if (marked) pill.to(marked); });
  }

  /* ── Changelog ────────────────────────────────────────────────────── */
  function renderChangelog(host) {
    var data = window.SKYCORD_RELEASES || [];
    fill(host, R.changelog(data));

    var lede = $('#changelog-lede'), glance = $('#changelog-glance');
    if (lede && data.length) lede.textContent = R.changelogLede(data);
    if (glance && data.length) glance.textContent = R.glance(data);

    var log = $('.log', host), rels = $$('.rel', log), empty = $('.log-empty', host);
    var seg = $('.seg', host), allBtn = $('.log-all', host);
    var index = $('.log-index', host), jump = $('.jump', host), list = $('.log-list', host);
    if (!log) return;

    function shownChanges(rel) { return $$('.ch', rel).filter(function (li) { return !li.hidden; }).length; }
    function setOpen(rel, open) {
      var b = $('.rel-toggle', rel);
      if (open) rel.setAttribute('data-open', ''); else rel.removeAttribute('data-open');
      b.setAttribute('aria-expanded', String(open));
      $('span', b).textContent = R.label(open, shownChanges(rel));
    }
    // For changes that should jump: many at once, or one a link asked for.
    function atOnce(change) {
      log.classList.add('no-glide');
      change();
      void log.offsetHeight;
      log.classList.remove('no-glide');
    }

    /* ── Filter by kind of change ── */
    var kind = 'all', turn = 0, leaving = [];
    var pill = W && seg ? W.indicator(seg, null, 300, 30) : null;
    function pressed() { return $('button[aria-pressed="true"]', seg); }
    if (pill) {
      pill.to(pressed());
      if (document.fonts) document.fonts.ready.then(function () { pill.to(pressed()); });
    }
    function matches(rel, k) { return k === 'all' || (rel.getAttribute('data-kinds') || '').split(' ').indexOf(k) >= 0; }
    function applyKind(k) {
      rels.forEach(function (rel) {
        rel.hidden = !matches(rel, k);
        $$('.ch', rel).forEach(function (li) { li.hidden = k !== 'all' && !$('.kind.' + k, li); });
        setOpen(rel, rel.hasAttribute('data-open'));
      });
      empty.hidden = rels.some(function (rel) { return !rel.hidden; });
    }
    function choose(k) {
      kind = k;
      $$('button', seg).forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-kind') === k)); });
      if (pill) pill.to(pressed());
    }
    // What leaves squeezes out, its neighbours close the gap, and what is now
    // showing unfolds row by row.
    function settle(before) {
      var glide = W.springCurve(260, 28), b = blur();
      var unfold = [{ opacity: 0, transform: 'translateX(8px)', filter: 'blur(' + b + ')' },
                    { opacity: 1, transform: 'none', filter: 'blur(0px)' }];
      rels.forEach(function (rel) {
        if (rel.hidden || !before.has(rel) || !inView(rel)) return;
        var dy = before.get(rel) - rel.getBoundingClientRect().top;
        if (Math.abs(dy) > 1) {
          rel.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], { duration: glide.durationMs, easing: glide.easing });
        }
      });
      var rows = rels.filter(function (rel) { return !rel.hidden && !before.has(rel) && inView(rel); })
        .concat($$('.rel[data-open] .ch', log).filter(function (li) { return !li.hidden && !li.closest('.rel').hidden && inView(li); }));
      rows.slice(0, 12).forEach(function (row, i) {
        row.animate(unfold, { duration: 300, delay: i * 33, easing: EASE, fill: 'backwards' });
      });
    }
    function setKind(k) {
      if (k === kind) return;
      choose(k);
      var mine = ++turn;
      leaving.forEach(function (a) { a.cancel(); });
      leaving = [];
      if (REDUCE.matches || !log.animate || !W) return applyKind(k);
      var before = new Map(), b = blur();
      rels.forEach(function (rel) { if (!rel.hidden) before.set(rel, rel.getBoundingClientRect().top); });
      leaving = rels.filter(function (rel) { return !rel.hidden && !matches(rel, k) && inView(rel); }).map(function (rel) {
        return rel.animate([{ opacity: 1, transform: 'none', filter: 'blur(0px)' },
                            { opacity: 0, transform: 'scale(.92)', filter: 'blur(' + b + ')' }],
          { duration: 160, easing: 'cubic-bezier(0,0,.58,1)', fill: 'forwards' });
      });
      Promise.all(leaving.map(function (a) { return a.finished.catch(function () {}); })).then(function () {
        if (mine !== turn) return;            // a newer choice has taken over
        applyKind(k);
        leaving.forEach(function (a) { a.cancel(); });
        leaving = [];
        settle(before);
      });
    }

    /* ── Expand all, copy a link ── */
    function toggleAll() {
      var open = allBtn.getAttribute('data-all') === 'open';
      atOnce(function () { rels.forEach(function (rel) { setOpen(rel, open); }); });
      allBtn.setAttribute('data-all', open ? 'close' : 'open');
      allBtn.textContent = open ? 'Collapse all' : 'Expand all';
    }
    function label(el, text) { if (W) W.swapLabel(el, text); else el.textContent = text; }
    function say(a, text, spoken) {
      var span = $('span', a);
      clearTimeout(a._t);
      label(span, text);
      announce(spoken);
      a._t = setTimeout(function () { label(span, 'Copy link'); }, 1800);
    }
    function copyLink(a) {
      var hash = a.getAttribute('href');
      history.replaceState(null, '', hash);
      // The address bar holds the link either way; say so when copying is refused.
      function held() { say(a, 'In URL bar', 'The link is in the address bar'); }
      if (!navigator.clipboard) return held();
      navigator.clipboard.writeText(location.href.split('#')[0] + hash)
        .then(function () { say(a, 'Copied', 'Link copied'); }, held);
    }

    /* ── The version index, and links to one release ── */
    var rest = null, reading = null, mark = null;
    if (list && W) {
      rest = W.surface('.log-list', '.log-list a', {
        rest: function (group) { return $('a[aria-current="true"]', group); }
      });
    }
    function track() {
      var at = null;
      for (var i = 0; i < rels.length; i++) {
        if (rels[i].hidden) continue;
        if (!at) at = rels[i];
        if (rels[i].getBoundingClientRect().top <= 140) at = rels[i]; else break;
      }
      if (!at || at === reading || !list) return;
      reading = at;
      if (mark) mark.removeAttribute('aria-current');
      mark = $('a[href="#' + at.id + '"]', list);
      if (!mark) return;
      mark.setAttribute('aria-current', 'true');
      if (!jump.open) return;
      if (WIDE.matches) {
        var r = mark.getBoundingClientRect(), box = index.getBoundingClientRect();
        if (r.top < box.top + 8 || r.bottom > box.bottom - 8) index.scrollTop += r.top - box.top - box.height / 2;
      }
      if (rest) rest.rest(list);
    }
    // `now` is for the first arrival: a smooth scroll started while the page is
    // still loading gets dropped.
    function openFromHash(now) {
      var id = location.hash.slice(1), rel = id && document.getElementById(id);
      if (!rel || !rel.classList.contains('rel')) return;
      if (rel.hidden) { turn++; choose('all'); applyKind('all'); }
      atOnce(function () { setOpen(rel, true); });
      rel.scrollIntoView({ behavior: now === true ? 'instant' : 'auto' });
      track();   // an instant jump during load raises no scroll event to do this
    }
    function rail() {
      if (!jump) return;
      jump.open = WIDE.matches;
      reading = null;
      track();
    }

    host.addEventListener('click', function (e) {
      var t = e.target.closest('.rel-toggle, [data-copy-link], .seg button, .log-all, .log-list a');
      if (!t) return;
      if (t.classList.contains('rel-toggle')) return setOpen(t.closest('.rel'), t.getAttribute('aria-expanded') !== 'true');
      if (t.hasAttribute('data-copy-link')) { e.preventDefault(); return copyLink(t); }
      if (t.hasAttribute('data-kind')) return setKind(t.getAttribute('data-kind'));
      if (t === allBtn) return toggleAll();
      // A version in the index: open it even if the address already names it.
      e.preventDefault();
      history.pushState(null, '', t.getAttribute('href'));
      if (!WIDE.matches) jump.open = false;
      openFromHash();
    });
    window.addEventListener('hashchange', openFromHash);
    WIDE.addEventListener('change', rail);
    onScroll(track);
    rail();
    openFromHash(true);
    if (document.readyState !== 'complete') window.addEventListener('load', function () { openFromHash(true); }, { once: true });
  }

  // The logo in the header is a persona-icons character, like on the home page.
  // It loads after the page is usable, and not at all when motion is unwanted.
  function mascot() {
    if (REDUCE.matches || !$('.hero-mark[data-persona]')) return;
    import('/vendor/persona-icons-0.1.js').then(function (m) { m.mountPersonas(); }).catch(function () {});
  }

  function mount() {
    var rm = $('#roadmap-feed'), cl = $('#changelog-feed');
    chrome(rm ? 'roadmap' : 'changelog');
    if (rm) renderRoadmap(rm);
    if (cl) renderChangelog(cl);
    mascot();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
