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
 * location's allowed hosts may frame. The button label and colours follow
 * the published design (data-label and data-colour are the fallback). No
 * cookies, nothing is stored on the restaurant's site.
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

  function frame(height) {
    var f = document.createElement('iframe');
    f.src = src;
    f.title = script.getAttribute('data-title') || 'Reserveren';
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

  var panel = null;
  var opener = null;
  function close() {
    if (!panel) return;
    panel.parentNode.removeChild(panel);
    panel = null;
    document.removeEventListener('keydown', onKey);
    if (opener && opener.focus) opener.focus();
  }
  function onKey(event) {
    if (event.key === 'Escape') close();
  }
  function open(from) {
    if (panel) return;
    opener = from || null;
    panel = document.createElement('div');
    panel.setAttribute('data-guestit-panel', slug);
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', script.getAttribute('data-title') || 'Reserveren');
    panel.style.cssText =
      'position:fixed;inset:0;z-index:' + Z + ';background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center';
    var sheet = document.createElement('div');
    sheet.style.cssText =
      'position:relative;width:min(480px,100%);height:min(760px,100%);background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.3)';
    var shut = document.createElement('button');
    shut.type = 'button';
    shut.textContent = '×';
    shut.setAttribute('aria-label', script.getAttribute('data-close') || 'Sluiten');
    shut.style.cssText =
      'position:absolute;top:6px;right:6px;z-index:1;width:36px;height:36px;border:0;border-radius:18px;background:rgba(255,255,255,.9);font:24px/36px sans-serif;cursor:pointer';
    shut.addEventListener('click', close);
    panel.addEventListener('click', function (event) {
      if (event.target === panel) close();
    });
    sheet.appendChild(shut);
    sheet.appendChild(frame('100%'));
    panel.appendChild(sheet);
    document.body.appendChild(panel);
    document.addEventListener('keydown', onKey);
    shut.focus();
  }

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
  var button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('data-guestit-button', slug);
  button.textContent = script.getAttribute('data-label') || 'Reserveren';
  var colour = script.getAttribute('data-colour') || '#7D7B57';
  var ink = script.getAttribute('data-ink') || '#FFFFFF';
  // FEAT-024 (DR-161 ao): bottom right or bottom left (the published design decides; data-position is the fallback).
  var side = script.getAttribute('data-position') === 'left' ? 'left' : 'right';
  function paint() {
    button.style.cssText =
      'position:fixed;' + side + ':20px;bottom:20px;z-index:' + (Z - 1) + ';padding:14px 22px;border:0;border-radius:999px;' +
      'font:600 16px/1.2 system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.25);background:' +
      colour + ';color:' + ink;
  }
  paint();
  button.addEventListener('click', function () {
    open(button);
  });
  function place() {
    document.body.appendChild(button);
  }
  if (document.body) place();
  else document.addEventListener('DOMContentLoaded', place);

  // The published label and colours (FEAT-021: they follow Publish); the attributes stay if this fails.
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
        if (own && own.trim()) button.textContent = own.trim();
        if (/^#[0-9A-Fa-f]{6}$/.test(design.palette.button)) colour = design.palette.button;
        ink = buttonInk(design);
        if (design.floatingCorner === 'left' || design.floatingCorner === 'right') side = design.floatingCorner;
        paint();
      })
      .catch(function () {});
  }

  function channel(v) {
    var c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function luminance(hex) {
    var n = parseInt(hex.slice(1), 16);
    return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  }
  // As buttonTextColour in packages/contracts (AC-5).
  function buttonInk(design) {
    if (design.buttonText === 'white') return '#FFFFFF';
    if (design.buttonText === 'black') return '#000000';
    var l = luminance(colour);
    return (1.05 / (l + 0.05) >= (l + 0.05) / 0.05) ? '#FFFFFF' : '#000000';
  }
})();
