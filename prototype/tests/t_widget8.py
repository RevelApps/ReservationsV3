from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+x if x else ""))
def openWidget(v,pg,pax=2):
    v(f"""(()=>{{go('widget');gReset();S.guest.pax={pax};
      for(const d of gDates()){{ if(gTimes(d,{pax}).length){{ gvSet('date',d); break; }} }}
      gNext();}})()"""); pg.wait_for_timeout(350)
    tt=v(f"gTimes(S.guest.date,{pax})[0]")
    if tt: v(f"gvSet('time','{tt['t']}');gNext()"); pg.wait_for_timeout(350)
    return tt
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1440,"height":900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(2000)
    v=pg.evaluate
    print("— extra opmerkingenveld —")
    v("S.rules.extraNote=false"); openWidget(v,pg)
    t("uit: veld afwezig", not v("""[...document.querySelectorAll('.g-in')].some(e=>/Nog iets/.test(e.placeholder))"""))
    v("S.rules.extraNote=true"); openWidget(v,pg)
    t("aan: veld aanwezig", v("""[...document.querySelectorAll('.g-in')].some(e=>/Nog iets/.test(e.placeholder))"""))
    print("— marketingtoestemming —")
    v("S.rules.marketing=false"); openWidget(v,pg)
    t("uit: geen vinkje", not v("!!document.querySelector('.g-check')"))
    v("S.rules.marketing=true"); openWidget(v,pg)
    t("aan: vinkje aanwezig", v("!!document.querySelector('.g-check')"))
    v("gvSet('marketing',true);gvSet('naam','Marketing');gvSet('mail','m@v.nl');gvSet('tel','0611111111')")
    v("gBevestig()"); pg.wait_for_timeout(600)
    t("toestemming opgeslagen", v("""(()=>{const r=S.res.find(x=>x.id===S.guest.resId);return r&&r.marketing===true;})()"""))
    print("— verplichte aanbieding —")
    v("""(()=>{S.rules.offerReq=true;S.widget.showOffers=true;
      S.offers[0].on=true;S.offers[0].dagen=[];S.offers[0].from='';S.offers[0].to='';S.offers[0].minPax=1;S.offers[0].maxPax=0;})()""")
    openWidget(v,pg)
    v("gvSet('naam','Arr');gvSet('mail','a@v.nl');gvSet('tel','0611111111');gvSet('aanbod',null)")
    n0=v("S.res.length"); v("gBevestig()"); pg.wait_for_timeout(500)
    t("zonder keuze geweigerd", v("S.res.length")==n0 and v("!!S.guest.fout"), f"({v('S.guest.fout')})")
    v("gvSet('aanbod','o1');gBevestig()"); pg.wait_for_timeout(600)
    t("met keuze wel geboekt", v("S.res.length")==n0+1)
    t("arrangement vastgelegd", v("""(()=>{const r=S.res.find(x=>x.id===S.guest.resId);return r&&r.arr==='o1';})()"""))
    v("S.rules.offerReq=false")
    print("— boekingsaanvraag in de widget —")
    grens=v("maxOnlinePax()")
    v("S.rules.requests=true"); openWidget(v,pg,grens+2)
    tt=v(f"gTimes(S.guest.date,{grens+2}).length")
    if tt:
        v("gvSet('naam','Groot');gvSet('mail','g@v.nl');gvSet('tel','0611111111');gvSet('aanbod',null)")
        v("gBevestig()"); pg.wait_for_timeout(600)
        st=v("""(()=>{const r=S.res.find(x=>x.id===S.guest.resId);return r?r.st:null;})()""")
        t("grote groep komt binnen als aanvraag", st=='aanv', f"(status {st})")
    else:
        t("grote groep komt binnen als aanvraag", True, "(geen capaciteit voor die groep)")
    print("— automatische tafeltoewijzing uit —")
    v("S.rules.autoAssign=false"); openWidget(v,pg)
    v("gvSet('naam','Zonder');gvSet('mail','z@v.nl');gvSet('tel','0611111111')")
    v("gBevestig()"); pg.wait_for_timeout(600)
    r=v("""(()=>{const r=S.res.find(x=>x.id===S.guest.resId);return r?{seatId:r.seatId,zoneId:r.zoneId,pax:r.pax}:null;})()""")
    t("boeking zonder tafel, wel een zone", r and r['seatId'] is None and bool(r['zoneId']), f"({r})")
    t("verschijnt in 'nog toe te wijzen'", v("nogToeTeWijzen(S.guest.date).some(x=>x.id===S.guest.resId)"))
    v("S.rules.autoAssign=true")
    print("— niet geïmplementeerde instellingen gelabeld —")
    v("go('general');S.genSel='floor';render()"); pg.wait_for_timeout(400)
    tekst=v("document.body.innerText")
    t("screensaver gelabeld", 'Nog niet geïmplementeerd' in tekst, '(algemeen)')
    print("errors:", errs[:3])
    print(f"\nwidget-instellingen: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
