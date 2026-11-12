"""Guestit Kassa × Reserveringen (FEAT-008) — engine.

Rekent rechtstreeks op de functies in de pagina: het voordelenmodel, gebruik
precies één keer, de brug naar FEAT-007, rekeningen en btw, splitsen zonder
dubbele korting, de wachtrij zonder verbinding, idempotente verwerking,
conflictregels, gegevensminimalisatie en rechten.

Klok: zaterdag 7 november 2026, 16:50 — vlak voor de eerste ronde; de demodag
heeft dan reserveringen met een Booking Experience (welkomstdrankje per persoon).
"""
import json, random
import klok
from gpad import HTML
from playwright.sync_api import sync_playwright

ok = [0, 0]
def t(n, c, x=''):
    ok[0 if c else 1] += 1
    print(("OK  " if c else "FOUT") + " " + n + (" " + str(x) if x != '' else ""))

def pagina(b, tijd="2026-11-07T16:50:00"):
    klok.KLOK = tijd
    pg = b.new_page(); fouten = []
    pg.on("pageerror", lambda e: fouten.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded")
    pg.wait_for_function("typeof S==='object' && S.res && S.res.length>100"); pg.wait_for_timeout(300)
    return pg, fouten

def opzet(v):
    v("(()=>{ S.intg.find(i=>i.id==='i5').on = true; go('pos'); })()")

with sync_playwright() as p:
    b = p.chromium.launch()

    print("— 1. koppeling en zelfstandig gebruik —")
    pg, fouten = pagina(b); v = pg.evaluate
    t("standaard staat Guestit Kassa niet gekoppeld: geen Kassa in het menu", v("posAan()") is False and v("canNav('pos')") is False)
    t("de reserveringsdata hebben geen kassavelden tot iemand ze gebruikt", v("S.res.every(r=>!('voordelen' in r) || Array.isArray(r.voordelen))"))
    opzet(v)
    t("gekoppeld: Kassa staat in het menu (zelfde rechten als Reserveringen bekijken)", v("posAan()") is True and v("canNav('pos')") is True)
    t("de lokale kopie bevat vandaag en de komende 7 dagen", v("Object.values(S.pos.cache).every(c=>c.date>=S.today && c.date<=isoAdd(S.today,7))")
      and v("Object.values(S.pos.cache).some(c=>c.date===S.today)"))
    sleutels = set(v("Object.keys(Object.values(S.pos.cache)[0])"))
    t("gegevensminimalisatie: geen e-mail, telefoon, factuurgegevens of bijlagen in de kassa", not ({"mail", "tel", "inv", "att", "guestId", "token"} & sleutels), sorted(sleutels))

    print("— 2. het voordelenmodel —")
    rb = v("S.res.find(r=>r.name==='Bakker' && r.exp && r.date===S.today).id")
    vb = v(f"voordelenVan(S.res.find(r=>r.id==='{rb}'))[0]")
    pax = v(f"S.res.find(r=>r.id==='{rb}').pax")
    t("Booking Experience wordt een gratis product: 1 per persoon × gezelschap, groep welkomstdrankjes",
      vb["id"] == "bx" and vb["soort"] == "product" and vb["totaal"] == pax and vb["groep"] == "welkom" and vb["label"] == "gratis welkomstdrankje", vb)
    t("status: nog alles beschikbaar", v(f"vdStatus(voordelenVan(S.res.find(r=>r.id==='{rb}'))[0]).t") == f"{pax} beschikbaar")
    v(f"""(()=>{{const r=S.res.find(r=>r.id==='{rb}'); r.voordelen=[{{id:'vd_t1', soort:'korting', label:'10% korting op de rekening', korting:{{soort:'pct_rekening', waarde:10, groep:null}}, gebruik:[]}},
      {{id:'vd_t2', soort:'afspraak', label:'Eigen taart', gebruik:[]}}];}})()""")
    l = v(f"voordelenVan(S.res.find(r=>r.id==='{rb}')).map(v=>[v.id,v.soort,v.totaal,vdStatus(v).t])")
    t("handmatige korting telt één keer; een afspraak heeft niets te gebruiken", l[1] == ["vd_t1", "korting", 1, "Nog niet toegepast"] and l[2] == ["vd_t2", "afspraak", 0, "Afspraak"], l)

    print("— 3. gebruik precies één keer —")
    u1 = v(f"voordeelGebruik(S.res.find(r=>r.id==='{rb}'),'bx',2,{{id:'gb_x1', apparaat:'kassa'}})")
    u2 = v(f"voordeelGebruik(S.res.find(r=>r.id==='{rb}'),'bx',2,{{id:'gb_x1', apparaat:'kassa'}})")
    t("dezelfde sleutel twee keer: één gebruik", u1["ok"] and u2.get("al") is True and v(f"S.res.find(r=>r.id==='{rb}').exp.gebruik.length") == 1)
    u3 = v(f"voordeelGebruik(S.res.find(r=>r.id==='{rb}'),'bx',{pax},{{apparaat:'kassa'}})")
    t("meer dan er over is: geweigerd", u3["ok"] is False and u3["reden"] == "op" and u3["rest"] == pax - 2, u3)
    t("deels gebruikt: '2 van N gebruikt', nog niet 'verstrekt' (FEAT-007)",
      v(f"vdStatus(voordelenVan(S.res.find(r=>r.id==='{rb}'))[0]).t") == f"2 van {pax} gebruikt" and v(f"S.res.find(r=>r.id==='{rb}').exp.verstrekt") is None)
    v(f"bxVerstrekt('{rb}')")
    g = v(f"S.res.find(r=>r.id==='{rb}').exp.gebruik.map(g=>[g.aantal,g.apparaat])")
    t("FEAT-007 'Beloning verstrekt' registreert alleen de rest, op hetzelfde record", g == [[2, "kassa"], [pax - 2, "back-office"]] and v(f"S.res.find(r=>r.id==='{rb}').exp.verstrekt.aantal") == pax, g)
    v(f"bxVerstrektTerug('{rb}')")
    t("corrigeren in Reserveringen weigert als de kassa het al toepaste", v(f"!!S.res.find(r=>r.id==='{rb}').exp.verstrekt") and "kassa" in v("(document.getElementById('toast')||{}).textContent||''"))
    t("elk gebruik staat in de historie", v(f"S.res.find(r=>r.id==='{rb}').log.filter(l=>l.actie==='Beloning verstrekt').length") == 2)
    v(f"voordeelTerug(S.res.find(r=>r.id==='{rb}'),'bx','gb_x1','test')")
    t("terugdraaien maakt het weer beschikbaar en haalt 'verstrekt' weg", v(f"vdRest(voordelenVan(S.res.find(r=>r.id==='{rb}'))[0])") == 2
      and v(f"S.res.find(r=>r.id==='{rb}').exp.verstrekt") is None)

    print("— 4. rekening, btw en splitsen —")
    v("""(()=>{ S.pos.orders.push({id:'o_t', seatId:allTables()[0].id, resId:null, status:'open', geopend:'16:50', regels:[
        {id:'l1', pid:'p01', naam:'Cava', c:650, btw:21, g:'welkom', aantal:2, vd:{vid:'bx', gebruikId:'g', aantal:2, label:'x'}},
        {id:'l2', pid:'p18', naam:'Ramen', c:1950, btw:9, g:'hoofd', aantal:2, vd:null},
        {id:'l3', pid:'p09', naam:'Huiswijn wit', c:550, btw:21, g:'wijn', aantal:3, vd:null},
        {id:'l4', pid:'p21', naam:'Mochi', c:850, btw:9, g:'dessert', aantal:1, vd:null}], kortingen:[]}); })()""")
    bb = v("posBereken(S.pos.orders.find(o=>o.id==='o_t'))")
    t("gratis producten: bruto 13,00 gaat er helemaal af", bb["subtotaal"] == 1300 + 3900 + 1650 + 850 and bb["gratis"] == 1300 and bb["totaal"] == 3900 + 1650 + 850, bb["totaal"])
    t("btw per tarief, uit de inclusieve prijzen", bb["btw"] == {"9": round(3900*9/109) + round(850*9/109), "21": round(1650*21/121)}, bb["btw"])
    for soort, waarde, groep, verwacht in (("pct_rekening", 10, None, round(6400 * 0.10)), ("eur_rekening", 10, None, 1000), ("pct_groep", 50, "dessert", 425)):
        v(f"S.pos.orders.find(o=>o.id==='o_t').kortingen=[{{id:'k', vid:'vd', gebruikId:'gk', soort:'{soort}', waarde:{waarde}, groep:{json.dumps(groep)}, label:'x'}}]")
        bk = v("posBereken(S.pos.orders.find(o=>o.id==='o_t'))")
        t(f"korting {soort} {waarde}: {verwacht/100:.2f} van de rekening, over de juiste regels", bk["korting"] == verwacht and bk["totaal"] == 6400 - verwacht, bk["korting"])
    v("S.pos.orders.find(o=>o.id==='o_t').kortingen=[{id:'k', vid:'vd', gebruikId:'gk', soort:'pct_rekening', waarde:15, groep:null, label:'x'}]")
    ids = ["l1", "l2", "l3", "l4"]
    rnd = random.Random(7); goed = True; voorbeeld = None
    for _ in range(40):
        d2 = [i for i in ids if rnd.random() < 0.5]; d1 = [i for i in ids if i not in d2]
        r = v(f"(()=>{{const o=S.pos.orders.find(o=>o.id==='o_t'); const a=posBereken(o), x=posBereken(o,{json.dumps(d1)}), y=posBereken(o,{json.dumps(d2)});"
              f" return [a.totaal, x.totaal+y.totaal, a.korting, x.korting+y.korting, a.gratis, x.gratis+y.gratis];}})()")
        if not (r[0] == r[1] and r[2] == r[3] and r[4] == r[5]): goed = False; voorbeeld = (d1, d2, r)
    t("splitsen (40 willekeurige verdelingen): delen tellen precies op tot de rekening; korting en gratis één keer", goed, voorbeeld or "")

    print("— 5. zonder verbinding: wachtrij, lokale bescherming, verwerken —")
    pg.close(); pg, fouten = pagina(b); v = pg.evaluate; opzet(v)
    rb = v("S.res.find(r=>r.name==='Bakker' && r.exp && r.date===S.today).id")
    pax = v(f"S.res.find(r=>r.id==='{rb}').pax")
    goedT = v("posTijdenVoor(S.today, 2).slice(-1)[0]")          # online bepaald: een tijd die nu kan
    v("S.pos.net=false")
    a = v(f"posActie('aankomst','{rb}')")
    t("offline: de handeling gaat in de wachtrij, Reserveringen verandert (nog) niet",
      a.get("offline") is True and v("S.pos.outbox.length") == 1 and v(f"S.res.find(r=>r.id==='{rb}').visit") == "verwacht" and v(f"posRes('{rb}').visit") == "aangekomen")
    u = v(f"posActie('voordeel','{rb}',{{vid:'bx', aantal:{pax}, gebruikId:'gb_off1', orderId:'o1'}})")
    u2 = v(f"posActie('voordeel','{rb}',{{vid:'bx', aantal:1, gebruikId:'gb_off2', orderId:'o1'}})")
    t("offline: de lokale server laat het voordeel niet vaker gebruiken dan afgesproken", u["ok"] and u2["ok"] is False and "al gebruikt" in u2["fout"], u2)
    v(f"""(()=>{{ const cand={{date:S.today, t:'{goedT}', dur:120, pax:2, seatId:null, zoneId:null, name:'Offline Gast', src:'pos', st:'bev', tel:'', mail:'', note:'', tags:[], typeId:null, arr:'geen', visit:'verwacht', ph:null}};
      const u=posActie('nieuw', null, {{cand}}); S.pos.orders.push({{id:'o_nw', seatId:null, resId:u.id, regels:[], kortingen:[], status:'open', geopend:'16:50'}}); }})()""")
    v("""(()=>{ const cand={date:S.today, t:'21:45', dur:120, pax:2, seatId:null, zoneId:null, name:'Te Vol', src:'pos', st:'bev', tel:'', mail:'', note:'', tags:[], typeId:null, arr:'geen', visit:'verwacht', ph:null};
      posActie('nieuw', null, {cand}); })()""")
    t("offline: een nieuwe reservering staat voorlopig in de kassa, niet in Reserveringen", v("Object.values(S.pos.cache).some(c=>c.voorlopig && c.name==='Offline Gast')")
      and not v("S.res.some(r=>r.name==='Offline Gast')"))
    n0 = v("S.res.length")
    v("(()=>{ S.pos.net=true; posSynchroniseer(); })()")
    t("herstel: de wachtrij wordt op volgorde verwerkt", v("S.pos.outbox.length") == 0 and v(f"S.res.find(r=>r.id==='{rb}').visit") == "aangekomen"
      and v(f"S.res.find(r=>r.id==='{rb}').exp.gebruik.map(g=>[g.id,g.aantal,g.offline])") == [["gb_off1", pax, True]])
    nw = v("S.res.filter(r=>r.name==='Offline Gast').map(r=>[r.src, r.requestId ? true : false])")
    t("herstel: de offline reservering is één keer aangemaakt, met de kassasleutel als idempotentiesleutel", nw == [["pos", True]] and v("S.res.length") == n0 + 1, nw)
    t("herstel: de rekening wijst nu naar de echte reservering", nw and v("S.pos.orders.find(o=>o.id==='o_nw').resId") == v("(S.res.find(r=>r.name==='Offline Gast')||{}).id"))
    t("herstel: een offline reservering die niet past (aankomstcapaciteit) wordt niet stil gemaakt maar gemeld",
      not v("S.res.some(r=>r.name==='Te Vol')") and any("Te Vol" in c and "aankomstcapaciteit" in c for c in v("S.pos.conflicten.map(c=>c.tekst)")))
    v("(()=>{ S.pos.verzonden.slice(-25).forEach(e=>posVoerUit(e,true)); })()")
    t("opnieuw verzenden: niets dubbel (reserveringen en gebruik gelijk)", v("S.res.length") == n0 + 1 and v(f"S.res.find(r=>r.id==='{rb}').exp.gebruik.length") == 1)

    print("— 6. conflictregels —")
    pg.close(); pg, fouten = pagina(b); v = pg.evaluate; opzet(v)
    rk = v("S.res.find(r=>r.name==='Kok' && r.exp && r.date===S.today).id")
    rj = v("S.res.find(r=>r.name==='Jonker' && r.exp && r.date===S.today).id")
    rl = v("S.res.find(r=>r.name==='Linnenbank' && r.exp && r.date===S.today).id")
    v("S.pos.net=false")
    v(f"posActie('wijzig','{rk}',{{patch:{{pax:3}}}})")
    bo = v(f"updateReservation('{rk}',{{dur:S.res.find(r=>r.id==='{rk}').dur-15}},{{toast:false, stil:true, render:false}}).ok")
    t("intussen wijzigt Reserveringen de duur van dezelfde reservering", bo is True)
    v(f"posActie('aankomst','{rj}')"); v(f"changeBookingStatus('{rj}','gean')")
    v(f"posActie('voordeel','{rl}',{{vid:'bx', aantal:2, gebruikId:'gb_cf', orderId:'o9'}})"); v(f"bxVerstrekt('{rl}')")
    v(f"changeVisitState('{rk}','gezeten')"); v(f"posActie('aankomst','{rk}')")
    v("(()=>{ S.pos.net=true; posSynchroniseer(); })()")
    cf = v("S.pos.conflicten.map(c=>[c.e.soort, c.tekst])")
    t("reserveringsgegevens: Reserveringen wint — de offline wijziging wordt niet doorgevoerd en gemeld",
      v(f"S.res.find(r=>r.id==='{rk}').pax") != 3 and any(s == "wijzig" for s, _ in cf), cf)
    t("geannuleerd in Reserveringen maar binnen in de kassa: gemeld, niets stil hersteld",
      v(f"S.res.find(r=>r.id==='{rj}').st") == "gean" and any(s == "aankomst" and "geannuleerd" in x for s, x in cf))
    gl = v(f"S.res.find(r=>r.id==='{rl}').exp.gebruik.map(g=>[g.apparaat,g.status])")
    t("voordeel intussen in Reserveringen verstrekt: het offline gebruik wordt bewaard als conflict, niet weggegooid",
      ["kassa", "conflict"] in gl and any(s == "voordeel" for s, _ in cf), gl)
    t("bezoekstatus gaat alleen vooruit: een late aankomstmelding zet een gast die zit niet terug", v(f"S.res.find(r=>r.id==='{rk}').visit") == "gezeten")
    t("het rapport telt de conflicten", v("S.pos.rapport.conflicten") == 3, v("S.pos.rapport"))

    print("— 7. dezelfde engine en dezelfde rechten —")
    pg.close(); pg, fouten = pagina(b); v = pg.evaluate; opzet(v)
    u = v("""posActie('nieuw', null, {cand:{date:S.today, t:'03:00', dur:120, pax:2, seatId:null, zoneId:null, name:'Nacht', src:'pos', st:'bev', tel:'', mail:'', note:'', tags:[], typeId:null, arr:'geen', visit:'verwacht', ph:null}})""")
    t("een kassareservering buiten de diensten wordt door dezelfde validatie geweigerd", u["ok"] is False and "dienst" in (u.get("fout") or ""), u.get("fout"))
    tijd = v("posTijdenVoor(isoAdd(S.today,1), 2)[0]")
    u = v(f"""posActie('nieuw', null, {{cand:{{date:isoAdd(S.today,1), t:'{tijd}', dur:stayFor(2,isoAdd(S.today,1),mins('{tijd}')), pax:2,
      seatId:(suggestSeats(isoAdd(S.today,1), mins('{tijd}'), stayFor(2,isoAdd(S.today,1),mins('{tijd}')), 2, null)[0]||{{}}).id||null, zoneId:null, name:'Morgen Kassa', src:'pos', st:'bev', tel:'', mail:'', note:'', tags:[], typeId:null, arr:'geen', visit:'verwacht', ph:null}}}})""")
    r = v("S.res.find(r=>r.name==='Morgen Kassa')")
    t("een geldige kassareservering staat in Reserveringen met bron 'Kassa' en een auditregel", u["ok"] and r and r["src"] == "pos" and any(l["actie"] == "Aangemaakt in de kassa" for l in r["log"]))
    v("switchUser('e4')")
    rid = v("S.res.find(r=>r.date===S.today && isLive(r) && r.visit==='verwacht').id")
    u = v(f"posActie('annuleer','{rid}')")
    t("bediening kan in de kassa niet annuleren (res.cancel)", u["ok"] is False and v(f"S.res.find(r=>r.id==='{rid}').st") != "gean")
    u = v(f"posActie('aankomst','{rid}')")
    t("bediening kan wel inchecken (res.phase)", u["ok"] and v(f"S.res.find(r=>r.id==='{rid}').visit") == "aangekomen")
    t("geen JavaScript-fouten", not fouten, fouten[:2])
    pg.close()

    print("— 8. korting als Booking Experience-beloning (volgende vrijdag) —")
    pg, fouten = pagina(b); v = pg.evaluate; opzet(v)
    v("(()=>{ const x=bxVan('bx1'); x.beloning.soort='korting'; x.beloning.korting={soort:'pct_rekening', waarde:15, groep:null}; x.beloning.label=kortingLabel(x.beloning.korting); x.beloning.per='reservering'; x.beloning.aantal=1; })()")
    a = v("""(()=>{ const dag=isoAdd(S.today,6); const basis=['18:00','18:30','19:00','19:30','20:00'].find(t=>bxAanbod(dag,t,2).length); if(!basis) return {done:false, fout:'geen aanbod'};
      const alt=bxAanbod(dag,basis,2)[0].t;
      const g={step:2, date:dag, time:alt, pax:2, done:false, naam:'Korting', mail:'korting@voorbeeld.nl', tel:'0611110030', beheer:null, gelegenheid:'', notitie:'', extra:'', marketing:false,
      aanbod:null, type:null, bx:'bx1', bxVan:basis, betaalKeus:'ok', aanvraag:false, fout:null, bezig:false, resId:null, betaling:null, dur:null, depRedenen:null}; S.guest=g; gBevestig(); return {done:g.done, resId:g.resId, fout:g.fout}; })()""")
    t("widgetboeking met een kortingsbeloning", a["done"], a)
    e = v(f"S.res.find(r=>r.id==='{a['resId']}').exp.beloning")
    t("de bevroren afspraak bevat de korting zelf", e["soort"] == "korting" and e["korting"] == {"soort": "pct_rekening", "waarde": 15, "groep": None} and e["label"] == "15% korting op de rekening", e)
    vk = v(f"voordelenVan(S.res.find(r=>r.id==='{a['resId']}'))[0]")
    t("in de kassa wordt het een korting van 15% die één keer kan", vk["soort"] == "korting" and vk["totaal"] == 1 and vk["korting"]["waarde"] == 15)
    t("de widgettekst noemt de korting zonder aantal", v("bxAantalLbl(bxVan('bx1').beloning, 2)") == "15% korting op de rekening")
    t("geen JavaScript-fouten", not fouten, fouten[:2])
    b.close()

print(f"t_pos: {ok[0]}/{ok[0]+ok[1]}")
import sys; sys.exit(1 if ok[1] else 0)
