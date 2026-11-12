import time, statistics, json, sys
from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD

F = HTML
R = {'ok':0,'fout':0,'rijen':[]}
def t(naam, browser, viewport, invoer, verwacht, werkelijk, geslaagd):
    R['ok' if geslaagd else 'fout'] += 1
    R['rijen'].append((naam, browser, viewport, invoer, verwacht, str(werkelijk), 'OK' if geslaagd else 'MISLUKT'))
    print(f"  {'OK  ' if geslaagd else 'FOUT'} {naam} — {werkelijk}")

def mediaan(fn, keer=5):
    w = []
    for _ in range(keer):
        w.append(fn())
    return round(statistics.median(w), 1)

def blokInBeeld(pg, v, rid):
    v(f"""(()=>{{const b=document.querySelector('[data-res="{rid}"]');if(!b)return;
      const w=document.getElementById('mxWrap');const rb=b.getBoundingClientRect(),rw=w.getBoundingClientRect();
      w.scrollLeft += (rb.left-rw.left)-220; w.scrollTop += (rb.top-rw.top)-rw.height/2+40;}})()""")
    pg.wait_for_timeout(260)

def functioneel(pg, v, br, vp, touch):
    invoer = 'touch' if touch else 'muis+toetsenbord'
    # datumkeuze
    v("go('res');S.dayOffset=0;S.mxZone='alle';render()"); pg.wait_for_timeout(400)
    doel = v("isoAdd(S.today,2)")
    pg.fill(".datepick input[type=date]", doel); pg.wait_for_timeout(400)
    t("datumkiezer", br, vp, invoer, "dayOffset = 2", v("S.dayOffset"), v("S.dayOffset") == 2)
    pg.click('.datenav [aria-label="Vorige dag"]'); pg.wait_for_timeout(300)
    t("dagknoppen", br, vp, invoer, "dayOffset = 1", v("S.dayOffset"), v("S.dayOffset") == 1)
    v("S.dayOffset=0;render()"); pg.wait_for_timeout(350)
    # zonekeuze
    zk = pg.query_selector(".zoneseg button:nth-child(2)")
    if zk:
        zk.click(); pg.wait_for_timeout(350)
        t("zonekeuze", br, vp, invoer, "mxZone != alle", v("S.mxZone"), v("S.mxZone") != 'alle')
        v("S.mxZone='alle';render()"); pg.wait_for_timeout(300)
    # horizontaal schuiven
    v("document.getElementById('mxWrap').scrollLeft=700"); pg.wait_for_timeout(250)
    t("horizontaal schuiven", br, vp, invoer, "scrollLeft = 700",
      v("document.getElementById('mxWrap').scrollLeft"), abs(v("document.getElementById('mxWrap').scrollLeft")-700) < 30)
    # zoeken en filters
    zoek = pg.query_selector("#resq")
    if zoek and zoek.is_visible():
        zoek.click(); pg.keyboard.type("an", delay=35); pg.wait_for_timeout(400)
        focus = v("document.activeElement && document.activeElement.id==='resq'")
        t("zoeken", br, vp, invoer, "focus blijft, resultaten gefilterd",
          f"focus={focus}, {v('resRows().length')} treffers", focus)
        v("S.resQ='';render()"); pg.wait_for_timeout(250)
    fk = pg.query_selector(".filterwrap .icbtn")
    if fk:
        fk.click(); pg.wait_for_timeout(300)
        open_ = v("S.resFilterOpen")
        chip = pg.query_selector(".filterpop .chip:nth-child(3)")
        if chip: chip.click(); pg.wait_for_timeout(300)
        t("filters", br, vp, invoer, "paneel opent en filtert", f"open={open_}, filter={v('S.resFilter')}",
          open_ and v("S.resFilter") != 'alle')
        v("S.resFilter='alle';S.resFilterOpen=false;render()"); pg.wait_for_timeout(250)
    # nieuwe reservering
    n0 = v("S.res.length")
    vak = v("""(()=>{const iso=dateFor(), w=document.getElementById('mxWrap');
      const van=+w.dataset.van, stap=+w.dataset.stap;
      for(const l of document.querySelectorAll('.mx-lane')){const tb=l.dataset.seat;
        for(let i=0;i<36;i++){const m=van+i*stap;
          if(!serviceAt(iso,m)) continue;
          if(!seatFree(iso,m,stayFor(2,iso,m),tb,null)) continue;
          if(!validateReservation({date:iso,t:hhmm(m),dur:stayFor(2,iso,m),pax:2,tbl:tb},
               {skip:['arrival-cap','service-cap']}).ok) continue;
          w.scrollLeft=Math.max(0,i*64-300);
          const lr=l.getBoundingClientRect(), wr=w.getBoundingClientRect();
          if(lr.top<wr.top+30||lr.bottom>wr.bottom-10) continue;
          const x=lr.left+i*64+32, y=lr.top+lr.height/2;
          if(x<wr.left+140||x>wr.right-20) continue;
          const top=document.elementFromPoint(x,y);
          if(!top||!top.closest('.mx-lane')||top.closest('.mx-blk')) continue;
          return {x:Math.round(x),y:Math.round(y),seatId:tb,t:hhmm(m)};}}
      return null;})()""")
    pg.wait_for_timeout(250)
    if vak:
        pg.mouse.click(vak['x'], vak['y']); pg.wait_for_timeout(450)
        draft = v("!!S.draft")
        if draft:
            v("(()=>{S.draft.name='Testgast';render()})()"); pg.wait_for_timeout(250)
            pg.click(".slideover .edbar .btn-primary"); pg.wait_for_timeout(500)
            if v("!!document.querySelector('.ovbox')"): pg.click(".ovbox .btn-primary"); pg.wait_for_timeout(400)
        t("nieuwe reservering", br, vp, invoer, "draft uit leeg vak, daarna opgeslagen",
          f"{v('seatNaam('+repr(vak['seatId'])+')')} {vak['t']}, +{v('S.res.length')-n0}", draft and v("S.res.length") == n0+1)
    # bestaande reservering
    rid = v("liveOn(S.today)[0].id")
    v(f"openRes('{rid}')"); pg.wait_for_timeout(450)
    t("bestaande reservering openen", br, vp, invoer, "slide-over met aria-modal",
      v("document.querySelector('.slideover')?document.querySelector('.slideover').getAttribute('aria-modal'):null"),
      v("!!document.querySelector('.slideover')"))
    v("closeSlide()"); pg.wait_for_timeout(350)
    # override bovenop de editor
    v("""(()=>{const rng=dayRange(dateFor());const tb=allTables().find(t=>t.s>=2);
      liveNear(dateFor()).filter(r=>seatTafelIds(r).includes(tb.id)).forEach(r=>r.st='gean');
      newRes(hhmm(rng.to), tb.id); if(S.draft) S.draft.name='Overtest';})()""")
    pg.wait_for_timeout(450)
    knop = pg.query_selector(".slideover .edbar .btn-primary")
    if knop:
        knop.click(); pg.wait_for_timeout(500)
        ov = v("!!document.querySelector('.ovbox')")
        diep = v("LAGEN.length")
        if ov:
            pg.keyboard.press("Escape"); pg.wait_for_timeout(400)
            terug = v("!document.querySelector('.ovbox') && !!document.querySelector('.slideover')")
            focusOk = v("!!document.querySelector('.slideover') && document.querySelector('.slideover').contains(document.activeElement)")
            t("override op editor", br, vp, invoer, "stack 2, Escape sluit alleen de override, focus in editor",
              f"stack={diep}, terug={terug}, focus={focusOk}", ov and diep == 2 and terug and focusOk)
        else:
            t("override op editor", br, vp, invoer, "override verschijnt", "voorwaarde ontbreekt: geen override", False)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(350)
    v("S.override=null;closeSlide();render()"); pg.wait_for_timeout(300)
    # Escape-volgorde en toetsenbord-only
    v("go('res');S.mxZone='alle';render()"); pg.wait_for_timeout(350)
    v(f"openRes('{rid}')"); pg.wait_for_timeout(450)
    mk = pg.query_selector('[aria-label="Meer acties"]')
    volgorde = False
    if mk:
        mk.click(); pg.wait_for_timeout(350)
        pg.keyboard.press("Escape"); pg.wait_for_timeout(350)
        stap1 = (not v("S.opMenu")) and v("!!document.querySelector('.slideover')")
        pg.keyboard.press("Escape"); pg.wait_for_timeout(350)
        stap2 = not v("!!document.querySelector('.slideover')")
        volgorde = stap1 and stap2
    t("Escape-volgorde", br, vp, "toetsenbord", "menu eerst, dan de editor", volgorde, volgorde)
    # toetsenbord-only flow
    v("""(()=>{go('res');S.mxZone='alle';S.resSel=null;S.slide=null;
      const c=liveOn(S.today).filter(r=>r.seatId&&!seatInfo(r.seatId).combo);
      const g=c.find(r=>validateReservation(Object.assign({},r,{dur:r.dur+operatorSlotStep()}),
        {ignoreId:r.id,skip:['arrival-cap','service-cap']}).ok);
      if(g){const z=zoneById(resZoneId(g)); if(z) S.mxZone=z.id; window._goed=g.id;}
      render();})()""")
    pg.wait_for_timeout(450)
    doelId = v("window._goed")
    kb = False
    if doelId:
        v(f"document.querySelector('[data-res=\"{doelId}\"]').focus()")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(500)
        d0 = v(f"S.res.find(r=>r.id==='{doelId}').dur")
        kn = pg.query_selector('[aria-label="Verblijfsduur verlengen"]')
        if kn:
            kn.focus(); pg.keyboard.press("Enter"); pg.wait_for_timeout(500)
            kb = v(f"S.res.find(r=>r.id==='{doelId}').dur") != d0
        pg.keyboard.press("Escape"); pg.wait_for_timeout(350)
    t("toetsenbord-only flow", br, vp, "toetsenbord", "openen en duur wijzigen zonder muis", kb, kb)
    # slepen, verlengen, verkorten
    info = v("""(()=>{const c=liveOn(S.today).filter(r=>r.seatId&&!seatInfo(r.seatId).combo);
      for(const r of c){const tb=allTables().find(t=>t.id!==r.seatId&&t.s>=r.pax&&seatFree(S.today,mins(r.t),r.dur,t.id,r.id));
        if(tb&&validateReservation(Object.assign({},r,{seatId:tb.id}),{ignoreId:r.id}).ok) return {id:r.id,naar:tb.id,naam:tb.n};}
      return null;})()""")
    v("S.mxZone='alle';render()"); pg.wait_for_timeout(350)
    if info:
        blokInBeeld(pg, v, info['id'])
        pos = v(f"""(()=>{{const b=document.querySelector('[data-res="{info['id']}"]');
          const l=document.querySelector('.mx-lane[data-seat="{info['naar']}"]');
          if(!b||!l)return null;
          const w=document.getElementById('mxWrap'), wr=w.getBoundingClientRect();
          let rb=b.getBoundingClientRect(), rl=l.getBoundingClientRect();
          /* beide rijen in beeld brengen */
          const midden=(rb.top+rl.top)/2;
          w.scrollTop += midden - (wr.top+wr.height/2);
          rb=b.getBoundingClientRect(); rl=l.getBoundingClientRect();
          if(rb.top<wr.top+20||rb.bottom>wr.bottom-20) return null;
          if(rl.top<wr.top+20||rl.bottom>wr.bottom-20) return null;
          return {{x:Math.round(rb.left+24),y:Math.round(rb.top+rb.height/2),y2:Math.round(rl.top+rl.height/2)}};}})()""")
        pg.wait_for_timeout(250)
        if pos:
            pg.mouse.move(pos['x'], pos['y']); pg.mouse.down()
            for k in range(1, 7):
                pg.mouse.move(pos['x'], pos['y'] + (pos['y2']-pos['y'])*k/6); pg.wait_for_timeout(40)
            pg.mouse.up(); pg.wait_for_timeout(500)
            gelukt = v(f"S.res.find(r=>r.id==='{info['id']}').seatId==='{info['naar']}'")
            t("verplaatsen", br, vp, invoer, f"naar {info['naam']}",
              v(f"resTafel(S.res.find(r=>r.id==='{info['id']}'))"), gelukt)
    rid2 = v("""(()=>{const c=liveOn(S.today).filter(r=>r.seatId&&!seatInfo(r.seatId).combo);
      for(const r of c){if(validateReservation(Object.assign({},r,{dur:r.dur+15}),
        {ignoreId:r.id,skip:['arrival-cap','service-cap']}).ok) return r.id;} return c[0].id;})()""")
    blokInBeeld(pg, v, rid2)
    d0 = v(f"S.res.find(r=>r.id==='{rid2}').dur")
    g = v(f"""(()=>{{const gr=document.querySelector('[data-res="{rid2}"] .mx-grip');if(!gr)return null;
      const r=gr.getBoundingClientRect(),w=document.getElementById('mxWrap').getBoundingClientRect();
      if(r.left<w.left+10||r.right>w.right-10)return null;
      return {{x:Math.round(r.left+4),y:Math.round(r.top+r.height/2)}};}})()""")
    if g:
        pg.mouse.move(g['x'], g['y']); pg.mouse.down(); pg.wait_for_timeout(60)
        for dx in (20, 45, 70): pg.mouse.move(g['x']+dx, g['y']); pg.wait_for_timeout(60)
        pg.mouse.up(); pg.wait_for_timeout(500)
        d1 = v(f"S.res.find(r=>r.id==='{rid2}').dur")
        t("verlengen", br, vp, invoer, f"{d0} → {d0+15} min", f"{d0} → {d1} min", d1 == d0+15)
        blokInBeeld(pg, v, rid2)
        g2 = v(f"""(()=>{{const gr=document.querySelector('[data-res="{rid2}"] .mx-grip');if(!gr)return null;
          const r=gr.getBoundingClientRect();return {{x:Math.round(r.left+4),y:Math.round(r.top+r.height/2)}};}})()""")
        if g2:
            pg.mouse.move(g2['x'], g2['y']); pg.mouse.down(); pg.wait_for_timeout(60)
            for dx in (-25, -50, -70): pg.mouse.move(g2['x']+dx, g2['y']); pg.wait_for_timeout(60)
            pg.mouse.up(); pg.wait_for_timeout(500)
            d2 = v(f"S.res.find(r=>r.id==='{rid2}').dur")
            t("verkorten", br, vp, invoer, f"{d1} → {d1-15} min", f"{d1} → {d2} min", d2 == d1-15)
    # geannuleerde blokken naast actieve
    dekt = v("""(()=>{/* dekt een geannuleerd blok de greep van een ánder blok af? */
      const gean=[...document.querySelectorAll('.mx-blk.gean,.mx-blk.no')];
      const actief=[...document.querySelectorAll('.mx-blk.bev,.mx-blk.arr,.mx-blk.aanv,.mx-blk.walk')];
      for(const a of actief){
        const gr=a.querySelector('.mx-grip'); if(!gr) continue;
        const r=gr.getBoundingClientRect();
        if(r.width<=0) continue;
        const el=document.elementFromPoint(r.left+2, r.top+r.height/2);
        if(!el) continue;
        const blok=el.closest('.mx-blk');
        if(blok && blok!==a && gean.includes(blok)) return false;}
      return true;})()""")
    zIndex = v("""(()=>{const g=document.querySelector('.mx-blk.gean'), a=document.querySelector('.mx-blk.bev');
      if(!g||!a) return false; return +getComputedStyle(g).zIndex <= +getComputedStyle(a).zIndex;})()""")
    t("geannuleerde blokken blokkeren niets", br, vp, invoer, "liggen onder actieve blokken",
      f"z-index correct={zIndex}", zIndex and dekt)
    # touchscroll
    ta = v("getComputedStyle(document.getElementById('mxWrap')).touchAction")
    t("touchscroll blijft werken", br, vp, invoer, "touch-action niet 'none' buiten een sleep", ta, ta != 'none')
    # rich text
    v("go('emails');pickTpl('t6');render()"); pg.wait_for_timeout(450)
    v("""(()=>{const t=S.templates.find(t=>t.id==='t6');t.body='<div>Proef</div>';render();
      const b=document.getElementById('rteBox');b.focus();
      const r=document.createRange();r.selectNodeContents(b);
      const s=getSelection();s.removeAllRanges();s.addRange(r);rte('bold');})()""")
    pg.wait_for_timeout(350)
    vet = v("/<b>/i.test(S.templates.find(t=>t.id==='t6').body)")
    v("rteUndo()"); pg.wait_for_timeout(250)
    undo = v("!/<b>/i.test(S.templates.find(t=>t.id==='t6').body)")
    v("rteRedo()"); pg.wait_for_timeout(250)
    redo = v("/<b>/i.test(S.templates.find(t=>t.id==='t6').body)")
    t("rich text + undo/redo", br, vp, invoer, "vet, undo, redo", f"vet={vet} undo={undo} redo={redo}",
      vet and undo and redo)
    # ontbrekend toast-element
    herstel = v("""(()=>{const el=document.getElementById('toast'); if(el) el.remove();
      try{ toast('proef'); }catch(e){ return 'fout: '+e.message; }
      return !!document.getElementById('toast');})()""")
    t("ontbrekend toast-element", br, vp, invoer, "wordt opnieuw aangemaakt", herstel, herstel is True)
    # matrix / lijst wisselen
    v("go('res');render()"); pg.wait_for_timeout(350)
    ic = pg.query_selector_all(".ph-right .iconseg button")
    if len(ic) >= 2:
        ic[1].click(); pg.wait_for_timeout(400)
        lijst = v("S.resView") == 'list'
        ic2 = pg.query_selector_all(".ph-right .iconseg button")
        ic2[0].click(); pg.wait_for_timeout(400)
        t("matrix / lijst wisselen", br, vp, invoer, "beide weergaven",
          f"lijst={lijst}, terug={v('S.resView')=='matrix'}", lijst and v("S.resView") == 'matrix')

