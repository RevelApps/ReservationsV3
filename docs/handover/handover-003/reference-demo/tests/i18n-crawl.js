// verzamelt alle zichtbare teksten (tekstknopen + aria-label/title/placeholder) over alle schermen en toestanden
const { chromium, devices } = require('playwright'); const fs = require('fs');
const URL = 'file://' + (process.argv[2] || require('path').join(__dirname, 'test.html')); const OUT = process.argv[3] || 'strings.json';
(async () => {
  const b = await chromium.launch(); const tel = {};
  const pak = async p => { const L = await p.evaluate(() => { const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n; while ((n = w.nextNode())){ const el = n.parentElement; if (!el || el.closest('script,style,svg,noscript') || el.closest('[data-geen-vertaling]')) continue; const t = n.nodeValue.replace(/\s+/g, ' ').trim(); if (t) out.push(['t', t]); }
      document.querySelectorAll('[aria-label],[title],[placeholder]').forEach(e => { for (const a of ['aria-label', 'title', 'placeholder']){ const v = e.getAttribute(a); if (v && v.trim()) out.push(['a', v.replace(/\s+/g, ' ').trim()]); } });
      return out; });
    L.forEach(([k, t]) => { tel[t] = (tel[t] || 0) + 1; }); };
  const run = async (opts) => {
    const ctx = await b.newContext(opts); const p = await ctx.newPage(); await p.goto(URL); await p.waitForTimeout(500); if (process.env.GBL) { await p.evaluate(l => gbTaalZet(l), process.env.GBL); await p.waitForTimeout(200); }
    const telf = await p.evaluate(() => isTelefoon());
    const keys = await p.evaluate(() => { S.intg.find(i => i.id === 'i5').on = true; return isTelefoon() ? GB_TABS.slice() : [...NAV.map(x => x[0]), ...SETNAV.flatMap(g => g[1].map(x => x[0]))]; });
    for (const k of keys){ await p.evaluate(k => { S.slide && closeSlide(); go(k); }, k); await p.waitForTimeout(40); await pak(p);
      const n = await p.evaluate(() => document.querySelectorAll('#app main .tbl tbody tr[onclick], #app main .pos-tafel, #app main .rev').length);
      for (let i = 0; i < Math.min(n, 3); i++){ await p.evaluate(i => { const r = document.querySelectorAll('#app main .tbl tbody tr[onclick], #app main .pos-tafel, #app main .rev')[i]; if (r) r.click(); }, i); await p.waitForTimeout(40); await pak(p); }
      // tabs/pivots binnen het scherm
      const piv = await p.evaluate(() => document.querySelectorAll('#app main .pivot button, #app main .seg button').length);
      for (let i = 0; i < Math.min(piv, 8); i++){ await p.evaluate(i => { const r = document.querySelectorAll('#app main .pivot button, #app main .seg button')[i]; if (r && !/Exporteer/.test(r.textContent)) r.click(); }, i); await p.waitForTimeout(40); await pak(p); }
    }
    await p.evaluate(() => { go('res'); const r = liveOn(S.today)[0]; openRes(r.id); }); await p.waitForTimeout(200); await pak(p);
    for (const t of ['gast', 'hist', 'alg']){ await p.evaluate(t => resTab(t), t); await p.waitForTimeout(60); await pak(p); }
    await p.evaluate(() => { closeSlide(); newRes(); }); await p.waitForTimeout(200); await pak(p);
    await p.evaluate(() => { const k = document.querySelector('.qp-adv, [onclick*="qpVolledig"]'); }); await p.evaluate(() => closeSlide());
    if (!telf){
      await p.evaluate(() => { go('res'); document.querySelector('.filterwrap > button').click(); }); await p.waitForTimeout(150); await pak(p); await p.evaluate(() => { S.resFilterOpen = false; });
      for (const per of ['week', 'maand', 'dag']){ await p.evaluate(x => zetPeriode(x), per); await p.waitForTimeout(60); await pak(p); }
      await p.evaluate(() => { S.resView = 'list'; render(); }); await pak(p); await p.evaluate(() => { S.resView = 'matrix'; render(); });
      for (const wie of ['eigen', 'koncurrent', 'nomi']) for (const t of ['indeling', 'stijl', 'tekst']){ await p.evaluate(([w, t]) => { go('wed'); wedUi().meer = true; wedSetUi('wie', w); wedPaneel(t); }, [wie, t]); await p.waitForTimeout(80); await pak(p); }
      await p.evaluate(() => { wedSetUi('wie', 'eigen'); wedSetUi('tab', 'mail'); wedPaneel('stijl'); }); await p.waitForTimeout(80); await pak(p);
      await p.evaluate(() => { wedSetUi('tab', 'widget'); const W = wedGast(); W.tijd = wedTijden()[0]; W.stap = 1; wedPrev(); }); await pak(p);
      await p.evaluate(() => { wedGastReserveer(); }); await pak(p);
      await p.evaluate(() => { const W = wedGast(); W.naam = 'A'; W.mail = 'a@b.nl'; W.tel = '0612345678'; wedGastReserveer(); }); await pak(p);
      await p.evaluate(() => { go('reports'); S.repTab = 'log'; S.logF = {periode:'30', soort:'alle', wie:'', q:''}; render(); }); await pak(p); await p.evaluate(() => { S.repTab = 'overzicht'; });
      await p.evaluate(() => { S.userMenu = true; render(); }); await pak(p); await p.evaluate(() => { S.userMenu = false; });
      await p.evaluate(() => { go('rtypes'); S.typeSel = 'ty3'; render(); }); await pak(p);
      await p.evaluate(() => { go('zones'); S.seatTab = 'zones'; S.zoneSel = S.zones[0].id; S.zoneWeg = S.zones[0].id; render(); }); await pak(p); await p.evaluate(() => { S.zoneWeg = null; });
      for (const st of ['tables', 'combos']){ await p.evaluate(s => { S.seatTab = s; render(); }, st); await pak(p); }
    } else {
      await p.evaluate(() => { go('res'); S.mobWeerg = 'tafels'; render(); }); await pak(p); await p.evaluate(() => { S.mobWeerg = 'kal'; });
      await p.evaluate(() => { go('reports'); S.repTab = 'log'; render(); }); await pak(p);
      await p.evaluate(() => { go('messages'); S.msgSel = S.msgs[0].id; render(); }); await pak(p);
    }
    await ctx.close();
  };
  await run({viewport:{width:1440, height:900}});
  await run({...devices['iPhone 13']});
  fs.writeFileSync(OUT, JSON.stringify(tel, null, 0));
  console.log('unieke teksten:', Object.keys(tel).length, 'voorkomens:', Object.values(tel).reduce((a, b) => a + b, 0));
  await b.close();
})();
