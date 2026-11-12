from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+x if x else ""))
BOOS = ["Chef's table", 'Tafel "A"', '<script>alert(1)</script>', 'onclick=alert(1)',
        'javascript:alert(1)', 'Café Ñoño — Größe', 'T'+('x'*300)]
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1440,"height":900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append("CE:"+m.text) if m.type=="error" and "403" not in m.text else None)
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1900)
    v=pg.evaluate
    print("— stabiele ids —")
    t("alle entiteiten hebben een id", v("""S.zones.every(z=>z.id&&z.tables.every(x=>x.id))
      && S.combos.every(c=>c.id&&Array.isArray(c.tableIds)) && S.guests.every(g=>g.id)
      && S.gtags.every(x=>x.id) && S.rtags.every(x=>x.id) && S.staff.every(e=>e.id)"""))
    t("reserveringen hebben seatId", v("S.res.filter(r=>isLive(r)).every(r=>r.seatId?!!seatInfo(r.seatId):!!zoneById(r.zoneId))"))
    print("— kwaadaardige en bijzondere namen —")
    for naam in BOOS:
        r=v("""(nm)=>{const t=S.zones[0].tables[0];const voor=S.res.filter(r=>seatsOf(r).includes(t.n)).length;
          t.n=nm; touchRes(); go('res'); S.mxZone='alle'; render();
          const na=S.res.filter(r=>seatsOf(r).includes(nm)).length;
          const scriptInDom=[...document.querySelectorAll('script')].some(s=>s.textContent.includes('alert(1)'));
          return {behouden:voor===na, scriptInDom, label:(document.querySelector('.mx-tab b')||{}).textContent};}""", naam)
        t(f"naam {naam[:24]!r}", r['behouden'] and not r['scriptInDom'],
          f"(verwijzingen intact={r['behouden']}, geen script={not r['scriptInDom']})")
    v("""(()=>{S.zones[0].tables[0].n="Chef's table";touchRes();render();})()""")
    pg.wait_for_timeout(300)
    print("— bediening met apostrof —")
    v("go('floor');render()"); pg.wait_for_timeout(450)
    leeg=pg.query_selector('[data-actie="seatNieuw"]')
    if leeg:
        leeg.click(); pg.wait_for_timeout(450)
        t("lege tegel klikbaar met apostrof", v("!!S.draft"), f"(tafel {v('S.draft?seatNaam(S.draft.seatId):null')})")
        v("closeSlide()"); pg.wait_for_timeout(250)
    else: t("lege tegel klikbaar met apostrof", False, "(geen vrije tegel)")
    v("""(()=>{S.gtags[0].name="Chef's keuze";go('guests');S.guestSel=S.guests[0].id;render();})()""")
    pg.wait_for_timeout(450)
    tagk=pg.query_selector('[data-actie="gastTag"]')
    if tagk:
        voor=v("S.guests[0].tags.length")
        tagk.click(); pg.wait_for_timeout(400)
        t("gastkenmerk met apostrof", v("S.guests[0].tags.length")!=voor,
          f"({voor} → {v('S.guests[0].tags.length')})")
    print("— hernoemen en verwijderen —")
    r=v("""(()=>{go('zones');S.seatTab='tables';S.zoneSel=S.zones[0].id;S.tableSel=0;render();
      const t=S.zones[0].tables[0]; const voor=S.res.filter(r=>seatsOf(r).includes(t.n)).length;
      tblSet('n','Hernoemd 1'); const na=S.res.filter(r=>seatsOf(r).includes('Hernoemd 1')).length;
      return {voor,na};})()""")
    t("hernoemen behoudt reserveringen", r['voor']==r['na'], f"({r['voor']} → {r['na']})")
    t("dubbele naam geweigerd", v("""(()=>{const z=S.zones[0];const tweede=z.tables[1];
      S.tableSel=1; tblSet('n','Hernoemd 1'); return tweede.n!=='Hernoemd 1';})()"""))
    t("tafel met reserveringen wordt gearchiveerd", v("""(()=>{
      const z=S.zones[0]; const t=z.tables.find(x=>S.res.some(r=>seatsOf(r).includes(x.n))
        && !S.combos.some(c=>(c.tableIds||[]).includes(x.id)));
      if(!t) return false; const idx=z.tables.indexOf(t);
      S.zoneSel=z.id; S.tableSel=idx; dropTable();
      return !!tableById(t.id) && tableById(t.id).gearchiveerd===true;})()"""))
    t("gearchiveerde tafel wordt niet voorgesteld", v("""(()=>{
      const g=S.zones.flatMap(z=>z.tables).find(t=>t.gearchiveerd); if(!g) return false;
      return !suggestSeats(S.today,19*60,90,2,null).some(o=>o.name===g.n);})()"""))
    t("tafel in combinatie niet verwijderbaar", v("""(()=>{
      const c=S.combos.find(c=>(c.tableIds||[]).length); if(!c) return false;
      const id=c.tableIds[0]; const t=tableById(id);
      const z=S.zones.find(z=>z.tables.includes(t)); const i=z.tables.indexOf(t);
      S.zoneSel=z.id; S.tableSel=i; dropTable();
      return z.tables.includes(t) && !t.gearchiveerd;})()"""))
    t("combinatie met reserveringen niet verwijderbaar", v("""(()=>{
      const c=S.combos.find(c=>comboInGebruik(c.id)>0); if(!c) return false;
      const n0=S.combos.length; dropCombo(c.id); return S.combos.length===n0;})()"""))
    t("zone met reserveringen niet verwijderbaar", v("""(()=>{
      const z=S.zones.find(z=>zoneInGebruik(z.id).res>0); if(!z) return false;
      const n0=S.zones.length; dropZone(z.id); return S.zones.length===n0;})()"""))
    print("— geen inline interpolatie meer —")
    t("geen gebruikersdata in inline JS", v("""(()=>{
      const h=document.documentElement.outerHTML;
      return !/on(click|change)="[^"]*Chef's/.test(h);})()"""))
    print("errors:", errs[:3])
    print(f"\nids+veiligheid: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