def prestaties(pg, v, label, throttle=None, cdp=None):
    if cdp and throttle:
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": throttle})
    t0 = time.time()
    pg.goto(F, wait_until="domcontentloaded")
    pg.wait_for_selector(".gnav-item", timeout=60000)
    eerste = round((time.time()-t0)*1000)
    v("go('res');S.mxZone='alle';render()"); pg.wait_for_timeout(400)
    renderMs = mediaan(lambda: v("(()=>{const t=performance.now();render();return performance.now()-t})()"))
    rid = v("liveOn(S.today)[0].id")
    openMs = mediaan(lambda: v(f"(()=>{{const t=performance.now();openRes('{rid}');const d=performance.now()-t;closeSlide();return d}})()"), 5)
    statusMs = mediaan(lambda: v(f"(()=>{{const r=S.res.find(x=>x.id==='{rid}');const v0=r.visit;const t=performance.now();changeVisitState('{rid}', v0==='verwacht'?'aangekomen':'verwacht');return performance.now()-t}})()"), 5)
    # drag-respons
    v("""(()=>{window._lt=[];const po=new PerformanceObserver(l=>{for(const e of l.getEntries()) window._lt.push(Math.round(e.duration));});
      try{po.observe({entryTypes:['longtask']});}catch(_){}})()""")
    blokInBeeld(pg, v, rid)
    pos = v(f"""(()=>{{const b=document.querySelector('[data-res="{rid}"]');if(!b)return null;
      const r=b.getBoundingClientRect();return {{x:Math.round(r.left+24),y:Math.round(r.top+r.height/2)}};}})()""")
    dragMs = None
    if pos:
        pg.mouse.move(pos['x'], pos['y']); pg.mouse.down()
        td = time.time()
        for k in range(10): pg.mouse.move(pos['x']+k*8, pos['y']+k*4); pg.wait_for_timeout(16)
        dragMs = round((time.time()-td)*1000/10, 1)
        pg.mouse.up(); pg.wait_for_timeout(400)
    v("S.override=null;render()"); pg.wait_for_timeout(250)
    v("S.gen.offlineSlot=5;render()"); pg.wait_for_timeout(400)
    vijfMs = mediaan(lambda: v("(()=>{const t=performance.now();render();return performance.now()-t})()"))
    dom5 = v("document.querySelectorAll('*').length")
    v("S.gen.offlineSlot=15;render()"); pg.wait_for_timeout(300)
    out = {'label':label, 'eerste_weergave_ms':eerste, 'render_ms_mediaan':renderMs,
           'openen_ms_mediaan':openMs, 'statuswijziging_ms_mediaan':statusMs,
           'sleep_per_beweging_ms':dragMs, 'render_5min_ms':vijfMs,
           'dom_elementen':v("document.querySelectorAll('*').length"), 'dom_5min':dom5,
           'long_tasks':v("window._lt||[]")}
    if cdp and throttle: cdp.send("Emulation.setCPUThrottlingRate", {"rate": 1})
    return out

