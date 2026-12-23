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

  function linkList(active) {
    return LINKS.map(function (l) {
      return '<a href="' + l[0] + '"' + (l[1].toLowerCase() === active ? ' aria-current="page"' : '') + '>' + l[1] + '</a>';
    }).join('');
  }

  // Below 900px the links leave the bar. A <details> holds them there, so the
  // menu opens and closes with no script; world.js only adds the motion.
  function topbar(active) {
    return '<div class="shell bar">' + brand('brand-eyes-top') +
      '<nav class="links" aria-label="Sections">' + linkList(active) + '</nav>' +
      '<a class="btn pill" href="https://app.skycord.xyz">Open Skycord</a>' +
      '<details class="menu"><summary class="menu-btn" aria-label="Menu">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M4 8h16M4 16h16"/></svg>' +
      '</summary><div class="menu-sheet"><nav aria-label="Menu links">' + linkList(active) + '</nav></div></details>' +
    '</div>';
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

  function card(r) {
    return '<article class="rm-card"><h3>' + r.title + '</h3><ul>' +
      r.items.map(function (i) { return '<li>' + i + '</li>'; }).join('') +
    '</ul></article>';
  }

  // Chips first (they jump to a stage and say how many cards it has), then the
  // stages. "Live now" is the long one, so it is a closed <details>: the cards
  // are in the page for a crawler and for a reader who opens it, and out of the
  // way for everyone else.
  function roadmap(data) {
    var present = STAGES.filter(function (st) {
      return data.some(function (r) { return r.stage === st[0]; });
    });
    var chips = '<nav class="stage-chips" aria-label="Stages">' + present.map(function (st) {
      var n = data.filter(function (r) { return r.stage === st[0]; }).length;
      return '<a class="chip" href="#stage-' + st[0] + '" data-stage="' + st[0] + '">' + st[1] +
             '<span class="n">' + n + '</span></a>';
    }).join('') + '</nav>';
    return chips + present.map(function (st) {
      var cards = data.filter(function (r) { return r.stage === st[0]; });
      var grid = '<div class="rm-grid">' + cards.map(card).join('') + '</div>';
      if (st[0] === 'shipped') {
        return '<details class="stage-fold" id="stage-shipped">' +
          '<summary class="stage-title" data-stage="shipped"><span class="dot"></span>' + st[1] +
          '<span class="n">' + cards.length + '</span></summary>' + grid + '</details>';
      }
      return '<section class="stage" id="stage-' + st[0] + '">' +
        '<h2 class="stage-title" data-stage="' + st[0] + '"><span class="dot"></span>' + st[1] + '</h2>' +
        grid + '</section>';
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

  // "v0.24.0" -> "v0-24-0": an id a link can name, with no dots to trip a selector.
  function relId(v) { return String(v).replace(/\./g, '-'); }

  var KIND_ORDER = ['add', 'imp', 'fix'];
  var KIND_WORD = { add: 'added', imp: 'improved', fix: 'fixed' };

  // "15 changes: 12 added, 1 improved, 2 fixed". Counted from the data, never typed.
  function countLine(items) {
    var by = { add: 0, imp: 0, fix: 0 };
    items.forEach(function (c) { by[c[0]]++; });
    var parts = KIND_ORDER.filter(function (k) { return by[k]; })
      .map(function (k) { return by[k] + ' ' + KIND_WORD[k]; });
    return items.length + ' change' + (items.length === 1 ? '' : 's') + ': ' + parts.join(', ');
  }

  function glance(data) {
    return 'Latest ' + data[0].v + ', ' + data[0].date;   // the lede already counts them
  }

  function kindsOf(items) {
    return KIND_ORDER.filter(function (k) { return items.some(function (c) { return c[0] === k; }); }).join(' ');
  }

  // The filter, expand-all and the version index are plain markup over a fully
  // rendered list: without script they stay hidden (pages.css shows them under
  // .js), and nothing is missing from the page.
  function logTools() {
    return '<div class="log-tools">' +
      '<div class="seg" role="group" aria-label="Show changes of one kind">' +
        '<button type="button" data-kind="all" aria-pressed="true">All</button>' +
        '<button type="button" data-kind="add" aria-pressed="false">Added</button>' +
        '<button type="button" data-kind="imp" aria-pressed="false">Improved</button>' +
        '<button type="button" data-kind="fix" aria-pressed="false">Fixed</button>' +
      '</div>' +
      '<button class="log-all" type="button" data-all="open">Expand all</button>' +
    '</div>' +
    '<p class="log-empty" hidden>Nothing of that kind yet.</p>';
  }

  // Grouped by minor series (0.24, 0.23, ...), newest first as the data is.
  function logIndex(data) {
    var groups = [], seen = {};
    data.forEach(function (r) {
      var g = String(r.v).replace(/^v/, '').split('.').slice(0, 2).join('.');
      if (!seen[g]) { seen[g] = []; groups.push([g, seen[g]]); }
      seen[g].push(r);
    });
    return '<nav class="log-index" aria-label="Versions"><details class="jump"><summary>Jump to a version</summary><div class="log-list"><ol>' +
      groups.map(function (g) {
        return '<li><b>' + g[0] + '</b><ul>' + g[1].map(function (r) {
          return '<li><a href="#' + relId(r.v) + '">' + r.v + '</a></li>';
        }).join('') + '</ul></li>';
      }).join('') + '</ol></div></details></nav>';
  }

  function changelog(data) {
    return '<div class="log-layout">' + logIndex(data) + '<div class="log-main">' + logTools() + '<ol class="log">' + data.map(function (r, n) {
      var id = 'rel-' + n, open = n === 0, count = r.items.length, rid = relId(r.v);
      return '<li class="rel" id="' + rid + '" data-kinds="' + kindsOf(r.items) + '"' + (open ? ' data-open' : '') + '>' +
        '<span class="rel-node" aria-hidden="true"></span>' +
        '<div class="rel-rail">' +
          '<span class="ver">' + r.v + '</span>' +
          '<time class="rel-date">' + r.date + (r.time ? '<span class="rel-time"><br>' + r.time + '</span>' : '') + '</time>' +
          '<a class="rel-anchor" href="#' + rid + '" data-copy-link aria-label="Copy link to ' + r.v + '"><span>Copy link</span></a>' +
        '</div>' +
        '<div class="rel-main">' +
          '<h2 class="rel-title">' + r.title + '</h2>' +
          '<p class="rel-count">' + countLine(r.items) + '</p>' +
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
    }).join('') + '</ol></div></div>';
  }

  // The intro says what the page holds, rather than restating its title.
  function changelogLede(data) {
    return data.length + ' releases, newest first. Every one of them is a thing ' +
           'that was wrong, or missing, and now is not.';
  }

  return {
    topbar: topbar, footer: footer, roadmap: roadmap, changelog: changelog, changelogLede: changelogLede,
    label: label, relId: relId, countLine: countLine, glance: glance
  };
});
