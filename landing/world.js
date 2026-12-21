/* ── The shared world: the gliding highlight and the phone menu ─────────
   Plain script, on the home page, the changelog and the roadmap. Nothing here
   is needed to read or use a page: the menu is a <details>, and the highlight
   is decoration for a mouse or a pen. Everything is delegated from the
   document, so a top bar that pages.js writes later still works. */
(function () {
  'use strict';

  var REDUCE = typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };

  /** Where the highlight goes: the item's box in its group's coordinates, grown by `pad` per side. */
  function highlightBox(item, group, pad) {
    var p = pad || { x: 0, y: 0 };
    return {
      x: item.left - group.left - p.x,
      y: item.top - group.top - p.y,
      w: item.width + 2 * p.x,
      h: item.height + 2 * p.y
    };
  }

  /* A spring over a few numbers that keeps its velocity when retargeted, which
     is what something following the pointer needs. */
  function spring(stiffness, damping, apply) {
    var x = null, v = null, target = null, raf = 0, last = 0;
    function zero() { return 0; }
    function frame(now) {
      var dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now;
      var steps = Math.max(1, Math.ceil(dt * 240)), h = dt / steps, moving = false, s, i;
      for (s = 0; s < steps; s++) for (i = 0; i < x.length; i++) {
        v[i] += (-stiffness * (x[i] - target[i]) - damping * v[i]) * h;
        x[i] += v[i] * h;
      }
      for (i = 0; i < x.length; i++) if (Math.abs(x[i] - target[i]) > 0.05 || Math.abs(v[i]) > 0.5) moving = true;
      if (!moving) { x = target.slice(); v = x.map(zero); }
      apply(x);
      raf = moving ? requestAnimationFrame(frame) : 0;
    }
    function jump(t) {
      cancelAnimationFrame(raf); raf = 0;
      x = t.slice(); target = t.slice(); v = t.map(zero);
      apply(x);
    }
    return {
      jump: jump,
      to: function (t) {
        if (!x) return jump(t);
        target = t.slice();
        if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
      }
    };
  }

  /* A lit box that lives inside a group and glides from item to item: the
     hover surface, and the selected pill of a segmented control. The first time
     it appears it is placed, not flown in. */
  function indicator(group, pad, stiffness, damping) {
    var el = document.createElement('span');
    el.className = 'hl';
    el.setAttribute('aria-hidden', 'true');
    group.insertBefore(el, group.firstChild);
    var sp = spring(stiffness || 500, damping || 40, function (b) {
      el.style.transform = 'translate(' + b[0] + 'px,' + b[1] + 'px)';
      el.style.width = b[2] + 'px';
      el.style.height = b[3] + 'px';
    });
    return {
      el: el,
      to: function (item) {
        var b = highlightBox(item.getBoundingClientRect(), group.getBoundingClientRect(), pad);
        var box = [b.x - group.clientLeft, b.y - group.clientTop, b.w, b.h];
        if (REDUCE.matches || !el.classList.contains('on')) sp.jump(box); else sp.to(box);
        el.classList.add('on');
      },
      off: function () { el.classList.remove('on'); }
    };
  }

  /* One surface that glides to the hovered item of a group (500/40), for a
     mouse or a pen. It fades in where it is first needed, and 200ms after the
     pointer leaves it fades out, or goes back to the item `rest` names (the
     version you are reading, say). */
  function surface(groupSelector, itemSelector, opts) {
    var o = opts || {}, lit = new WeakMap();
    function state(group) {
      var st = lit.get(group);
      if (!st) { st = indicator(group, o.pad, o.stiffness, o.damping); st.timer = 0; st.over = false; lit.set(group, st); }
      return st;
    }
    function settle(group, st) {
      var item = o.rest && o.rest(group);
      if (item) st.to(item); else st.off();
    }
    document.addEventListener('pointerover', function (e) {
      if (e.pointerType === 'touch' || !e.target.closest) return;
      var item = e.target.closest(itemSelector);
      var group = item && item.closest(groupSelector);
      if (!group) return;
      var st = state(group);
      clearTimeout(st.timer);
      st.over = true;
      st.to(item);
    });
    document.addEventListener('pointerout', function (e) {
      var group = e.target.closest && e.target.closest(groupSelector);
      var st = group && lit.get(group);
      if (!st || (e.relatedTarget && group.contains(e.relatedTarget))) return;
      clearTimeout(st.timer);
      st.over = false;
      st.timer = setTimeout(function () { settle(group, st); }, 200);
    });
    return {
      /* The resting item changed (scrolled, clicked): move there, unless the pointer has it. */
      rest: function (group) {
        var st = state(group);
        if (!st.over) settle(group, st);
      }
    };
  }

  /* A palette spring as a linear() easing and its settle time, for script
     animations (the same sampling as the tokens in world.css). */
  function springCurve(stiffness, damping) {
    var w0 = Math.sqrt(stiffness), z = damping / (2 * Math.sqrt(stiffness));
    var T = z < 0.999 ? Math.log(500) / (z * w0) : z <= 1.001 ? 9 / w0 : Math.log(500) / (w0 * (z - Math.sqrt(z * z - 1)));
    T = Math.min(T, 3);
    function x(t) {
      var wd;
      if (z < 0.999) { wd = w0 * Math.sqrt(1 - z * z); return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t)); }
      if (z <= 1.001) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
      wd = w0 * Math.sqrt(z * z - 1);
      return 1 - Math.exp(-z * w0 * t) * (Math.cosh(wd * t) + (z * w0 / wd) * Math.sinh(wd * t));
    }
    var pts = [];
    for (var i = 0; i <= 64; i++) pts.push(+(i === 64 ? 1 : x((i / 64) * T)).toFixed(4));
    return { durationMs: Math.round(T * 1000), easing: 'linear(' + pts.join(', ') + ')' };
  }

  /* A label that changes letter by letter: the letters that differ slide up into
     blur while the new ones rise out of it, 290ms each, 58ms apart. */
  function swapLabel(el, to) {
    var from = el.getAttribute('data-label') || el.textContent;
    el.setAttribute('data-label', to);
    clearTimeout(el._swap);
    if (REDUCE.matches || !el.animate) { el.textContent = to; return; }
    el.textContent = '';
    var n = Math.max(from.length, to.length), slots = [], i;
    for (i = 0; i < n; i++) {
      var a = from.charAt(i), b = to.charAt(i);
      if (a === b) { el.appendChild(document.createTextNode(a)); continue; }
      var slot = document.createElement('span'), out = document.createElement('span'), inn = document.createElement('span');
      slot.className = 'swap';
      out.textContent = a; inn.textContent = b;
      out.setAttribute('aria-hidden', 'true');
      slot.appendChild(out); slot.appendChild(inn); el.appendChild(slot);
      slots.push([slot, out, inn]);
    }
    var blur = getComputedStyle(document.documentElement).getPropertyValue('--fx-blur').trim() || '0px';
    slots.forEach(function (s, k) {
      var timing = { duration: 290, delay: 58 * k, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' };
      var wa = s[1].offsetWidth, wb = s[2].offsetWidth;
      s[0].animate([{ width: wa + 'px' }, { width: wb + 'px' }], timing);
      s[1].animate([{ transform: 'none', opacity: 1, filter: 'blur(0px)' },
                    { transform: 'translateY(-50%)', opacity: 0, filter: 'blur(' + blur + ')' }], timing);
      s[2].animate([{ transform: 'translateY(50%)', opacity: 0, filter: 'blur(' + blur + ')' },
                    { transform: 'none', opacity: 1, filter: 'blur(0px)' }], timing);
    });
    el._swap = setTimeout(function () { el.textContent = to; }, 290 + 58 * Math.max(0, slots.length - 1) + 20);
  }

  /* The menu opens by itself (<details>) with its CSS entrance. This adds the
     way out: tapping outside, a link, the button again, or Escape, and the
     sheet leaves into blur the way it came. */
  function menu() {
    var closing = null;
    function close(d, refocus) {
      if (closing === d || !d.open) return;
      var sheet = d.querySelector('.menu-sheet');
      function done() {
        d.open = false; closing = null;
        if (refocus) d.querySelector('summary').focus();
      }
      if (!sheet || !sheet.animate) return done();
      closing = d;
      var blur = getComputedStyle(document.documentElement).getPropertyValue('--fx-blur').trim() || '0px';
      var frames = REDUCE.matches
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [{ opacity: 1, transform: 'none', filter: 'blur(0px)' },
           { opacity: 0, transform: 'scale(.92)', filter: 'blur(' + blur + ')' }];
      var out = sheet.animate(frames, { duration: 160, easing: 'cubic-bezier(0,0,.58,1)', fill: 'forwards' });
      out.onfinish = function () { done(); out.cancel(); };
    }
    function openMenus() { return Array.prototype.slice.call(document.querySelectorAll('.menu[open]')); }
    document.addEventListener('click', function (e) {
      if (!e.target.closest) return;
      var summary = e.target.closest('.menu > summary');
      if (summary) {
        if (summary.parentNode.open) { e.preventDefault(); close(summary.parentNode, false); }
        return;
      }
      openMenus().forEach(function (d) {
        if (!d.contains(e.target) || e.target.closest('.menu-sheet a')) close(d, false);
      });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') openMenus().forEach(function (d) { close(d, true); });
    });
  }

  window.SkycordWorld = {
    highlightBox: highlightBox, indicator: indicator, surface: surface,
    springCurve: springCurve, swapLabel: swapLabel
  };

  if (typeof document !== 'undefined') {
    surface('.links', '.links a', { pad: { x: 12, y: -4 } });
    menu();
  }
})();
