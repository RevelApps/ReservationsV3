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
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1900)
    v=pg.evaluate
    rid=v("liveOn(S.today).find(r=>r.seatId&&!seatInfo(r.seatId).combo).id")
    v(f"openRes('{rid}');S.edTab='hist';render()"); pg.wait_for_timeout(450)
    n0=v(f"S.res.find(r=>r.id==='{rid}').log.length")
    print("— één regel per bewerking —")
    veld=pg.query_selector('input[type=text]')
    v(f"S.edTab='alg';render()"); pg.wait_for_timeout(300)
    naamveld=pg.query_selector('.slideover input[type=text]')
    if naamveld:
        naamveld.click()
        pg.keyboard.press("Control+a")
        pg.keyboard.type("Een hele lange naam met veel tekens", delay=12)
        pg.wait_for_timeout(300)
        tussentijds=v(f"S.res.find(r=>r.id==='{rid}').log.length")
        t("typen logt niet per aanslag", tussentijds==n0, f"({n0} → {tussentijds} tijdens typen)")
        pg.keyboard.press("Tab"); pg.wait_for_timeout(500)
        na=v(f"S.res.find(r=>r.id==='{rid}').log.length")
        t("één regel na afloop", na==n0+1, f"({n0} → {na})")
    print("— notitie —")
    n1=v(f"S.res.find(r=>r.id==='{rid}').log.length")
    ta=pg.query_selector('.slideover textarea')
    if ta:
        ta.click(); pg.keyboard.type("Notitie met tweeënveertig tekens erin, ruim.", delay=10)
        pg.wait_for_timeout(200); pg.keyboard.press("Tab"); pg.wait_for_timeout(500)
        t("notitie geeft één regel", v(f"S.res.find(r=>r.id==='{rid}').log.length")==n1+1,
          f"({n1} → {v(f'S.res.find(r=>r.id==="{rid}").log.length')})")
    print("— maskering en metadata —")
    v(f"""(()=>{{const r=S.res.find(x=>x.id==='{rid}');
      tekstBewerk('{rid}','tel','0612345678'); tekstCommit('{rid}','tel');
      tekstBewerk('{rid}','mail','gast@voorbeeld.nl'); tekstCommit('{rid}','mail');}})()""")
    pg.wait_for_timeout(400)
    tel=v(f"""(()=>{{const l=S.res.find(r=>r.id==='{rid}').log; const e=l.filter(x=>/Telefoon/.test(x.actie)).pop(); return e?e.nieuw:null;}})()""")
    mail=v(f"""(()=>{{const l=S.res.find(r=>r.id==='{rid}').log; const e=l.filter(x=>/E-mail/.test(x.actie)).pop(); return e?e.nieuw:null;}})()""")
    t("telefoon gemaskeerd", tel and '···' in tel and '0612' not in tel, f"({tel})")
    t("e-mail gemaskeerd", mail and '···' in mail, f"({mail})")
    t("medewerker-id en naam vastgelegd", v(f"""(()=>{{const e=S.res.find(r=>r.id==='{rid}').log.slice(-1)[0];
      return !!e.wieId && !!e.wie && !!e.tm;}})()"""))
    print("— status, undo, override —")
    v(f"changeBookingStatus('{rid}','gean')"); pg.wait_for_timeout(350)
    t("annuleren gelogd", v(f"S.res.find(r=>r.id==='{rid}').log.some(l=>/Status gewijzigd/.test(l.actie))"))
    und=pg.query_selector('.undo')
    if und:
        und.click(); pg.wait_for_timeout(450)
        t("undo als aparte auditactie", v(f"S.res.find(r=>r.id==='{rid}').log.some(l=>l.soort==='undo')"))
    print("— veertig acties —")
    v(f"""(()=>{{const r=S.res.find(x=>x.id==='{rid}');
      for(let i=0;i<50;i++) logAudit(r,'Testactie '+i,'a','b');}})()""")
    pg.wait_for_timeout(200)
    r=v(f"""(()=>{{const l=S.res.find(x=>x.id==='{rid}').log;
      return {{len:l.length, eersteBewaard:l.some(x=>/Reservering aangemaakt|Status gewijzigd/.test(x.actie))}};}})()""")
    t("historie verdwijnt niet na 40+ acties", r['len']>40 and r['eersteBewaard'],
      f"({r['len']} regels, begin bewaard={r['eersteBewaard']})")
    print("errors:", errs[:2])
    print(f"\naudit: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
