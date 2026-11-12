"""Prestatiemeting op realistische hoeveelheden data (ronde 13, punt 16).

Meet de zwaarste schermen bij 100, 500 en 1000 reserveringen op één dag.
Dit is een meting, geen harde norm: de grenzen staan in KNOWN-LIMITATIONS.md.
"""
from playwright.sync_api import sync_playwright
import klok
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+str(x) if x!='' else ""))
# grenzen uit de meting zelf; de lijstweergave rendert alle rijen en is daarmee
# het traagste scherm bij duizend reserveringen (zie KNOWN-LIMITATIONS.md)
GRENS = {"res":1500, "assign":900, "dash":900, "reports":1500}
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1440,"height":900}); errs=[]
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(2000)
    v=pg.evaluate
    meting = {}
    for aantal in (100, 500, 1000):
        # vul de dag tot 'aantal' reserveringen, zonder tafel (zone-capaciteit uit de weg)
        gemaakt = v(f"""(()=>{{S.gen.overbookOn=true; S.zones.forEach(z=>z.overbookPct=30); S.arrival.capOn=false;
          S.res=S.res.filter(r=>r.date!==S.today);
          const z=S.zones[0].id;
          for (let i=S.res.filter(r=>r.date===S.today).length; i<{aantal}; i++){{
            S.res.push({{id:'p'+i, locationId:locatieId(), date:S.today, t:hhmm(17*60+(i%360)), dur:105, pax:2,
              seatId:null, zoneId:z, name:'Prestatie '+i, st:'bev', visit:'verwacht', src:'telefoon',
              tel:'', mail:'', note:'', arr:'geen', tags:[], ph:null, log:[]}});
          }}
          touchRes(); return S.res.filter(r=>r.date===S.today).length}})()""")
        t(f"{aantal} reserveringen op de demodag klaargezet", gemaakt >= aantal, gemaakt)
        tijden = v("""(()=>{const uit={};
          for (const [nav, view] of [['res','matrix'],['res','list'],['assign',null],['dash',null],['reports',null]]){
            S.nav=nav; if (view) S.resView=view; if (nav==='assign'){S.twPeriode='vandaag';}
            const a=performance.now(); render(); const d=performance.now()-a;
            uit[nav+(view?':'+view:'')]=Math.round(d);
          }
          return uit})()""")
        meting[aantal] = tijden
        print(f"     {aantal} reserveringen: " + ", ".join(f"{k} {vv} ms" for k, vv in tijden.items()))
        for scherm, ms in tijden.items():
            sleutel = scherm.split(":")[0]
            t(f"{aantal} res · {scherm} rendert binnen {GRENS[sleutel]} ms", ms <= GRENS[sleutel], f"{ms} ms")
        knopen = v("document.querySelectorAll('#app *').length")
        t(f"{aantal} res · DOM blijft hanteerbaar (< 12.000 knopen)", knopen < 12000, knopen)
    groei = meting[1000]["res:matrix"] / max(1, meting[100]["res:matrix"])
    t("de matrix schaalt niet kwadratisch (1000 vs 100 res binnen factor 15)", groei < 15, f"factor {groei:.1f}")
    typ = v("""(()=>{S.nav='res'; S.resView='list'; render();
      const el=document.getElementById('resq'); if(!el) return null;
      const a=performance.now(); el.value='Prestatie 42'; el.dispatchEvent(new Event('input',{bubbles:true})); render();
      return Math.round(performance.now()-a)})()""")
    t("zoeken in 1000 reserveringen blijft onder 600 ms", typ is not None and typ < 600, f"{typ} ms")
    t("geen JavaScript-fouten", not errs, errs[:2])
    b.close()
print(f"prestatie: {ok[0]}/{ok[0]+ok[1]}")
sys.exit(1 if ok[1] else 0)
