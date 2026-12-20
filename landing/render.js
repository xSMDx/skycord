/* ── Markup for the roadmap, changelog, top bar and footer ─────────────
   Pure functions from data to HTML strings, shared by two callers:
   pages.js, in the browser, and build-landing.mjs, at deploy time, which
   writes the same markup into the raw HTML so a crawler that does not run
   JavaScript still reads the pages. One source, so the two cannot drift.
   content.js is ours, so its strings are markup, not input. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SKYCORD_RENDER = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The live mark, inlined rather than <use>d: shadow content is unreachable to
  // both querySelector and CSS, which silently kills the eye tracking. The bar
  // and the footer each get one, so each needs its own mask id.
  function brand(id) {
    return '<a class="brand" href="/" aria-label="Skycord">' +
      '<span class="brand-mark">' +
        '<svg viewBox="0 0 256 256" aria-hidden="true"><mask id="' + id + '" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256"><rect width="256" height="256" fill="#fff"/><g class="eyes"><circle class="eye" cx="104" cy="156" r="14"/><circle class="eye" cx="152" cy="156" r="14"/></g></mask><path fill="currentColor" mask="url(#' + id + ')" d="M56,150A72,72 0 0 1 200,150V170A48,48 0 0 1 152,218H104A48,48 0 0 1 56,170ZM12,170V130A17,17 0 0 1 26.47,113.19A108,108 0 0 1 229.53,113.19A17,17 0 0 1 244,130V170A17,17 0 0 1 210,170V130A17,17 0 0 1 212.99,120.38A90,90 0 0 0 43.01,120.38A17,17 0 0 1 46,130V170A17,17 0 0 1 12,170Z"/></svg>' +
      '</span><b>Skycord</b>' +
    '</a>';
  }

  var LINKS = [
    ['/#features', 'Features'], ['/#selfhost', 'Self-host'],
    ['/roadmap/', 'Roadmap'], ['/changelog/', 'Changelog'],
    ['https://github.com/xSMDx/skycord', 'Source']
  ];

  function topbar(active) {
    return '<div class="shell bar">' + brand('brand-eyes-top') +
      '<nav class="links" aria-label="Sections">' +
        LINKS.map(function (l) {
          return '<a href="' + l[0] + '"' + (l[1].toLowerCase() === active ? ' aria-current="page"' : '') + '>' + l[1] + '</a>';
        }).join('') +
      '</nav><a class="btn pill" href="https://app.skycord.xyz">Open Skycord</a></div>';
  }

  function footer() {
    return '<div class="shell foot-in">' + brand('brand-eyes-foot') +
      '<nav aria-label="Footer">' +
        '<a href="https://app.skycord.xyz">Open the app</a><a href="/#selfhost">Self-host</a>' +
        '<a href="/roadmap/">Roadmap</a><a href="/changelog/">Changelog</a>' +
        '<a href="https://github.com/xSMDx/skycord" rel="noopener">Source</a>' +
      '</nav><span class="foot-note">Built by SMD · AGPL</span></div>';
  }

  /* ── Roadmap ─────────────────────────────────────────────────────── */
  var STAGES = [['now', 'Building now'], ['next', 'Next up'], ['idea', 'Being looked at'], ['shipped', 'Live now']];

  function roadmap(data) {
    return STAGES.map(function (st) {
      var cards = data.filter(function (r) { return r.stage === st[0]; });
      if (!cards.length) return '';
      return '<section class="stage">' +
        '<h2 class="stage-title" data-stage="' + st[0] + '"><span class="dot"></span>' + st[1] + '</h2>' +
        '<div class="rm-grid">' + cards.map(function (r) {
          return '<article class="rm-card"><h3>' + r.title + '</h3><ul>' +
            r.items.map(function (i) { return '<li>' + i + '</li>'; }).join('') +
          '</ul></article>';
        }).join('') + '</div></section>';
    }).join('');
  }

  /* ── Changelog ───────────────────────────────────────────────────── */
  var KIND = { add: 'Added', imp: 'Improved', fix: 'Fixed' };

  // **…** marks the line a host has to act on.
  function strong(text) {
    return text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }

  function label(open, n) {
    return (open ? 'Hide' : 'Show') + ' ' + n + ' change' + (n === 1 ? '' : 's');
  }

  function changelog(data) {
    return '<ol class="log">' + data.map(function (r, n) {
      var id = 'rel-' + n, open = n === 0, count = r.items.length;
      return '<li class="rel"' + (open ? ' data-open' : '') + '>' +
        '<span class="rel-node" aria-hidden="true"></span>' +
        '<div class="rel-rail">' +
          '<span class="ver">' + r.v + '</span>' +
          '<time class="rel-date">' + r.date + (r.time ? '<span class="rel-time"><br>' + r.time + '</span>' : '') + '</time>' +
        '</div>' +
        '<div class="rel-main">' +
          '<h2 class="rel-title">' + r.title + '</h2>' +
          '<div class="changes-wrap"><div>' +
            '<ul class="changes" id="' + id + '">' +
              r.items.map(function (c) {
                return '<li class="ch"><span class="kind ' + c[0] + '">' + KIND[c[0]] +
                       '</span><p>' + strong(c[1]) + '</p></li>';
              }).join('') +
            '</ul>' +
          '</div></div>' +
          '<button class="rel-toggle" type="button" aria-expanded="' + open + '" aria-controls="' + id + '">' +
            '<svg aria-hidden="true"><use href="#i-chevron"/></svg>' +
            '<span>' + label(open, count) + '</span>' +
          '</button>' +
        '</div>' +
      '</li>';
    }).join('') + '</ol>';
  }

  // The intro says what the page holds, rather than restating its title.
  function changelogLede(data) {
    return data.length + ' releases, newest first. Every one of them is a thing ' +
           'that was wrong, or missing, and now is not.';
  }

  return { topbar: topbar, footer: footer, roadmap: roadmap, changelog: changelog, changelogLede: changelogLede, label: label };
});
