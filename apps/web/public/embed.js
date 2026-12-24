/*
 * Guestit booking widget on a restaurant's own site (FEAT-021 item 7; register
 * DR-146, DR-158). The widget editor gives the code to paste:
 *
 *   <script src="https://book.guestit.nl/embed.js" data-guestit="<slug>"
 *           data-placement="floating|own_button|embedded" async></script>
 *
 * - floating: a button in the bottom corner opens the booking page in a panel;
 * - own_button: every element with data-guestit-open on the page opens it;
 * - embedded: the booking page sits where the script tag is.
 * The page is the published widget at /embed/<slug>, which only the
 * location's allowed hosts may frame. The button label and corner follow the
 * published design (data-label and data-position are the fallback). No
 * cookies. Only when the restaurant lets the panel open by itself (DR-204) a
 * mark in the tab's sessionStorage says that it was open during this visit.
 *
 * B37 (21-12-2026, product owner): the floating button and the panel around
 * the widget wear guestit. one (linen, graphite, action blue); the panel grows
 * out of the button: a side panel on a wide screen, a sheet from below on a
 * phone. Inside the panel the widget keeps the restaurant's own design.
 * Everything this script adds carries the gi- prefix and one <style> element,
 * so it never touches the site's own styles. Reduced motion: no animation.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  if (!script || !script.src) return;
  var slug = script.getAttribute('data-guestit') || '';
  if (!/^[a-z0-9-]{1,63}$/.test(slug)) return;
  var origin = new URL(script.src, window.location.href).origin;
  var placement = script.getAttribute('data-placement') || 'floating';
  var lang = script.getAttribute('data-lang') || (document.documentElement.lang || '').slice(0, 2).toLowerCase();
  var langs = { nl: 1, en: 1, de: 1, fr: 1 };
  var src = origin + '/embed/' + slug + (langs[lang] ? '?lang=' + lang : '');
  var frames = [];
  var Z = 2147483000;
  // guestit. one brand values (apps/web/vendor/guestit-one/tokens.json; embed-launcher.test.ts keeps them equal).
  var G1 = { graphite: '#0E1118', linen: '#F6F3ED', action: '#295FE3', outline: '#739EFF' };
  var CLOSE = { nl: 'Sluiten', en: 'Close', de: 'Schließen', fr: 'Fermer' };
  var title = script.getAttribute('data-title') || 'Reserveren';
  var closeLabel = script.getAttribute('data-close') || CLOSE[lang] || CLOSE.nl;

  function frame(height) {
    var f = document.createElement('iframe');
    f.src = src;
    f.title = title;
    f.setAttribute('data-guestit-frame', slug);
    f.style.cssText = 'display:block;border:0;width:100%;height:' + height + ';background:transparent';
    frames.push(f);
    return f;
  }

  // The embedded page reports its height; only an embedded (inline) frame follows it.
  window.addEventListener('message', function (event) {
    if (event.origin !== origin || !event.data) return;
    if (event.data.type === 'guestit:close') {
      if (panel && frames.some(function (f) { return f.contentWindow === event.source; })) close();
      return;
    }
    if (event.data.type !== 'guestit:height') return;
    for (var i = 0; i < frames.length; i++) {
      if (frames[i].contentWindow === event.source && frames[i].getAttribute('data-inline') === '1') {
        var h = Math.min(Math.max(Number(event.data.height) || 0, 240), 4000);
        frames[i].style.height = h + 'px';
      }
    }
  });

  if (placement === 'embedded') {
    var box = document.createElement('div');
    box.className = 'guestit-widget';
    var inline = frame('640px');
    inline.setAttribute('data-inline', '1');
    box.appendChild(inline);
    script.parentNode.insertBefore(box, script.nextSibling);
    return;
  }

  var EASE = 'cubic-bezier(.22,.9,.25,1)';
  var OPEN_MS = 460;
  var CLOSE_MS = 320;
  var CSS =
    '.gi-launch{position:fixed;bottom:24px;z-index:' + (Z - 1) + ';display:inline-flex;align-items:center;gap:12px;' +
    'height:60px;margin:0;padding:0 22px 0 14px;border:0;border-radius:30px;cursor:pointer;' +
    'background:' + G1.linen + ';color:' + G1.graphite + ';font:700 16px/1 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;' +
    'letter-spacing:0;box-shadow:0 10px 30px rgba(14,17,24,.28),0 0 0 1px rgba(14,17,24,.10);' +
    'transform:translateY(110px);opacity:0;transition:transform 600ms ' + EASE + ',opacity 300ms ease,box-shadow .2s ease}' +
    '.gi-launch.gi-in{transform:none;opacity:1}' +
    '.gi-launch:hover{box-shadow:0 14px 36px rgba(14,17,24,.34),0 0 0 2px ' + G1.action + '}' +
    '.gi-launch:active{transform:scale(.97)}' +
    '.gi-launch:focus-visible,.gi-close:focus-visible{outline:3px solid ' + G1.outline + ';outline-offset:3px}' +
    '.gi-launch.gi-hide{opacity:0;pointer-events:none;transition-duration:120ms}' +
    '.gi-ico{flex:none;display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:' + G1.action + ';color:#fff}' +
    '.gi-root{position:fixed;top:0;right:0;bottom:0;left:0;z-index:' + Z + '}' +
    '.gi-scrim{position:absolute;top:0;right:0;bottom:0;left:0;background:rgba(14,17,24,.45);opacity:0;transition:opacity ' + OPEN_MS + 'ms ease}' +
    '.gi-root.gi-open .gi-scrim{opacity:1}' +
    '.gi-sheet{position:absolute;top:16px;right:16px;bottom:16px;width:min(440px,calc(100vw - 32px));overflow:hidden;' +
    'background:' + G1.linen + ';border-radius:20px;box-shadow:0 24px 60px rgba(14,17,24,.40),0 0 0 1px rgba(14,17,24,.10)}' +
    '.gi-root[data-side=left] .gi-sheet{right:auto;left:16px}' +
    '.gi-sheet iframe{height:100%!important;opacity:0;transition:opacity 260ms ease 160ms}' +
    '.gi-root.gi-open .gi-sheet iframe{opacity:1}' +
    '.gi-close{position:absolute;top:10px;right:10px;z-index:1;display:grid;place-items:center;width:44px;height:44px;margin:0;padding:0;' +
    'border:0;border-radius:50%;background:' + G1.graphite + ';color:#fff;cursor:pointer;box-shadow:0 2px 8px rgba(14,17,24,.3)}' +
    '.gi-close span{display:none}' +
    // A phone: part of the site stays visible above the panel (owner, 2026-12-24). The height is a share of
    // .gi-root, the visible area; never vh: Safari counts its own bars in it, and on a small iPhone the top of
    // the panel, with the languages and the close button, then falls off the screen.
    '@media (max-width:560px){' +
    '.gi-launch{bottom:16px;height:56px;padding:0 18px 0 12px}' +
    '.gi-sheet,.gi-root[data-side=left] .gi-sheet{top:auto;left:0;right:0;bottom:0;width:100%;height:84%;max-height:720px;border-radius:20px 20px 0 0}' +
    '.gi-close{display:flex;align-items:center;gap:8px;width:auto;padding:0 16px 0 14px;border-radius:22px;font:700 15px/1 Inter,system-ui,-apple-system,sans-serif}' +
    '.gi-close span{display:inline}}' +
    '@media (prefers-reduced-motion:reduce){.gi-launch,.gi-scrim,.gi-sheet,.gi-sheet iframe{transition:none!important}}';
  var CAL =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>';
  var CROSS =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" ' +
    'aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  function addStyle() {
    if (document.getElementById('gi-style')) return;
    var style = document.createElement('style');
    style.id = 'gi-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }
  function still() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  var panel = null;
  var opener = null;
  // Opening by itself (DR-204): once per visit, floating button only.
  var SEEN = 'guestit-opened';
  var seen = false;
  var auto = false;
  var ready = false;
  function remember() {
    try {
      window.sessionStorage.setItem(SEEN, '1');
    } catch (e) {}
  }
  function wasOpen() {
    try {
      return window.sessionStorage.getItem(SEEN) !== null;
    } catch (e) {
      return true; // Without the mark it would open on every page: then never.
    }
  }
  // The published setting for this screen (the width of the phone layout below) and this page.
  function wantsAuto(setting) {
    if (!setting) return false;
    var phone = !!(window.matchMedia && window.matchMedia('(max-width:560px)').matches);
    if (!(phone ? setting.mobile : setting.desktop)) return false;
    var here = window.location.pathname.toLowerCase();
    return !(setting.exceptPaths || []).some(function (path) {
      return path === '/' ? here === '/' : here.indexOf(path.toLowerCase()) === 0;
    });
  }
  // Both the setting and the button are there; a guest who is typing on the site is left alone.
  function openByItself() {
    if (!auto || !ready || seen || wasOpen()) return;
    var at = document.activeElement;
    if (at && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName)) return;
    open(button);
  }
  var side = script.getAttribute('data-position') === 'left' ? 'left' : 'right';

  // The panel's clip as the rectangle of the element it grows from (its own coordinates).
  function clipFrom(sheet, from) {
    if (!from || !from.getBoundingClientRect) return 'inset(40% 0 0 0 round 20px)';
    var b = from.getBoundingClientRect();
    var p = sheet.getBoundingClientRect();
    if (!b.width || !b.height) return 'inset(40% 0 0 0 round 20px)';
    var top = Math.min(Math.max(0, b.top - p.top), p.height - 1);
    var left = Math.min(Math.max(0, b.left - p.left), p.width - 1);
    var right = Math.min(Math.max(0, p.right - b.right), p.width - left - 1);
    var bottom = Math.min(Math.max(0, p.bottom - b.bottom), p.height - top - 1);
    return 'inset(' + top + 'px ' + right + 'px ' + bottom + 'px ' + left + 'px round ' + Math.min(30, b.height / 2) + 'px)';
  }

  function close() {
    if (!panel) return;
    var root = panel;
    var sheet = root.querySelector('.gi-sheet');
    panel = null;
    document.removeEventListener('keydown', onKey);
    root.removeAttribute('role');
    root.removeAttribute('aria-modal');
    root.setAttribute('aria-hidden', 'true');
    var done = function () {
      if (root.parentNode) root.parentNode.removeChild(root);
    };
    if (button) button.classList.remove('gi-hide');
    if (still()) done();
    else {
      sheet.style.transition = 'clip-path ' + CLOSE_MS + 'ms ' + EASE;
      sheet.style.clipPath = clipFrom(sheet, opener);
      root.classList.remove('gi-open');
      setTimeout(done, CLOSE_MS);
    }
    if (opener && opener.focus) opener.focus();
  }
  function onKey(event) {
    if (event.key === 'Escape') close();
    // Keep the focus inside the panel: the close button and the widget frame.
    if (event.key === 'Tab' && panel) {
      var shut = panel.querySelector('.gi-close');
      var f = panel.querySelector('iframe');
      if (event.shiftKey && document.activeElement === shut) {
        event.preventDefault();
        f.focus();
      } else if (!event.shiftKey && document.activeElement === f) {
        event.preventDefault();
        shut.focus();
      }
    }
  }
  function open(from) {
    if (panel) return;
    seen = true;
    if (auto) remember();
    addStyle();
    opener = from || null;
    panel = document.createElement('div');
    panel.className = 'gi-root';
    panel.setAttribute('data-guestit-panel', slug);
    panel.setAttribute('data-side', side);
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', title);
    var scrim = document.createElement('div');
    scrim.className = 'gi-scrim';
    scrim.addEventListener('click', close);
    var sheet = document.createElement('div');
    sheet.className = 'gi-sheet';
    var shut = document.createElement('button');
    shut.type = 'button';
    shut.className = 'gi-close';
    shut.innerHTML = CROSS;
    shut.setAttribute('aria-label', closeLabel);
    var word = document.createElement('span');
    word.textContent = closeLabel;
    shut.appendChild(word);
    shut.addEventListener('click', close);
    sheet.appendChild(shut);
    sheet.appendChild(frame('100%'));
    panel.appendChild(scrim);
    panel.appendChild(sheet);
    document.body.appendChild(panel);
    document.addEventListener('keydown', onKey);
    if (button) button.classList.add('gi-hide');
    if (still()) {
      panel.classList.add('gi-open');
    } else {
      // Start at the button's own shape, then grow to the panel.
      sheet.style.clipPath = clipFrom(sheet, from);
      void sheet.getBoundingClientRect();
      sheet.style.transition = 'clip-path ' + OPEN_MS + 'ms ' + EASE;
      sheet.style.clipPath = 'inset(0 0 0 0 round 20px)';
      panel.classList.add('gi-open');
    }
    shut.focus({ preventScroll: true });
  }

  var button = null;
  if (placement === 'own_button') {
    document.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target.closest('[data-guestit-open]') : null;
      if (!target) return;
      event.preventDefault();
      open(target);
    });
    return;
  }

  // floating
  button = document.createElement('button');
  button.type = 'button';
  button.className = 'gi-launch';
  button.setAttribute('data-guestit-button', slug);
  button.setAttribute('aria-haspopup', 'dialog');
  button.innerHTML = '<span class="gi-ico">' + CAL + '</span>';
  var label = document.createElement('span');
  label.textContent = script.getAttribute('data-label') || 'Reserveren';
  button.appendChild(label);
  function paint() {
    button.style.left = side === 'left' ? '24px' : 'auto';
    button.style.right = side === 'left' ? 'auto' : '24px';
  }
  paint();
  button.addEventListener('click', function () {
    open(button);
  });
  function place() {
    addStyle();
    document.body.appendChild(button);
    // The button slides in once the page has settled; the panel can only open by itself after that.
    setTimeout(function () {
      button.classList.add('gi-in');
      setTimeout(function () {
        ready = true;
        openByItself();
      }, still() ? 0 : 600);
    }, still() ? 0 : 600);
  }
  if (document.body) place();
  else document.addEventListener('DOMContentLoaded', place);

  // The published label, corner and opening by itself (they follow Publish); the attributes stay if this fails.
  if (window.fetch) {
    window
      .fetch(origin + '/api/public/book/' + slug, { credentials: 'omit' })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (location) {
        if (!location || !location.design) return;
        var design = location.design;
        var code = langs[lang] ? lang : location.defaultLanguage;
        var own = design.texts && design.texts[code] && design.texts[code].floatingButton;
        if (own && own.trim()) label.textContent = own.trim();
        if (design.floatingCorner === 'left' || design.floatingCorner === 'right') side = design.floatingCorner;
        paint();
        auto = wantsAuto(design.autoOpen);
        if (auto && seen) remember();
        openByItself();
      })
      .catch(function () {});
  }
})();
