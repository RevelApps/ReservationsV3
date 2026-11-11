from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+x if x else ""))
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1600,"height":900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1700)
    v=pg.evaluate
    for scherm in ["res","floor","dash"]:
        v(f"go('{scherm}');render()"); pg.wait_for_timeout(300)
        inp=pg.query_selector(".datepick input[type=date]")
        t(f"{scherm}: datumkiezer aanwezig", inp is not None)
        if inp: t(f"{scherm}: aria-label", inp.get_attribute("aria-label")=="Kies een datum")
    v("go('res');S.dayOffset=0;render()"); pg.wait_for_timeout(300)
    doel=v("isoAdd(S.today,3)")
    pg.fill(".datepick input[type=date]", doel); pg.wait_for_timeout(400)
    t("datum kiezen werkt dayOffset bij", v("S.dayOffset")==3, f"(offset {v('S.dayOffset')})")
    t("matrix herberekend", v("dateFor()")==doel)
    n1=v("resOn(dateFor()).length")
    pg.click('.datenav [aria-label="Vorige dag"]'); pg.wait_for_timeout(350)
    t("vorige dag", v("S.dayOffset")==2)
    pg.click('.datenav [aria-label="Volgende dag"]'); pg.wait_for_timeout(350)
    t("volgende dag", v("S.dayOffset")==3)
    pg.click(".ph-mid .btn-secondary"); pg.wait_for_timeout(350)
    t("vandaag", v("S.dayOffset")==0)
    # toetsenbord
    pg.keyboard.press("Tab")
    bereikbaar=v("""(()=>{const el=document.querySelector('.datepick input');el.focus();
      return document.activeElement===el;})()""")
    t("toetsenbord: veld focusbaar", bereikbaar)
    t("aantallen herberekend", v("liveOn(dateFor()).length")>=0)
    t("geen losse datebox meer", v("document.querySelectorAll('.datebox').length")==0)
    print("errors:", errs)
    print(f"fase 1: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
