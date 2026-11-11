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
    DI = v("isoAdd(S.today, ((2 - ((isoToDate(S.today).getDay()+6)%7+1)) + 7) % 7 || 7)")   # eerstvolgende dinsdag
    print("— één begrip, geen oude ids —")
    t("geen S.arrangements meer", v("typeof S.arrangements") == "undefined")
    t("geen oude a1–a3 op reserveringen", v("S.res.filter(r=>/^a\\d$/.test(r.arr)).length") == 0)
    t("elke arr verwijst naar een bestaande aanbieding of 'geen'",
      v("S.res.every(r=>r.arr==='geen'||!!aanbodVan(r.arr))"))
    t("migratie: a2 wordt o1", v("(()=>{const r={arr:'a2'}; if(ARR_LEGACY[r.arr]) r.arr=ARR_LEGACY[r.arr]; return r.arr})()") == "o1")
    t("geen opgeslagen teller of vrije tekst", v("S.offers.every(o=>!('used' in o)&&!('when' in o))"))

    print("— afgeleide samenvatting —")
    W = v("S.offers.map(aanbodWanneer)")
    t("reeks dagen: di t/m do", W[0].startswith("Di t/m do · 17:30–18:30"), W[0])
    t("losse dag voluit", W[1].startswith("Zondag"), W[1])
    t("balie-only zichtbaar", "alleen aan de balie" in W[4], W[4])
    t("losse dagen met komma", v("aanbodWanneer({dagen:[1,3,5],from:'',to:'',minPax:1,maxPax:0})").startswith("Ma, wo, vr"))

    print("— geldigheid per kanaal —")
    g = lambda iso, tm, pax, k: v(f"geldigeAanbiedingen('{iso}', mins('{tm}'), {pax}, '{k}').map(o=>o.id)")
    t("vroege vogel geldt op dinsdag 17:45", "o1" in g(DI, "17:45", 2, "online"))
    t("vroege vogel niet op dinsdag 19:00", "o1" not in g(DI, "19:00", 2, "online"))
    t("vroege vogel niet boven 8 gasten", "o1" not in g(DI, "17:45", 9, "online"))
    t("balie-only niet online", "o5" not in g(DI, "19:00", 2, "online"))
    t("balie-only wel aan de balie", "o5" in g(DI, "19:00", 2, "offline"))
    v("S.offers.find(o=>o.id==='o4').van=isoAdd(S.today,30)")
    t("periode: vóór de looptijd valt hij af", "o4" not in g(DI, "19:00", 2, "offline"))
    v("S.offers.find(o=>o.id==='o4').van=''")

    print("— engine —")
    val = lambda extra, k: v(f"""(()=>{{const tb=S.zones[0].tables[0];
      const x=validateReservation(Object.assign({{date:'{DI}',t:'19:00',dur:105,pax:2,seatId:tb.id,seatId:tb.id,st:'bev',src:'widget'}},{extra}),{{channel:'{k}'}});
      return {{ok:x.ok, e:x.errors.map(e=>e.code), w:x.warnings.map(w=>w.code)}}}})()""")
    r = val("{arr:'o1'}", "online")
    t("online: aanbieding buiten venster → offer-invalid (hard)", "offer-invalid" in r["e"] and not r["ok"], str(r))
    r = val("{arr:'o1'}", "offline")
    t("balie: zelfde aanbieding → alleen waarschuwing", "offer-invalid" in r["w"] and "offer-invalid" not in r["e"], str(r))
    r = val("{arr:'o9'}", "offline")
    t("onbekende aanbieding → no-offer (hard)", "no-offer" in r["e"], str(r))
    r = val("{arr:'o5'}", "online")
    t("balie-only online gekozen → offer-invalid", "offer-invalid" in r["e"], str(r))
    v("S.rules.offerReq=true")
    r = val("{arr:'geen'}", "online")
    t("verplicht + geldende aanbieding + geen keuze → offer-required", "offer-required" in r["e"], str(r))
    r = val("{}", "online")
    t("beschikbaarheidsvraag zonder arr wordt niet geblokkeerd", "offer-required" not in r["e"], str(r))
    t("widgettijden blijven zichtbaar met verplichte aanbieding", v(f"gTimes('{DI}',2).length") > 0)
    v("S.rules.offerReq=false")

    print("— gebruik is afgeleid —")
    voor = v("aanbodGebruik(S.offers.find(o=>o.id==='o4')).totaal")
    res = v(f"""(()=>{{const x=createReservation({{date:'{DI}',t:'19:30',dur:90,pax:2,seatId:null,name:'Teller',src:'telefoon',
      arr:'o4',st:'bev',tel:'',mail:'',note:'',tags:[],visit:'verwacht',ph:null,zoneId:S.zones[0].id}},{{}});
      return {{ok:x.ok, id:x.res&&x.res.id, e:(x.errors||[]).map(e=>e.code)}}}})()""")
    t("reservering met aanbieding aangemaakt", res["ok"], str(res))
    na = v("aanbodGebruik(S.offers.find(o=>o.id==='o4')).totaal")
    t("teller +1 na boeken", na == voor + 1, f"({voor}→{na})")
    if res["ok"]:
        v(f"changeBookingStatus('{res['id']}','gean')")
        t("teller −1 na annuleren", v("aanbodGebruik(S.offers.find(o=>o.id==='o4')).totaal") == voor)

    print("— archiveren en verwijderen —")
    v("dropOffer('o5')")
    t("gekoppelde aanbieding wordt niet verwijderd", v("!!aanbodVan('o5')"))
    v("archiveOffer('o5')")
    t("archiveren zet hem uit", v("aanbodVan('o5').archived && !aanbodVan('o5').on"))
    t("gearchiveerd: niet meer geldig", "o5" not in g(DI, "19:00", 2, "offline"))
    t("gearchiveerd: reservering houdt de naam",
      v("(()=>{const r=S.res.find(r=>r.arr==='o5'); return aanbodNaam(r.arr)})()") == "Zakelijk vast menu · €55,00")
    t("editor toont gearchiveerde waarde als geselecteerd",
      v("(()=>{const r=S.res.find(r=>r.arr==='o5'); return /selected>Zakelijk vast menu · €55,00 — gearchiveerd/.test(aanbodOpties(r))})()"))
    t("aanzetten van gearchiveerde geweigerd", v("offerToggle('o5'); !aanbodVan('o5').on"))
    v("archiveOffer('o5')")
    t("terugzetten", v("!aanbodVan('o5').archived"))
    t("ongebruikte aanbieding mag weg", v("dropOffer('o3'); !aanbodVan('o3')"))

    print("— instellingen bewaken —")
    v("addOffer()"); nid = v("S.offerSel")
    v(f"offerSet('{nid}','from','17:00',true)")
    t("halve tijdsgrens: aanzetten geweigerd", v(f"offerToggle('{nid}'); !aanbodVan('{nid}').on"))
    v(f"offerSet('{nid}','to','18:00',true); offerToggle('{nid}')")
    t("volledige grens: aanzetten lukt", v(f"aanbodVan('{nid}').on"))
    v(f"offerSet('{nid}','to','99:00',true)")
    t("ongeldige tijd zet hem vanzelf uit", v(f"!aanbodVan('{nid}').on"))

    print("— audit en weergave —")
    rid = v("S.res.find(r=>r.date===S.today && r.arr==='geen' && r.st==='bev').id")
    v(f"resSet('{rid}','arr','o4')")
    log = v(f"S.res.find(r=>r.id==='{rid}').log.slice(-1)[0]")
    t("audit toont namen, geen ids", log.get("nieuw") == "Driegangenmenu · €39,50" and log.get("oud") == "Geen", str(log))
    v("go('res');S.resView='matrix';render()"); pg.wait_for_timeout(300)
    t("matrixblok noemt de aanbieding", v(f"(()=>{{const el=document.querySelector('.mx-blk[data-res=\"{rid}\"]'); return !!el && el.outerHTML.includes('Driegangenmenu')}})()"))

    print("— permissie —")
    ander = v("""(()=>{const oud=S.meId; for(const s of S.staff){ switchUser(s.id); if(!can('set.offers')){ return s.id } } switchUser(oud); return null})()""")
    if ander:
        v("offerSet('o1','name','Gekaapt')")
        t("rol zonder set.offers kan niets wijzigen", v("aanbodVan('o1').name") != "Gekaapt")
    else:
        t("rol zonder set.offers gevonden", False)
    t("geen JavaScript-fouten", not errs, str(errs))
    b.close()
print(f"aanbiedingen: {ok[0]}/{ok[0]+ok[1]}")
