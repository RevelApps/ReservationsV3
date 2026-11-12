from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+str(x) if x!='' else ""))
VR, ZA = "2026-09-25", "2026-09-26"      # vrijdag, zaterdag
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(); errs=[]
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(2000)
    v=pg.evaluate
    def sluit(dag, online, offline, kind='close', shifts=None):
        v(f"""(()=>{{S.avail.exceptions=S.avail.exceptions.filter(e=>!String(e.id).startsWith('tst'));
          S.avail.exceptions.push({{id:'tst'+Date.now(),kind:'{kind}',online:{str(online).lower()},offline:{str(offline).lower()},
            from:'{dag}',to:'{dag}',reason:'test',shifts:{shifts or '{}'} }}); touchRes();}})()""")
    def wis(): v("S.avail.exceptions=S.avail.exceptions.filter(e=>!String(e.id).startsWith('tst')); touchRes();")

    print("— 1. online sluiting mag de baliedienst niet verbergen —")
    # verwachting uit expliciete testgegevens: vrijdag heeft in de seed één dienst
    seed_vr = v("JSON.parse(JSON.stringify(S.week.Vrijdag.svc))")
    t("testgegevens: vrijdag heeft diensten in de weekinstelling", len(seed_vr) >= 1, seed_vr)
    sluit(VR, online=True, offline=False)
    t("online is vrijdag gesloten", v(f"servicesFor('{VR}','online').length") == 0)
    t("de balie is vrijdag gewoon open", v(f"servicesFor('{VR}','offline').length") == len(seed_vr))
    t("operationeel overzicht toont de baliedienst", v(f"dienstenVanDag('{VR}').length") == len(seed_vr), v(f"dienstenVanDag('{VR}').map(x=>x.naam)"))
    t("dagweergave blijft open voor de balie", v(f"isOpenOn('{VR}')") is True)
    rid = v(f"""(()=>{{const t=S.zones[0].tables.find(t=>seatFree('{VR}',mins('19:00'),105,t.id,null));
      const x=createReservation({{date:'{VR}',t:'19:00',dur:105,pax:2,seatId:t.id,name:'Balie Vrijdag',src:'telefoon'}},
        {{system:true,stil:true,skip:['arrival-cap','service-cap']}}); return x.ok?x.res.id:'X:'+(x.errors||[]).map(e=>e.code).join()}})()""")
    t("baliereservering aanmaken lukt ondanks online sluiting", str(rid).startswith('r'), rid)
    t("reservering hoort bij een dienst in het operationele overzicht",
      v(f"(()=>{{const d=dienstOp('{VR}',mins('19:00'));return d?d.naam:null}})()") is not None)

    print("— 2. omgekeerd: balie gesloten, online open —")
    sluit(VR, online=False, offline=True)
    t("balie gesloten, online open", v(f"servicesFor('{VR}','offline').length") == 0 and v(f"servicesFor('{VR}','online').length") == len(seed_vr))
    t("operationeel overzicht toont de onlinedienst", v(f"dienstenVanDag('{VR}').length") == len(seed_vr))
    t("bestaande reservering blijft bereikbaar in de dagweergave", rid in v(f"resOn('{VR}').map(r=>r.id)"))

    print("— 3. beide kanalen gesloten —")
    sluit(VR, online=True, offline=True)
    # PRODUCTREGEL GEWIJZIGD IN RONDE 12: bij twee gesloten kanalen verdwijnt de
    # dienst niet meer uit het operationele overzicht. Hij blijft staan (gemarkeerd
    # als dicht), zodat bestaande reserveringen hun dienst en hun plaats in de
    # gedeelde telling houden. Nieuwe boekingen blijven geblokkeerd; isOpenOn
    # blijft dus false. Zie DECISIONS.md en CHANGELOG.md, ronde 12.
    t("beide dicht: de dienst blijft zichtbaar maar is gesloten",
      v(f"dienstenVanDag('{VR}').length") == len(seed_vr) and v(f"dienstenVanDag('{VR}').every(x=>x.dicht)") is True)
    t("beide dicht: er kan niet geboekt worden", v(f"isOpenOn('{VR}')") is False)
    t("de reservering blijft bestaan en opvraagbaar", rid in v(f"resOn('{VR}').map(r=>r.id)"))
    t("het conflict is zichtbaar in de validatie",
      v(f"(()=>{{const r=S.res.find(x=>x.id==='{rid}');const w=validateReservation(Object.assign({{}},r),{{ignoreId:r.id}});return w.errors.map(e=>e.code)}})()") != [])
    t("er is niets stilzwijgend verplaatst of geannuleerd",
      v(f"(()=>{{const r=S.res.find(x=>x.id==='{rid}');return [r.st,r.t,r.date,!!r.seatId]}})()") == ['bev', '19:00', VR, True])

    print("— 4. afwijkende openingstijden per kanaal —")
    sluit(VR, online=True, offline=False, kind='amend', shifts="{Diner:{on:true,from:'20:00',to:'21:00'}}")
    t("online afwijkend venster", v(f"JSON.stringify(servicesFor('{VR}','online'))") == '[["Diner","20:00","21:00"]]')
    # PRODUCTREGEL GEWIJZIGD IN RONDE 12: één operationele dienst met kanaalvensters,
    # dus één regel met de envelop van beide kanalen, en het kanaalverschil in de
    # toelichting — geen twee losse diensten meer (die vielen uiteen in twee
    # capaciteitspools). Zie DECISIONS.md en CHANGELOG.md, ronde 12.
    namen = v(f"dienstenVanDag('{VR}').map(x=>x.naam+' '+x.f+'-'+x.t)")
    t("operationeel overzicht toont één dienst met de envelop van beide kanalen",
      namen == [f"{seed_vr[0]['naam']} {seed_vr[0]['f']}-{seed_vr[0]['t']}"], namen)
    t("het kanaalverschil is zichtbaar in de dienstbalk",
      v(f"kanaalUitleg(dienstenVanDag('{VR}')[0])") == f"balie {seed_vr[0]['f']}–{seed_vr[0]['t']} · online 20:00–21:00")
    t("dienstOp balie 19:00 blijft de gewone dienst", v(f"(()=>{{const d=dienstOp('{VR}',mins('19:00'),'offline');return d?d.f+'-'+d.t:null}})()") == f"{seed_vr[0]['f']}-{seed_vr[0]['t']}")
    t("dienstOp online 19:00 bestaat niet", v(f"dienstOp('{VR}',mins('19:00'),'online')") is None)
    wis()

    print("— 5. capaciteit bij overlappende diensten —")
    v(f"""(()=>{{S.week.Vrijdag.svc=[['Nacht','18:00','01:00']]; S.week.Zaterdag.svc=[['Vroeg','00:00','02:00']];
      S.arrival.capOn=true; S.arrival.cap=20; touchRes();}})()""")
    nacht = v(f"(()=>{{const d=dienstOp('{ZA}',mins('00:30'));return d?[d.naam,d.dag]:null}})()")
    t("00:30 hoort bij de vrijdagdienst Nacht", nacht == ['Nacht', VR], nacht)
    tien = v(f"""(()=>{{const t=S.zones[0].tables.find(t=>t.s>=10&&seatFree('{ZA}',mins('00:30'),105,t.id,null))||S.combos.find(c=>c.s>=10);
      const x=createReservation({{date:'{ZA}',t:'00:30',dur:105,pax:10,seatId:t.id,name:'Tien Gasten',src:'telefoon'}},
        {{system:true,stil:true,skip:['arrival-cap','service-cap','zone-cap']}}); return x.ok?x.res.id:'X:'+(x.errors||[]).map(e=>e.code).join()}})()""")
    t("reservering van tien gasten om 00:30 aangemaakt", str(tien).startswith('r'), tien)
    sc = v(f"(()=>{{const s=serviceCap('{ZA}',mins('01:30'),null);return s?[s.naam,s.nu]:null}})()")
    t("serviceCap om 01:30 kijkt naar de dienst Vroeg", sc and sc[0] == 'Vroeg', sc)
    t("de tien gasten van 00:30 tellen NIET mee in Vroeg", sc and sc[1] == 0, sc)
    scn = v(f"(()=>{{const s=serviceCap('{ZA}',mins('00:30'),null);return s?[s.naam,s.nu]:null}})()")
    # expliciete testgegevens: in Nacht (vr 18:00–za 01:00) staan onze twee eigen
    # boekingen: vr 19:00 met 2 gasten en za 00:30 met 10 gasten
    eigen = v(f"[...resOn('{VR}'),...resOn('{ZA}')].filter(r=>isLive(r)).map(r=>r.name+':'+r.pax+'@'+r.t)")
    t("testgegevens: alleen onze twee boekingen liggen in deze dienstdagen", sorted(eigen) == ["Balie Vrijdag:2@19:00", "Tien Gasten:10@00:30"], eigen)
    t("ze tellen wél mee in hun eigen dienst Nacht", scn == ['Nacht', 12], scn)
    t("tafel blijft bezet: nieuwe boeking om 01:30 op dezelfde tafel botst",
      v(f"""(()=>{{const r=S.res.find(x=>x.id==='{tien}');
        return validateReservation({{date:'{ZA}',t:'01:30',dur:60,pax:2,seatId:r.seatId}},{{skip:['arrival-cap','service-cap']}}).errors.some(e=>e.code==='overlap')}})()"""))
    t("zonebezetting van 00:30 telt door na 01:30",
      v(f"zoneBelasting('{ZA}',mins('01:30'),resZoneId(S.res.find(x=>x.id==='{tien}')),null,60)") >= 10)

    print("— 6. gedeelde grensminuut en prioriteit —")
    grens = v(f"(()=>{{const d=dienstOp('{ZA}',mins('01:00'));return d?[d.naam,d.dag]:null}})()")
    t("01:00 zit in beide diensten; toewijzing is de vroegst begonnen dienst (Nacht)", grens == ['Nacht', VR], grens)
    # PRODUCTREGEL VERSCHERPT IN RONDE 12: bij exact gelijke tijden beslist de
    # stabiele dienst-id. De oude test maakte bij elke poging nieuwe diensten aan
    # (dus nieuwe ids) en toetste daarmee alleen de naamvolgorde. Nu worden
    # dezelfde twee diensten herschikt: de winnaar mag dan niet wijzigen.
    omgekeerd = v(f"""(()=>{{
      S.week.Zaterdag.svc=[{{id:'sv_alfa',naam:'Alfa',f:'00:00',t:'02:00'}},{{id:'sv_vroeg',naam:'Vroeg',f:'00:00',t:'02:00'}}]; touchRes();
      const a=dienstOp('{ZA}',mins('01:30'));
      S.week.Zaterdag.svc=[S.week.Zaterdag.svc[1], S.week.Zaterdag.svc[0]]; touchRes();
      const b=dienstOp('{ZA}',mins('01:30'));
      S.week.Zaterdag.svc[0].naam='Anders'; touchRes();
      const c=dienstOp('{ZA}',mins('01:30'));
      S.week.Zaterdag.svc=[{{id:'sv_vroeg',naam:'Vroeg',f:'00:00',t:'02:00'}}]; touchRes();
      return [a?a.id:null, b?b.id:null, c?c.id:null]}})()""")
    t("herschikken en hernoemen verplaatsen de reservering niet naar een andere dienst",
      omgekeerd[0] == omgekeerd[1] == omgekeerd[2] and omgekeerd[0] is not None, omgekeerd)
    t("geen JavaScript-fouten", not errs, errs[:2])
    b.close()
print(f"diensten: {ok[0]}/{ok[0]+ok[1]}")
import sys; sys.exit(1 if ok[1] else 0)
