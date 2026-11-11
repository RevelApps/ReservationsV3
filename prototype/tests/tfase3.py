from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+x if x else ""))
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1440,"height":900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1700)
    v=pg.evaluate
    v("go('res');S.mxZone='alle';render()"); pg.wait_for_timeout(400)
    print("-- scenario 1: één laag --")
    pg.click('.ph-right .btn-primary'); pg.wait_for_timeout(450)
    t("slide-over open", v("!!document.querySelector('.slideover')"))
    t("aria-modal", v("document.querySelector('.slideover').getAttribute('aria-modal')")=='true')
    t("achtergrond inert", v("!!document.querySelector('.gnav[inert]')"))
    t("focus in de laag", v("!!document.querySelector('.slideover').contains(document.activeElement)"))
    t("focusstack diep 1", v("LAGEN.length")==1)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(450)
    t("Escape sluit", not v("!!document.querySelector('.slideover')"))
    t("inert opgeruimd", not v("!!document.querySelector('.gnav[inert]')"))
    t("focus terug op de knop", v("document.activeElement && document.activeElement.closest('.ph-right')!==null"))
    t("stack leeg", v("LAGEN.length")==0)
    print("-- scenario 2: override boven nieuwe reservering --")
    v("""(()=>{const w=document.getElementById('mxWrap');const rng=dayRange(dateFor());
      const tb=allTables().find(t=>t.s>=2);
      liveNear(dateFor()).filter(r=>seatTafelIds(r).includes(tb.id)).forEach(r=>r.st='gean');
      newRes(hhmm(rng.to), tb.id); S.draft.name='Overtest';})()""")
    pg.wait_for_timeout(450)
    t("editor open", v("!!document.querySelector('.slideover')"))
    pg.click(".slideover .edbar .btn-primary"); pg.wait_for_timeout(500)
    heeftOv = v("!!document.querySelector('.ovbox')")
    t("override geopend bovenop", heeftOv)
    if heeftOv:
        t("stack diep 2", v("LAGEN.length")==2, f"({v('LAGEN.map(l=>l.soort).join(" > ")')})")
        t("override aria-modal", v("document.querySelector('.ovbox').getAttribute('aria-modal')")=='true')
        t("focus in de override", v("!!document.querySelector('.ovbox').contains(document.activeElement)"))
        pg.keyboard.press("Escape"); pg.wait_for_timeout(450)
        t("Escape sluit alleen de override", not v("!!document.querySelector('.ovbox')") and v("!!document.querySelector('.slideover')"))
        t("focus terug binnen de editor, niet de matrix",
          v("!!document.querySelector('.slideover') && document.querySelector('.slideover').contains(document.activeElement)"),
          f"(actief: {v('document.activeElement?document.activeElement.className.slice(0,28):null')})")
        pg.keyboard.press("Escape"); pg.wait_for_timeout(450)
        t("tweede Escape sluit de editor", not v("!!document.querySelector('.slideover')"))
        t("stack leeg", v("LAGEN.length")==0)
    print("-- scenario 3: menu in de editor --")
    rid=v("liveOn(S.today)[0].id")
    v(f"openRes('{rid}')"); pg.wait_for_timeout(450)
    mk=pg.query_selector('[aria-label="Meer acties"]')
    if mk:
        t("aria-expanded staat op false", mk.get_attribute("aria-expanded")=="false")
        mk.click(); pg.wait_for_timeout(400)
        t("menu open, stack diep 2", v("LAGEN.length")==2, f"({v('LAGEN.map(l=>l.soort).join(" > ")')})")
        t("aria-expanded nu true", v("document.querySelector('[aria-label=\"Meer acties\"]').getAttribute('aria-expanded')")=="true")
        t("menu heeft role", v("!!document.querySelector('#opMenu[role=menu]')"))
        pg.keyboard.press("Escape"); pg.wait_for_timeout(400)
        t("Escape sluit het menu, editor blijft", not v("S.opMenu") and v("!!document.querySelector('.slideover')"))
        pg.keyboard.press("Escape"); pg.wait_for_timeout(400)
        t("daarna sluit de editor", not v("!!document.querySelector('.slideover')"))
    print("-- scrim volgt dezelfde route --")
    v(f"openRes('{rid}')"); pg.wait_for_timeout(450)
    pg.click(".scrim", position={"x":40,"y":300}); pg.wait_for_timeout(450)
    t("scrimklik sluit en herstelt focus", not v("!!document.querySelector('.slideover')") and v("LAGEN.length")==0)
    print("-- focusval --")
    v("go('res');render()"); pg.wait_for_timeout(300)
    pg.click('.ph-right .btn-primary'); pg.wait_for_timeout(450)
    binnen=True
    for _ in range(14):
        pg.keyboard.press("Tab"); pg.wait_for_timeout(45)
        if not v("!!document.querySelector('.slideover') && document.querySelector('.slideover').contains(document.activeElement)"):
            binnen=False; break
    t("Tab blijft binnen de dialoog", binnen)
    for _ in range(6):
        pg.keyboard.press("Shift+Tab"); pg.wait_for_timeout(45)
    t("Shift+Tab blijft binnen de dialoog",
      v("!!document.querySelector('.slideover') && document.querySelector('.slideover').contains(document.activeElement)"))
    v("closeSlide()"); pg.wait_for_timeout(300)
    print("errors:", errs[:2])
    print(f"\nfase 3: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