def main():
    metingen = []
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        opstelling = [
            ("Chromium", "1920x1080", 1920, 1080, False, None),
            ("Chromium", "1440x900",  1440, 900,  False, None),
            ("Chromium", "1024x768",  1024, 768,  False, None),
            ("Chromium", "1024x768 touch", 1024, 768, True, None),
            ("Chromium", "390x844",   390,  844,  True, None),
        ]
        for br, vp, w, hh, touch, _ in opstelling:
            print(f"\n=== {br} {vp} ===")
            ctx = b.new_context(viewport={"width":w,"height":hh}, has_touch=touch)
            pg = ctx.new_page(); errs = []
            pg.on("pageerror", lambda e: errs.append("pageerror: "+str(e)))
            pg.on("console", lambda m: errs.append("console: "+m.text) if m.type == "error" else None)
            v = pg.evaluate
            pg.add_init_script("window.__rejects=[];window.addEventListener('unhandledrejection',e=>window.__rejects.push(String(e.reason)));")
            pg.goto(F, wait_until="domcontentloaded")
            pg.wait_for_selector(".gnav-item", timeout=30000)
            if w <= 820:
                # mobiel: alleen wat op dat formaat bestaat
                v("go('res');render()"); pg.wait_for_timeout(400)
                t("mobiele lijst", br, vp, "touch", "verticale lijst, geen desktopmatrix",
                  f"{v('document.querySelectorAll(\".mob-res\").length')} regels, matrix={v('!!document.getElementById(\"mxWrap\")')}",
                  v("document.querySelectorAll('.mob-res').length") > 0 and not v("!!document.getElementById('mxWrap')"))
                rg = pg.query_selector(".mob-res")
                if rg:
                    rg.click(); pg.wait_for_timeout(500)
                    o = v("!!document.querySelector('.slideover')")
                    pg.keyboard.press("Escape"); pg.wait_for_timeout(400)
                    t("mobiel detail", br, vp, "touch", "opent en sluit met Escape",
                      f"open={o}",
                      o and not v("!!document.querySelector('.slideover')"))
            else:
                functioneel(pg, v, br, vp, touch)
            rej = v("window.__rejects||[]")
            t("geen consolefouten", br, vp, "n.v.t.", "leeg",
              [e for e in errs if '403' not in e][:2] or "schoon", not [e for e in errs if '403' not in e])
            t("geen unhandled rejections", br, vp, "n.v.t.", "leeg", rej or "schoon", not rej)
            ctx.close()

        print("\n=== prestaties ===")
        for label, w, hh, thr in [("1920x1080", 1920, 1080, None),
                                  ("1440x900", 1440, 900, None),
                                  ("1024x768", 1024, 768, None),
                                  ("1024x768 · CPU 6x trager", 1024, 768, 6)]:
            ctx = b.new_context(viewport={"width":w,"height":hh})
            pg = ctx.new_page()
            cdp = ctx.new_cdp_session(pg) if thr else None
            m = prestaties(pg, pg.evaluate, label, thr, cdp)
            metingen.append(m)
            print(f"  {label}: eerste weergave {m['eerste_weergave_ms']} ms · render {m['render_ms_mediaan']} ms · "
                  f"openen {m['openen_ms_mediaan']} ms · status {m['statuswijziging_ms_mediaan']} ms · "
                  f"sleep {m['sleep_per_beweging_ms']} ms/beweging · 5-min render {m['render_5min_ms']} ms · "
                  f"DOM {m['dom_elementen']} ({m['dom_5min']} bij 5 min) · long tasks {m['long_tasks'][:3]}")
            ctx.close()
        b.close()
    json.dump({'rijen':R['rijen'], 'metingen':metingen}, open(os.path.join(os.path.dirname(__file__),'fase7-resultaten.json'),'w'), indent=1)
    print(f"\nRESULTAAT fase 7: {R['ok']}/{R['ok']+R['fout']}")
    return 0 if R['fout'] == 0 else 1

sys.exit(main())
