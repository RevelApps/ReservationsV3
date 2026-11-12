from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+x if x else ""))
SCHERMEN=["res","wait","guests","messages","general","avail","zones","rules","gtags","rtags",
          "phases","offers","menus","emails","staff","stay","arrival","widget","reviews","intg"]
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1440,"height":900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1700)
    v=pg.evaluate
    rest={}; genest=0; verborgen=0
    for s in SCHERMEN:
        v(f"go('{s}')"); pg.wait_for_timeout(110)
        r=v("""()=>{
          const NAT='a[href],button,input,select,textarea,[role=button],[role=switch],[contenteditable=true]';
          const over=[...document.querySelectorAll('[onclick]')].filter(e=>
            !e.matches(NAT) && !e.hasAttribute('tabindex') && e.getAttribute('role')!=='presentation').length;
          const gen=[...document.querySelectorAll('button button,button a,a button,[role=button] button')].length;
          const verb=[...document.querySelectorAll('[tabindex="0"]')].filter(e=>{
            const cs=getComputedStyle(e); return cs.display==='none'||cs.visibility==='hidden';}).length;
          return {over,gen,verb};}""")
        if r['over']: rest[s]=r['over']
        genest+=r['gen']; verborgen+=r['verb']
    t("geen klikbare elementen buiten de tabvolgorde", not rest, str(rest))
    t("geen geneste interactieve elementen", genest==0, f"({genest})")
    t("verborgen bediening niet in de tabvolgorde", verborgen==0, f"({verborgen})")
    # Enter en Spatie op een rij
    v("go('guests');render()"); pg.wait_for_timeout(350)
    rij=pg.query_selector('tr[data-klikbaar]')
    t("rijen hebben tabindex en naam", rij is not None and rij.get_attribute("aria-label") is not None,
      f"({rij.get_attribute('aria-label') if rij else '-'})")
    if rij:
        voor=v("S.guestSel")
        v("document.querySelector('tr[data-klikbaar]').focus()")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(400)
        t("Enter opent de rij", v("S.guestSel")!=voor, f"({voor} → {v('S.guestSel')})")
        v("S.guestSel=null;render()"); pg.wait_for_timeout(300)
        v("document.querySelector('tr[data-klikbaar]').focus()")
        pg.keyboard.press(" "); pg.wait_for_timeout(400)
        t("Spatie opent de rij", v("S.guestSel")!=None)
        t("Spatie scrollt de pagina niet", v("window.scrollY")==0)
    # volledige flow zonder muis
    v("""(()=>{go('res');S.mxZone='alle';S.resSel=null;S.slide=null;
      /* toon alleen de zone van een reservering die verlengd kán worden,
         zodat de toetsenbordstap ook iets te doen heeft */
      const c=liveOn(S.today).filter(r=>r.seatId&&!seatInfo(r.seatId).combo);
      const g=c.find(r=>validateReservation(Object.assign({},r,{dur:r.dur+operatorSlotStep()}),
        {ignoreId:r.id,skip:['arrival-cap','service-cap']}).ok);
      if(g){const z=zoneById(resZoneId(g)); if(z) S.mxZone=z.id; window._goed=g.id;}
      render();})()"""); pg.wait_for_timeout(450)
    # eerst: is elk blok überhaupt in de tabvolgorde?
    t("reserveringsblokken in de tabvolgorde",
      v("[...document.querySelectorAll('.mx-blk')].every(b=>b.tabIndex>=0)"))
    doel=v("window._goed")
    gevonden=False; stappen=0
    if doel:
        v(f"document.querySelector('[data-res=\"{doel}\"]').focus()")
        gevonden=v(f"document.activeElement && document.activeElement.dataset.res==='{doel}'")
    t("reserveringsblok krijgt focus", gevonden, f"({doel})")
    if gevonden:
        pg.keyboard.press("Enter"); pg.wait_for_timeout(450)
        t("Enter opent de reservering", v("!!document.querySelector('.slideover')"))
        if v("!!document.querySelector('.slideover')"):
            knop=pg.query_selector('[aria-label="Verblijfsduur verlengen"]')
            if knop:
                rid=v("S.resSel"); d0=v(f"S.res.find(r=>r.id==='{rid}').dur")
                knop.focus(); pg.keyboard.press("Enter"); pg.wait_for_timeout(450)
                t("duur wijzigen met toetsenbord", v(f"S.res.find(r=>r.id==='{rid}').dur")!=d0)
            pg.keyboard.press("Escape"); pg.wait_for_timeout(350)
            t("Escape sluit", not v("!!document.querySelector('.slideover')"))
    t("focus altijd zichtbaar", v("""(()=>{const s=[...document.styleSheets].flatMap(x=>{try{return [...x.cssRules]}catch(_){return []}});
      return s.some(r=>r.selectorText&&r.selectorText.includes(':focus-visible'));})()"""))
    print("errors:", errs[:2])
    print(f"\nfase 5: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
