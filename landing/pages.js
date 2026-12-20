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

  /* ── Roadmap ─────────────────────────────────────────────────────── */
  function renderRoadmap(host) {
    fill(host, R.roadmap(window.SKYCORD_ROADMAP || []));
  }

  /* ── Changelog ───────────────────────────────────────────────────── */
  function renderChangelog(host) {
    var data = window.SKYCORD_RELEASES || [];
    fill(host, R.changelog(data));

    var lede = $('#changelog-lede');
    if (lede && data.length) lede.textContent = R.changelogLede(data);

    host.addEventListener('click', function (e) {
      var b = e.target.closest('.rel-toggle');
      if (!b) return;
      var rel = b.closest('.rel');
      var open = b.getAttribute('aria-expanded') !== 'true';
      b.setAttribute('aria-expanded', String(open));
      if (open) rel.setAttribute('data-open', ''); else rel.removeAttribute('data-open');
      var n = document.getElementById(b.getAttribute('aria-controls')).children.length;
      $('span', b).textContent = R.label(open, n);
    });
  }

  function mount() {
    var rm = $('#roadmap-feed'), cl = $('#changelog-feed');
    chrome(rm ? 'roadmap' : 'changelog');
    if (rm) renderRoadmap(rm);
    if (cl) renderChangelog(cl);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
