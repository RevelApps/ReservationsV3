// Schermcontrole Guestit Book — alle schermen × alle apparaten. Gebruik: node audit.js [pad-naar-html] [filter]
const { chromium, devices } = require('playwright');
const path = require('path');
const URL = 'file://' + path.resolve(process.argv[2] || path.join(__dirname, 'test.html'));
const FILTER = process.argv[3] || '';
const IPAD_UA = devices['iPad (gen 7)'].userAgent, IPHONE_UA = devices['iPhone 13'].userAgent;
const tab = (n, w, h, adapted) => [n + (adapted ? ' (tabletweergave)' : ' (computerweergave)'), {viewport:{width:w,height:h}, isMobile:true, hasTouch:true, deviceScaleFactor:2, userAgent:IPAD_UA}, {adapted, touch:!!adapted}];
const tel = (n, w, h) => [n, {viewport:{width:w,height:h}, isMobile:true, hasTouch:true, deviceScaleFactor:2, userAgent:IPHONE_UA}, {touch:true}];
const pc = (n, w, h) => [n, {viewport:{width:w,height:h}}, {}];
const CTX = [
  tel('Telefoon 320×568 (iPhone SE)', 320, 568), tel('Telefoon 360×740 (Android)', 360, 740), tel('Telefoon 390×844 (iPhone 13)', 390, 844), tel('Telefoon 430×932 (iPhone Pro Max)', 430, 932),
  tel('Telefoon liggend 844×390', 844, 390),
  tab('iPad mini liggend 1133×744', 1133, 744), tab('iPad mini staand 744×1133', 744, 1133), tab('iPad mini liggend 1133×744', 1133, 744, true), tab('iPad mini staand 744×1133', 744, 1133, true),
  tab('iPad 8 liggend 1080×810', 1080, 810), tab('iPad 8 staand 810×1080', 810, 1080), tab('iPad 8 liggend 1080×810', 1080, 810, true), tab('iPad 8 staand 810×1080', 810, 1080, true),
  tab('iPad Air liggend 1180×820', 1180, 820), tab('iPad Air staand 820×1180', 820, 1180), tab('iPad Air liggend 1180×820', 1180, 820, true), tab('iPad Air staand 820×1180', 820, 1180, true),
  pc('4:3 1024×768', 1024, 768), pc('Laptop 1280×720', 1280, 720), pc('Laptop 1366×768', 1366, 768), pc('15 inch 1440×900', 1440, 900), pc('15 inch 1512×982', 1512, 982),
  pc('21 inch Full HD 1920×1080', 1920, 1080), pc('24 inch 1920×1200', 1920, 1200), pc('24 inch QHD 2560×1440', 2560, 1440),
];
const CHECK = (touch) => {
  const de = document.documentElement, main = document.querySelector('#app main') || document.body;
  const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const scrolY = el => { for (let n = el; n && n !== de; n = n.parentElement){ const s = getComputedStyle(n); if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1) return true; } return de.scrollHeight > innerHeight + 1; };
  const scrolX = el => { for (let n = el.parentElement; n && n !== de; n = n.parentElement){ const s = getComputedStyle(n); if (/(auto|scroll)/.test(s.overflowX) && n.scrollWidth > n.clientWidth + 1) return true; } return false; };
  const clipX = el => { for (let n = el.parentElement; n && n !== de; n = n.parentElement){ const s = getComputedStyle(n); if (/(hidden|clip)/.test(s.overflowX)){ const r = n.getBoundingClientRect(); if (r.right <= innerWidth + 1) return true; } } return false; };
  const out = {};
  if (de.scrollWidth > innerWidth + 1) out.hscroll = de.scrollWidth + '>' + innerWidth;
  let lost = 0, lostEl = '', breed = 0, breedEl = '';
  document.querySelectorAll('#app main *, .slideover *, #filterPop *').forEach(el => { if (!vis(el)) return; const r = el.getBoundingClientRect();
    if (r.bottom > innerHeight + 4 && !scrolY(el)){ lost++; lostEl = lostEl || String(el.className || el.tagName).slice(0, 40); }
    if (r.right > innerWidth + 2 && !scrolX(el) && !clipX(el)){ breed++; breedEl = breedEl || String(el.className || el.tagName).slice(0, 40); } });
  if (lost) out.onbereikbaar = lost + ' ' + lostEl;
  if (breed) out.buitenBeeld = breed + ' ' + breedEl;
  const wide = []; main.querySelectorAll('.tbl').forEach(t => { const c = t.parentElement; if (t.scrollWidth > c.clientWidth + 2 && !/(auto|scroll)/.test(getComputedStyle(c).overflowX)) wide.push(t.scrollWidth + '>' + c.clientWidth); });
  if (wide.length) out.tabel = wide.join(',');
  const knip = [...document.querySelectorAll('#app button, #app .rail-btn span, #app h1')].filter(e => vis(e) && e.children.length === 0 && e.scrollWidth > e.clientWidth + 3 && getComputedStyle(e).textOverflow !== 'ellipsis' && getComputedStyle(e).overflowX !== 'visible').map(e => e.textContent.trim().slice(0, 18));
  if (knip.length) out.afgeknipt = knip.slice(0, 4).join(' | ');
  if (touch){
    const klein = [...document.querySelectorAll('#app button, #app a[href], #app select, #app input:not([type=hidden]):not([type=color]):not([type=range]):not([type=file]), #app [role=button]')].filter(e => { if (!vis(e)) return false; const r = e.getBoundingClientRect(); if (r.top > innerHeight * 2 || r.bottom < 0) return false;
      const big = (rr) => rr.width >= 43.5 && rr.height >= 43.5; if (big(r)) return false; const l = e.closest('label'); if (l && big(l.getBoundingClientRect())) return false;
      const ps = [getComputedStyle(e, '::after'), getComputedStyle(e, '::before')]; if (ps.some(p => p.content !== 'none' && p.position === 'absolute' && parseFloat(p.top) < 0)) return false; return true; })
      .map(e => (e.innerText || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 14) + ' ' + Math.round(e.getBoundingClientRect().width) + '×' + Math.round(e.getBoundingClientRect().height));
    if (klein.length) out.klein = klein.length + ': ' + [...new Set(klein)].slice(0, 5).join(' | ');
  }
  return out;
};
(async () => {
  const b = await chromium.launch(); let totaal = 0, stappen = 0;
  for (const [naam, opts, meta] of CTX){
    if (FILTER && !naam.toLowerCase().includes(FILTER.toLowerCase())) continue;
    const ctx = await b.newContext(opts);
    if (meta.adapted) await ctx.addInitScript(() => { try { localStorage.setItem('gb.tabletDesktop', '0'); } catch(e){} });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForTimeout(500);
    const info = await p.evaluate(() => ({w:innerWidth, h:innerHeight, tel:isTelefoon()}));
    const keys = await p.evaluate(() => { S.intg.find(i => i.id === 'i5').on = true; return isTelefoon() ? GB_TABS.slice() : [...NAV.map(x => x[0]), ...SETNAV.flatMap(g => g[1].map(x => x[0]))]; });
    const bev = []; const meld = (stap, o) => { stappen++; if (Object.keys(o).length){ bev.push('   ' + stap + ' → ' + JSON.stringify(o)); totaal++; } };
    const chk = async stap => meld(stap, await p.evaluate(CHECK, !!meta.touch));
    for (const k of keys){
      await p.evaluate(k => { closeSlide && S.slide && closeSlide(); go(k); }, k); await p.waitForTimeout(60); await chk(k);
      const rij = await p.evaluate(() => { const r = document.querySelector('#app main .tbl tbody tr[onclick], #app main .pos-tafel, #app main .rev'); if (r){ r.click(); return true; } return false; });
      if (rij){ await p.waitForTimeout(60); await chk(k + ' + rij open'); }
    }
    // toestanden
    await p.evaluate(() => { go('res'); const r = liveOn(S.today)[0]; if (r) openRes(r.id); }); await p.waitForTimeout(250); await chk('reservering open');
    await p.evaluate(() => { closeSlide(); newRes(); }); await p.waitForTimeout(250); await chk('nieuwe reservering (+)');
    await p.evaluate(() => closeSlide()); await p.waitForTimeout(100);
    if (!info.tel){
      await p.evaluate(() => { go('res'); const k = document.querySelector('.filterwrap > button'); if (k) k.click(); }); await p.waitForTimeout(200); await chk('filtermenu');
      await p.evaluate(() => { S.resFilterOpen = false; zetPeriode('week'); }); await p.waitForTimeout(100); await chk('boekingen week');
      await p.evaluate(() => zetPeriode('maand')); await p.waitForTimeout(100); await chk('boekingen maand'); await p.evaluate(() => zetPeriode('dag'));
      await p.evaluate(() => { S.resView = 'list'; render(); }); await p.waitForTimeout(100); await chk('boekingen lijst'); await p.evaluate(() => { S.resView = 'matrix'; render(); });
      for (const t of ['indeling', 'stijl', 'tekst']){ await p.evaluate(t => { go('wed'); wedPaneel(t); }, t); await p.waitForTimeout(150); await chk('widgeteditor ' + t); }
      await p.evaluate(() => wedSetUi('tab', 'mail')); await p.waitForTimeout(150); await chk('widgeteditor mail'); await p.evaluate(() => wedSetUi('tab', 'widget'));
    } else {
      await p.evaluate(() => { go('res'); S.mobWeerg = 'tafels'; render(); }); await p.waitForTimeout(150); await chk('boekingen tafels'); await p.evaluate(() => { S.mobWeerg = 'kal'; });
    }
    await p.evaluate(() => { go('reports'); S.repTab = 'log'; render(); }); await p.waitForTimeout(150); await chk('logboek'); await p.evaluate(() => { S.repTab = 'overzicht'; });
    console.log(`${bev.length || errs.length ? '✗' : '✓'} ${naam} — opgebouwd op ${info.w}×${info.h}${info.tel ? ' (telefoon)' : ''}, ${keys.length} schermen${errs.length ? ' · SCRIPTFOUT: ' + errs.slice(0, 2).join(' | ') : ''}`);
    bev.forEach(x => console.log(x));
    await ctx.close();
  }
  console.log(`\n${stappen} controles, ${totaal} met een bevinding`);
  await b.close();
})();
