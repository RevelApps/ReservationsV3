"""Booking Experiences (FEAT-007) — engine.

Rekent rechtstreeks op de functies in de pagina: het aanbod, de geldigheid, de
capaciteit, het quotum (ook bij twee gelijktijdige widgetsessies), de bevroren
voorwaarden, het één keer verstrekken, Smart Optimization en de rechten.

Klok: donderdag 5 november 2026, 14:00 — morgen is vrijdag (geldig), zaterdag
heeft geen reserveringen (schoon voor de capaciteitsproeven), zondag is ongeldig.
Voor de minimale boekingstermijn draait een tweede pagina op vrijdag 15:30.
"""
import json
import klok
from gpad import HTML
from playwright.sync_api import sync_playwright

ok = [0, 0]
def t(n, c, x=''):
    ok[0 if c else 1] += 1
    print(("OK  " if c else "FOUT") + " " + n + (" " + str(x) if x != '' else ""))

DO, VR, ZA, ZO = "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"
SKIP = "['arrival-cap','service-cap','zone-cap','outside-service']"

def pagina(b, tijd):
    klok.KLOK = tijd
    pg = b.new_page(); fouten = []
    pg.on("pageerror", lambda e: fouten.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded")
    pg.wait_for_function("typeof S==='object' && S.res && S.res.length>100"); pg.wait_for_timeout(300)
    return pg, fouten

GAST = """(over => Object.assign({step:2, date:'%s', time:'17:00', pax:2, done:false, naam:'Gast', mail:'gast@voorbeeld.nl', tel:'0611111111',
  beheer:null, gelegenheid:'', notitie:'', extra:'', marketing:false, aanbod:null, type:null, bx:'bx1', bxVan:'18:00', betaalKeus:'ok',
  aanvraag:false, fout:null, bezig:false, resId:null, betaling:null, dur:null, depRedenen:null}, over))""" % VR

def bevestig(v, over):
    """één widgetsessie bevestigen; geeft de eindtoestand van die gast terug"""
    return v(f"""(()=>{{ const g = {GAST}({json.dumps(over)}); S.guest = g; gBevestig();
      return {{done:g.done, resId:g.resId, fout:g.fout, time:g.time, bx:g.bx, bxVan:g.bxVan, step:g.step}}; }})()""")

def tafels_vol(v, datum, tijd, dur):
    """elke vrije tafel op datum/tijd bezetten (systeemboeking, buiten de caps om)"""
    return v(f"""(()=>{{ let n=0; allTables().forEach(t=>{{ if(!seatFree('{datum}',mins('{tijd}'),{dur},t.id,null)) return;
      const x=createReservation({{date:'{datum}',t:'{tijd}',dur:{dur},pax:Math.min(2,t.s),seatId:t.id,name:'Vol {tijd}',src:'telefoon',st:'bev'}},
        {{system:true,stil:true,skip:{SKIP}}}); if(x.ok) n++; }}); return n; }})()""")

def aanbod(v, datum, tijd, pax=2):
    return v(f"bxAanbod('{datum}','{tijd}',{pax}).map(a=>a.t)")

with sync_playwright() as p:
    b = p.chromium.launch()

    print("— 1. demodata en vorm —")
    pg, fouten = pagina(b, "2026-11-05T14:00:00"); v = pg.evaluate
    x = v("JSON.parse(JSON.stringify(bxVan('bx1')))")
    t("één actief aanbod: vrijdag en zaterdag, 17:00, welkomstdrankje per persoon",
      x["status"] == "actief" and x["dagen"] == [5, 6] and x["alternatieven"] == ["17:00"] and x["beloning"]["soort"] == "welkom"
      and x["beloning"]["per"] == "persoon" and x["modus"] == "handmatig", x["dagen"])
    t("Booking Experiences staan standaard aan in de widget", v("S.widget.experiences") is True and v("bxAan()") is True)
    hist = v("S.res.filter(r=>r.exp).map(r=>r.exp)")
    t("demohistorie: reserveringen met een bevroren afspraak", len(hist) > 0 and all(
      set(["id", "naam", "datum", "tijd", "van", "beloning", "voorwaarden", "vastgelegd", "verstrekt"]) <= set(h) for h in hist), len(hist))
    t("demohistorie: alleen op vrijdag en zaterdag binnen het venster",
      v("S.res.filter(r=>r.exp).every(r=>[5,6].includes(bxDag(r.date)) && r.t>='17:00' && r.t<='17:30')"))
    st = v("S.bxStats.bx1")
    t("demostatistiek: getoond is minstens zo groot als gekozen", st["getoond"] >= st["gekozen"] > 0, st)

    print("— 2. handmatig: aanbod op een geldige dag (acceptatie 1 en 2) —")
    t("vrijdag, gast kiest 18:00: 17:00 en 17:30 worden aangeboden, vaste tijd eerst", aanbod(v, VR, "18:00") == ["17:00", "17:30"], aanbod(v, VR, "18:00"))
    t("zaterdag, 18:00: idem", aanbod(v, ZA, "18:00") == ["17:00", "17:30"])
    t("elk aangeboden tijdstip staat ook in de gewone beschikbaarheid (zelfde engine)",
      v(f"bxAanbod('{VR}','18:00',2).every(a=>gTimes('{VR}',2).some(x=>x.t===a.t))"))
    t("de duur van het aanbod (90 min) wordt gebruikt", v(f"bxAanbod('{VR}','18:00',2).every(a=>a.dur===90)"))
    t("de gekozen tijd zelf is nooit het alternatief", "17:00" not in aanbod(v, VR, "17:00") and aanbod(v, VR, "17:00") == [], aanbod(v, VR, "17:00"))
    t("buiten het tijdvenster geen verschuiving: gast kiest 19:30 → alleen de vaste 17:00", aanbod(v, VR, "19:30") == ["17:00"])
    v("(()=>{const x=bxVan('bx1'); x.venster={van:'17:00',tot:'17:45'}; x.alternatieven=['17:00','17:15','17:30','17:45'];})()")
    n = v(f"bxAanbod('{VR}','19:00',2).length")
    t("nooit meer dan twee alternatieven, ook met vier geldige tijden", n == 2, n)
    t("bij gelijke voorkeur het dichtst bij de gekozen tijd", aanbod(v, VR, "19:00") == ["17:45", "17:30"], aanbod(v, VR, "19:00"))
    v("(()=>{const x=bxVan('bx1'); x.venster={van:'17:00',tot:'17:30'}; x.alternatieven=['17:00'];})()")

    print("— 3. geldigheid (acceptatie 5) —")
    t("zondag: geen aanbod", aanbod(v, ZO, "18:00") == [])
    t("donderdag (vandaag): geen aanbod", aanbod(v, DO, "18:00") == [])
    t("9 personen bij een maximum van 8: geen aanbod", aanbod(v, VR, "18:00", 9) == [] and aanbod(v, VR, "18:00", 8) != [])
    v("bxVan('bx1').maxPax=30")
    grens = v("S.gen.maxResMode==='auto' ? autoMaxPax() : S.rules.maxPax")
    t(f"groepsaanvraag ({grens + 1} personen, online maximum {grens}): geen aanbod — een aanvraag is nog geen boeking",
      v(f"magAanvragen({grens + 1})") is True and aanbod(v, VR, "18:00", grens + 1) == [])
    v("bxVan('bx1').maxPax=8")
    v(f"bxVan('bx1').uitgesloten=['{VR}']")
    t("uitgesloten datum: geen aanbod, de dag erna wel", aanbod(v, VR, "18:00") == [] and aanbod(v, ZA, "18:00") != [])
    v("bxVan('bx1').uitgesloten=[]")
    v(f"bxVan('bx1').van='{ZA}'")
    t("vóór de begindatum: geen aanbod", aanbod(v, VR, "18:00") == [] and aanbod(v, ZA, "18:00") != [])
    v(f"(()=>{{const x=bxVan('bx1'); x.van=''; x.tot='{VR}';}})()")
    t("na de einddatum: geen aanbod", aanbod(v, ZA, "18:00") == [] and aanbod(v, VR, "18:00") != [])
    v("bxVan('bx1').tot=''")
    v("bxVan('bx1').dienst='Lunch'")
    t("beperkt tot de lunch: geen aanbod in de avond", aanbod(v, VR, "18:00") == [])
    v("bxVan('bx1').dienst='Diner'")
    t("beperkt tot het diner: wel", aanbod(v, VR, "18:00") == ["17:00", "17:30"])
    v("bxVan('bx1').dienst='alle'")
    v("bxVan('bx1').status='gepauzeerd'")
    t("gepauzeerd: geen aanbod", aanbod(v, VR, "18:00") == [])
    v("bxVan('bx1').status='actief'")

    print("— 4. capaciteit: alleen wat de engine kan waarmaken (acceptatie 6) —")
    t("zaterdag 17:00 is vooraf boekbaar voor 2", v(f"gTimes('{ZA}',2).some(x=>x.t==='17:00')"))
    n = tafels_vol(v, ZA, "17:00", 45)
    t("alle tafels om 17:00 bezet (tot 17:45, met omdektijd vrij om 18:00)", n >= 25, n)
    t("17:00 en 17:30 staan niet meer in de beschikbaarheid, 18:00 wel",
      v(f"(()=>{{const l=gTimes('{ZA}',2).map(x=>x.t); return !l.includes('17:00') && !l.includes('17:30') && l.includes('18:00');}})()"))
    t("geen aanbod: het alternatief is vol", aanbod(v, ZA, "18:00") == [])
    t("ook geen kaart in de widget", v(f"(()=>{{const g={{date:'{ZA}',time:'18:00',pax:2,bx:null,bxVan:null,aanvraag:false}}; return widgetBx(g);}})()") == "")
    # aankomstspreiding: de 17:00-bak op vrijdag vullen
    v(f"""(()=>{{const x=createReservation({{date:'{VR}',t:'17:00',dur:90,pax:14,seatId:null,zoneId:S.zones[0].id,name:'Groep 17:00',src:'telefoon',st:'bev'}},
      {{system:true,stil:true,skip:['service-cap','zone-cap']}}); return x.ok;}})()""")
    t("vrijdag: 14 gasten om 17:00 = spreiding vol → 17:00 valt af, 17:30 blijft", aanbod(v, VR, "18:00") == ["17:30"], aanbod(v, VR, "18:00"))

    print("— 5. quotum en gelijktijdige sessies (acceptatie 7) —")
    pg.close(); pg, fouten = pagina(b, "2026-11-05T14:00:00"); v = pg.evaluate
    v("bxVan('bx1').quotum=1")
    a = bevestig(v, {"naam": "Gast Een", "mail": "een@voorbeeld.nl", "tel": "0611110001"})
    t("eerste gast boekt 17:00 met het welkomstdrankje", a["done"] and v(f"S.res.find(r=>r.id==='{a['resId']}').exp.id") == "bx1", a)
    t("quotum 1 bereikt: geen aanbod meer op vrijdag", aanbod(v, VR, "18:00") == [] and v(f"bxGebruik('bx1','{VR}')") == 1)
    t("quotum geldt per dag: zaterdag nog wel", aanbod(v, ZA, "18:00") == ["17:00", "17:30"])
    v(f"changeBookingStatus('{a['resId']}','gean',{{gast:true}})")
    t("na annuleren telt de reservering niet meer mee: het aanbod is terug",
      v(f"bxGebruik('bx1','{VR}')") == 0 and aanbod(v, VR, "18:00") == ["17:00", "17:30"])
    t("de geannuleerde reservering houdt haar afspraak", v(f"S.res.find(r=>r.id==='{a['resId']}').exp.id") == "bx1")
    # twee gasten zien allebei het laatste aanbod
    beide = v(f"""(()=>{{const A={GAST}({{naam:'Gast A',mail:'a@voorbeeld.nl',tel:'0611110002'}}), B={GAST}({{naam:'Gast B',mail:'b@voorbeeld.nl',tel:'0611110003'}});
      return [bxControle(A).ok, bxControle(B).ok];}})()""")
    t("gelijktijdig: beide sessies zien nog één plek in het quotum", beide == [True, True])
    a = bevestig(v, {"naam": "Gast A", "mail": "a@voorbeeld.nl", "tel": "0611110002"})
    n0 = v("S.res.length")
    bb = bevestig(v, {"naam": "Gast B", "mail": "b@voorbeeld.nl", "tel": "0611110003"})
    t("gelijktijdig: de eerste bevestiging krijgt het aanbod", a["done"] and v(f"S.res.find(r=>r.id==='{a['resId']}').exp.id") == "bx1")
    t("gelijktijdig: de tweede wordt geweigerd, er wordt niets aangemaakt", not bb["done"] and v("S.res.length") == n0, bb)
    t("gelijktijdig: duidelijke melding en terug naar de eigen tijd 18:00",
      "net niet meer beschikbaar" in (bb["fout"] or "") and "18:00 staat weer klaar" in (bb["fout"] or "") and bb["time"] == "18:00"
      and bb["bx"] is None and bb["step"] == 1, bb["fout"])
    t("het quotum wordt nooit overschreden", v(f"bxGebruik('bx1','{VR}')") == 1)
    c = v("""(()=>{ const g=S.guest; g.step=2; gBevestig(); return {done:g.done, resId:g.resId}; })()""")
    t("de tweede gast boekt daarna gewoon 18:00, zonder experience",
      c["done"] and v(f"[S.res.find(r=>r.id==='{c['resId']}').t, !!S.res.find(r=>r.id==='{c['resId']}').exp]") == ["18:00", False])
    v("bxVan('bx1').quotum=12")
    # totaalgrens over de hele campagne (naast het quotum per dag)
    tot = v("bxGebruikTotaal('bx1')")
    t("totaalgrens: telt alle levende reserveringen met het aanbod, ook uit het verleden",
      tot == v("S.res.filter(r=>r.exp && r.exp.id==='bx1' && ['bev','aanv'].includes(r.st)).length") and tot > 1, tot)
    v(f"bxVan('bx1').totaal={tot + 1}")
    t("totaalgrens nog niet bereikt: aanbod op vrijdag en zaterdag", aanbod(v, VR, "18:00") != [] and aanbod(v, ZA, "18:00") != [])
    d = bevestig(v, {"date": ZA, "naam": "Totaal", "mail": "totaal@voorbeeld.nl", "tel": "0611110004"})
    t("totaalgrens bereikt na één boeking op zaterdag: ook vrijdag geen aanbod meer", d["done"] and aanbod(v, VR, "18:00") == [] and aanbod(v, ZA, "18:00") == [])
    v("bxVan('bx1').totaal=0")
    t("totaalgrens 0 = geen grens", aanbod(v, VR, "18:00") != [])
    # beheerinvoer wordt gecontroleerd, niet stil gecorrigeerd
    v("(()=>{bxSet('bx1','duur',33); bxSet('bx1','termijn',7); bxSet('bx1','dienst','Ontbijt'); bxSet('bx1','van','morgen'); bxSet('bx1','modus','ai');})()")
    x2 = v("JSON.parse(JSON.stringify(bxVan('bx1')))")
    t("ongeldige duur, termijn, dienst, datum en werkwijze worden geweigerd",
      x2["duur"] == 90 and x2["termijn"] == 60 and x2["dienst"] == "alle" and x2["van"] == "" and x2["modus"] == "handmatig", [x2["duur"], x2["termijn"], x2["dienst"], x2["van"], x2["modus"]])
    v("bxSet('bx1','totaal','-5')")
    t("een negatieve totaalgrens wordt 0", v("bxVan('bx1').totaal") == 0)

    print("— 6. de afspraak is bevroren (acceptatie 3, 4 en 8) —")
    rid = a["resId"]
    e = v(f"JSON.parse(JSON.stringify(S.res.find(r=>r.id==='{rid}').exp))")
    t("de reservering staat op 17:00, de afspraak noemt 18:00 als eigen keuze",
      v(f"S.res.find(r=>r.id==='{rid}').t") == "17:00" and e["tijd"] == "17:00" and e["van"] == "18:00" and e["datum"] == VR, e)
    t("de afspraak bevat beloning, aantal per persoon, kosten en voorwaarden",
      {k: e["beloning"][k] for k in ("soort", "label", "per", "aantal", "kosten")} == {"soort": "welkom", "label": "een gratis welkomstdrankje", "per": "persoon", "aantal": 1, "kosten": 4.5}
      and e["voorwaarden"].startswith("Eén welkomstdrankje") and e["verstrekt"] is None, e["beloning"])
    t("de afspraak bevriest ook wat de kassa ermee doet (FEAT-008): productgroep welkomstdrankjes, geen korting",
      e["beloning"].get("pos") == {"groep": "welkom", "product": None} and e["beloning"].get("korting") is None, e["beloning"])
    t("de reservering gebruikt de duur van het aanbod", v(f"S.res.find(r=>r.id==='{rid}').dur") == 90)
    log = v(f"S.res.find(r=>r.id==='{rid}').log.find(l=>l.actie==='Booking Experience gekozen')")
    t("de historie noemt de keuze: van 18:00 naar 17:00", log is not None and log["oud"] == "18:00" and log["nieuw"].startswith("17:00"), log)
    t("de gast ziet '2× gratis welkomstdrankje' (aantal × personen)", v(f"bxAantalLbl(S.res.find(r=>r.id==='{rid}').exp.beloning, 2)") == "2× gratis welkomstdrankje")
    v("""(()=>{const x=bxVan('bx1'); x.naam='Vroeg-vogel'; x.beloning.soort='dessert'; x.beloning.label='een gratis dessert';
      x.beloning.aantal=2; x.beloning.kosten=7; x.beloning.voorwaarden='Anders'; x.duur=120;})()""")
    na = v(f"JSON.parse(JSON.stringify(S.res.find(r=>r.id==='{rid}').exp))")
    t("aanbod gewijzigd (naam, beloning, aantal, kosten, voorwaarden, duur): de bestaande afspraak blijft gelijk", na == e)
    t("de editor van de reservering toont nog steeds het welkomstdrankje",
      "2× gratis welkomstdrankje" in v(f"bxSectie(S.res.find(r=>r.id==='{rid}'))") and "dessert" not in v(f"bxSectie(S.res.find(r=>r.id==='{rid}'))"))
    t("nieuwe gasten krijgen het gewijzigde aanbod",
      v(f"bxBelonZin(bxAanbod('{VR}','18:00',2)[0].x.beloning,2)") == "2× een gratis dessert per persoon")

    print("— 7. één keer verstrekken —")
    v(f"bxVerstrekt('{rid}')")
    vs = v(f"S.res.find(r=>r.id==='{rid}').exp.verstrekt")
    t("verstrekt: aantal = 1 per persoon × 2 personen, met wie en wanneer", vs and vs["aantal"] == 2 and vs["door"] and vs["op"], vs)
    v(f"bxVerstrekt('{rid}')")
    t("een tweede keer verstrekken doet niets", v(f"S.res.find(r=>r.id==='{rid}').log.filter(l=>l.actie==='Beloning verstrekt').length") == 1
      and v("(document.getElementById('toast')||{}).textContent||''").find("al verstrekt") >= 0)
    t("na verstrekken staat er geen knop meer om het nog eens te doen", "Beloning verstrekt</button>" not in v(f"bxSectie(S.res.find(r=>r.id==='{rid}'))"))
    v(f"bxVerstrektTerug('{rid}')")
    t("corrigeren zet het terug, met een auditregel", v(f"S.res.find(r=>r.id==='{rid}').exp.verstrekt") is None
      and v(f"S.res.find(r=>r.id==='{rid}').log.some(l=>l.actie==='Beloning gecorrigeerd: niet verstrekt')"))
    v(f"changeBookingStatus('{rid}','gean',{{gast:true}})"); v(f"bxVerstrekt('{rid}')")
    t("op een geannuleerde reservering valt niets te verstrekken", v(f"S.res.find(r=>r.id==='{rid}').exp.verstrekt") is None
      and "Er valt niets te verstrekken" in v(f"bxSectie(S.res.find(r=>r.id==='{rid}'))"))

    print("— 8. uitzetten en combineren (acceptatie 9 en 10) —")
    pg.close(); pg, fouten = pagina(b, "2026-11-05T14:00:00"); v = pg.evaluate
    voor = v(f"gTimes('{VR}',2).map(x=>x.t)")
    v("S.widget.experiences=false")
    t("uit: geen aanbod en geen kaart", aanbod(v, VR, "18:00") == []
      and v(f"widgetBx({{date:'{VR}',time:'18:00',pax:2,bx:null,bxVan:null,aanvraag:false}})") == "")
    t("uit: de beschikbaarheid verandert niet", v(f"gTimes('{VR}',2).map(x=>x.t)") == voor)
    g = bevestig(v, {"bx": None, "bxVan": None, "time": "18:00", "naam": "Gewoon", "mail": "gewoon@voorbeeld.nl", "tel": "0611110010"})
    t("uit: een gewone boeking loopt zoals altijd", g["done"] and v(f"!!S.res.find(r=>r.id==='{g['resId']}').exp") is False)
    g = bevestig(v, {"naam": "Te laat", "mail": "laat@voorbeeld.nl", "tel": "0611110011"})
    t("uit terwijl de gast nog invult: bevestigen weigert het aanbod en valt terug op 18:00", not g["done"] and g["time"] == "18:00", g["fout"])
    t("uit: bestaande afspraken blijven bij hun reservering", v("S.res.filter(r=>r.exp).length") > 0)
    v("S.widget.experiences=true; S.widget.askType=true")
    g = bevestig(v, {"type": "ty2", "naam": "Beide", "mail": "beide@voorbeeld.nl", "tel": "0611110012"})
    r = v(f"(r=>({{typeId:r.typeId, exp:r.exp&&r.exp.id}}))(S.res.find(r=>r.id==='{g['resId']}'))")
    t("type én experience op één reservering", g["done"] and r == {"typeId": "ty2", "exp": "bx1"}, r)

    print("— 9. Smart Optimization: alleen als het helpt, zonder voorspelling —")
    pg.close(); pg, fouten = pagina(b, "2026-11-05T14:00:00"); v = pg.evaluate
    v("bxVan('bx1').modus='slim'")
    t("lege avond: 17:00 levert niets op → geen aanbod (geen drankje weggeven zonder winst)", aanbod(v, ZA, "18:00") == [], aanbod(v, ZA, "18:00"))
    n = tafels_vol(v, ZA, "21:00", 105)
    t("alle tafels hebben om 21:00 een reservering", n >= 25, n)
    l = v(f"bxAanbod('{ZA}','18:00',2).map(a=>[a.t,a.waarom.join('; ')])")
    t("17:00 maakt vóór 21:00 een extra ronde mogelijk, 18:00 niet → alleen 17:00", [x[0] for x in l] == ["17:00"] and "extra ronde" in l[0][1], l)
    pg.close(); pg, fouten = pagina(b, "2026-11-05T14:00:00"); v = pg.evaluate
    v("bxVan('bx1').modus='slim'")
    v(f"""(()=>{{[0,1,2,3].forEach(i=>{{const t=allTables().filter(t=>t.s>=2&&seatFree('{ZA}',mins('18:00'),120,t.id,null))[0];
      createReservation({{date:'{ZA}',t:'18:00',dur:120,pax:2,seatId:t.id,name:'Druk '+i,src:'telefoon',st:'bev'}},{{system:true,stil:true,skip:{SKIP}}});}});}})()""")
    l = v(f"bxAanbod('{ZA}','18:00',2).map(a=>[a.t,a.waarom.join('; ')])")
    t("18:00 druk (8 aankomsten), 17:00 en 17:30 leeg → aangeboden met de reden", sorted(x[0] for x in l) == ["17:00", "17:30"]
      and all("8 minder aankomsten" in x[1] for x in l), l)
    v("S.rules.autoAssign=false")
    t("zonder automatische tafeltoewijzing kan slim niet rekenen: de editor zegt het", v("bxSlimMogelijk().kan") is False
      and "Automatische tafeltoewijzing staat uit" in v("bxEditor(bxVan('bx1'))"))
    pg.close(); pg, fouten = pagina(b, "2026-11-05T14:00:00"); v = pg.evaluate
    v("bxVan('bx1').modus='slim'; S.rules.autoAssign=false")
    t("…en dan geldt de handmatige werkwijze (aanbod zoals ingesteld)", aanbod(v, ZA, "18:00") == ["17:00", "17:30"])
    t("geen omzetvoorspelling in rapportage of editor", "daarvoor is kassadata nodig" in v("bxRapport(7)")
      and "voorspelt het niet" in v("(()=>{bxVan('bx1').modus='slim'; return bxEditor(bxVan('bx1'));})()"))

    print("— 10. beheer: valideren, verwijderen en rechten —")
    v("go('bx'); bxNieuw()")
    nid = v("S.bxSel")
    t("nieuw aanbod staat gepauzeerd", v(f"bxVan('{nid}').status") == "gepauzeerd")
    v(f"bxStatus('{nid}')")
    t("zonder naam niet te activeren", v(f"bxVan('{nid}').status") == "gepauzeerd" and "naam" in v("(document.getElementById('toast')||{}).textContent||''"))
    v(f"(()=>{{bxSet('{nid}','naam','Proef'); bxSchuif('{nid}','eerder',30); bxStatus('{nid}');}})()")
    t("zonder alternatieve tijd niet te activeren", v(f"bxVan('{nid}').status") == "gepauzeerd" and "alternatieve tijd" in v("(document.getElementById('toast')||{}).textContent||''"))
    v(f"(()=>{{bxAlt('{nid}','17:00'); bxStatus('{nid}');}})()")
    t("met naam en tijd wel", v(f"bxVan('{nid}').status") == "actief")
    v(f"bxWeg('{nid}')")
    t("nooit geboekt: te verwijderen", v(f"bxVan('{nid}')") is None)
    v("bxWeg('bx1')")
    t("geboekt (demohistorie): niet te verwijderen, pauzeren kan", v("!!bxVan('bx1')") and "Pauzeer" in v("(document.getElementById('toast')||{}).textContent||''"))
    a = bevestig(v, {"naam": "Rechten", "mail": "rechten@voorbeeld.nl", "tel": "0611110020"})
    rid = a["resId"]
    t("een reservering met experience om de rechten op te proeven", a["done"] and v(f"!!S.res.find(r=>r.id==='{rid}').exp"))
    v("switchUser('e3')")
    oud = v("bxVan('bx1').quotum"); v("bxNum('bx1','quotum',5)")
    t("gastvrouw kan het aanbod niet wijzigen (set.offers)", v("bxVan('bx1').quotum") == oud and v("canNav('bx')") is False)
    v("switchUser('e4')")
    v(f"bxVerstrekt('{rid}')")
    t("bediening kan het verstrekken registreren (res.phase)", v(f"!!S.res.find(r=>r.id==='{rid}').exp.verstrekt"))
    v(f"bxVerstrektTerug('{rid}')")
    t("bediening kan het niet terugdraaien (res.edit)", v(f"!!S.res.find(r=>r.id==='{rid}').exp.verstrekt"))
    t("geen JavaScript-fouten", not fouten, fouten[:2])
    pg.close()

    print("— 10b. rapportage: per avond en de kostenraming —")
    pg, fouten = pagina(b, "2026-11-05T14:00:00"); v = pg.evaluate
    rijen = v("bxAvonden(30)")
    t("per avond: alleen avonden waarop het aanbod gold (vrijdag en zaterdag)", rijen and all(v(f"bxDag('{r['iso']}')") in (5, 6) for r in rijen), len(rijen))
    t("per avond: 'met experience' is een deel van de eerste ronde", all(0 <= r["metExp"] <= r["vroeg"] for r in rijen))
    r0 = rijen[-1]
    eigen = v(f"""(()=>{{ const iso='{r0['iso']}'; const d=dienstOp(iso, mins('17:00')); const l=S.res.filter(r=>['bev','aanv'].includes(r.st) && r.seatId
      && resStart(r)>=d.van && resStart(r)<=d.tot); const t=new Set(); l.forEach(r=>seatsOf(r).forEach(x=>t.add(x))); return l.length/t.size; }})()""")
    t("per avond: tafelrondes = reserveringen met tafel / gebruikte tafels in die dienst (onafhankelijk nagerekend)",
      abs((r0["turns"] or 0) - eigen) < 1e-9, [r0["turns"], eigen])
    t("per avond: eerste ronde onafhankelijk nageteld",
      r0["vroeg"] == v(f"S.res.filter(r=>r.date==='{r0['iso']}' && ['bev','aanv'].includes(r.st) && r.t>='17:00' && r.t<='17:30').length"))
    kost = v("S.res.filter(r=>r.exp && r.exp.id==='bx1' && r.exp.verstrekt && periodeRes(7).includes(r)).reduce((a,r)=>a+r.exp.verstrekt.aantal*r.exp.beloning.kosten,0)")
    t("kostenraming: verstrekte stuks × kosten per stuk uit de afspraak", f"€{kost:.2f}".replace(".", ",") in v("bxRapport(7)"), kost)
    t("geen JavaScript-fouten", not fouten, fouten[:2])
    pg.close()

    print("— 11. minimale boekingstermijn, ook over de datumgrens (donderdag 17:30) —")
    pg, fouten = pagina(b, "2026-11-05T17:30:00"); v = pg.evaluate
    t("termijn 1 uur: vrijdag 17:00 en 17:30 kunnen", aanbod(v, VR, "18:00") == ["17:00", "17:30"], aanbod(v, VR, "18:00"))
    v("bxVan('bx1').termijn=1440")
    t("termijn 1 dag: vrijdag 17:00 (23,5 uur vooruit) niet, 17:30 (24 uur) wel", aanbod(v, VR, "18:00") == ["17:30"], aanbod(v, VR, "18:00"))
    t("termijn 1 dag: zaterdag ruim op tijd", aanbod(v, ZA, "18:00") == ["17:00", "17:30"])
    t("geen JavaScript-fouten", not fouten, fouten[:2])
    b.close()

print(f"t_experiences: {ok[0]}/{ok[0]+ok[1]}")
import sys; sys.exit(1 if ok[1] else 0)
