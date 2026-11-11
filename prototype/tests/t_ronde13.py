from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+str(x) if x!='' else ""))
DI, VR, ZA, ZO = "2026-09-22", "2026-09-25", "2026-09-26", "2026-09-27"
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(); errs=[]
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(2000)
    v=pg.evaluate
    def zetDienst(dag, f, tt, online=None, offline=None, cap=None):
        js = {"id":"sv_test","naam":"Diner","f":f,"t":tt}
        if online: js["kanalen"] = {"online":online}
        if offline: js.setdefault("kanalen",{})["offline"] = offline
        if cap: js["cap"] = cap
        import json
        v(f"(()=>{{S.week.{dag}.open=true; S.week.{dag}.svc=[{json.dumps(js)}]; touchRes();}})()")
    def wisExc(): v("S.avail.exceptions=S.avail.exceptions.filter(e=>!String(e.id).startsWith('t13')); touchRes();")
    def boek(datum, tijd, pax, kanaal='offline', skip="['arrival-cap','service-cap','zone-cap','outside-service']", ctx=""):
        return v(f"""(()=>{{const t=allTables().find(t=>t.s>={pax}&&seatFree('{datum}',mins('{tijd}'),105,t.id,null))||S.combos.find(c=>(c.s||0)>={pax});
          const x=createReservation({{date:'{datum}',t:'{tijd}',dur:105,pax:{pax},seatId:t.id,name:'T{tijd}',src:'{'widget' if kanaal=='online' else 'telefoon'}'}},
            {{system:true,stil:true,skip:{skip}{ctx}}}); return x.ok?x.res.id:'X:'+(x.errors||[]).map(e=>e.code).join()}})()""")

    print("— 1. standaard kanaalvenster op de weekdienst —")
    zetDienst("Dinsdag", "17:00", "00:00", online={"modus":"eigen","van":"17:00","tot":"21:30"},
              offline={"modus":"eigen","van":"17:00","tot":"23:30"})
    t("operationele dienst 17:00–00:00, één dienst", v(f"dienstenVanDag('{DI}').map(x=>x.naam+' '+x.f+'-'+x.t)") == ["Diner 17:00-00:00"],
      v(f"dienstenVanDag('{DI}').map(x=>x.naam+' '+x.f+'-'+x.t)"))
    t("online venster 17:00–21:30", v(f"servicesFor('{DI}','online').map(x=>x.f+'-'+x.t)") == ["17:00-21:30"])
    t("balievenster 17:00–23:30", v(f"servicesFor('{DI}','offline').map(x=>x.f+'-'+x.t)") == ["17:00-23:30"])
    t("kanaalvensters maken geen tweede dienst", v(f"new Set(dienstenVanDag('{DI}').map(x=>x.id)).size") == 1)
    t("22:00 mag aan de balie, niet online",
      v(f"!!dienstOp('{DI}',mins('22:00'),'offline')") and v(f"dienstOp('{DI}',mins('22:00'),'online')") is None)
    t("23:45 mag op geen van beide kanalen, maar valt wel in de dienst",
      v(f"dienstOp('{DI}',mins('23:45'),'offline')") is None and v(f"!!dienstOp('{DI}',mins('23:45'))"))
    t("een kanaalvenster kan de dienst niet oprekken",
      v(f"""(()=>{{S.week.Dinsdag.svc[0].kanalen.offline={{modus:'eigen',van:'12:00',tot:'23:30'}}; touchRes();
        const r=servicesFor('{DI}','offline').map(x=>x.f+'-'+x.t);
        S.week.Dinsdag.svc[0].kanalen.offline={{modus:'eigen',van:'17:00',tot:'23:30'}}; touchRes(); return r}})()""") == ["17:00-23:30"])

    print("— 2. precedence: uitzondering boven weekbeleid boven dienst —")
    v(f"""(()=>{{S.avail.exceptions.push({{id:'t13a',kind:'amend',online:true,offline:false,from:'{DI}',to:'{DI}',reason:'',
      shifts:{{sv_test:{{modus:'overschrijven',from:'18:00',to:'19:00'}}}} }}); touchRes();}})()""")
    t("1. datumuitzondering wint van het weekbeleid", v(f"servicesFor('{DI}','online').map(x=>x.f+'-'+x.t)") == ["18:00-19:00"])
    t("het andere kanaal houdt zijn weekbeleid", v(f"servicesFor('{DI}','offline').map(x=>x.f+'-'+x.t)") == ["17:00-23:30"])
    v("(()=>{S.avail.exceptions.find(e=>e.id==='t13a').shifts.sv_test={modus:'overnemen'}; touchRes();})()")
    t("'overnemen' valt terug op het weekbeleid (2)", v(f"servicesFor('{DI}','online').map(x=>x.f+'-'+x.t)") == ["17:00-21:30"])
    v("(()=>{S.avail.exceptions.find(e=>e.id==='t13a').shifts.sv_test={modus:'dicht'}; touchRes();})()")
    t("'dicht' sluit alleen dat kanaal", v(f"servicesFor('{DI}','online').length") == 0 and v(f"servicesFor('{DI}','offline').length") == 1)
    wisExc()
    v("(()=>{S.week.Dinsdag.svc[0].kanalen={online:{modus:'erf',van:'',tot:''},offline:{modus:'erf',van:'',tot:''}}; touchRes();})()")
    t("3. zonder beleid en zonder uitzondering gelden de diensttijden",
      v(f"[servicesFor('{DI}','online').map(x=>x.f+'-'+x.t), servicesFor('{DI}','offline').map(x=>x.f+'-'+x.t)]") == [["17:00-00:00"], ["17:00-00:00"]])

    print("— 3. dienst over middernacht en businessDate —")
    zetDienst("Zaterdag", "17:00", "01:00", online={"modus":"eigen","van":"17:00","tot":"21:30"},
              offline={"modus":"eigen","van":"17:00","tot":"00:30"})
    voor = boek(ZA, "23:30", 2)
    na = boek(ZO, "00:15", 2)
    t("reservering vóór middernacht aangemaakt", str(voor).startswith('r'), voor)
    t("reservering ná middernacht aangemaakt", str(na).startswith('r'), na)
    t("businessDate van 23:30 is zaterdag", v(f"businessDate(S.res.find(r=>r.id==='{voor}'))") == ZA)
    t("businessDate van zondag 00:15 is óók zaterdag", v(f"businessDate(S.res.find(r=>r.id==='{na}'))") == ZA)
    t("de kalenderdatum blijft onveranderd zondag", v(f"S.res.find(r=>r.id==='{na}').date") == ZO)
    t("beide horen bij dezelfde operationele dienst",
      v(f"dienstSleutel(dienstVan(S.res.find(r=>r.id==='{voor}')))") == v(f"dienstSleutel(dienstVan(S.res.find(r=>r.id==='{na}')))"))
    t("online mag om 23:30 niet, de balie wel",
      v(f"dienstOp('{ZA}',mins('23:30'),'online')") is None and v(f"!!dienstOp('{ZA}',mins('23:30'),'offline')"))
    t("na 00:30 mag ook de balie niet meer boeken, de dienst loopt wel door",
      v(f"dienstOp('{ZO}',mins('00:45'),'offline')") is None and v(f"!!dienstOp('{ZO}',mins('00:45'))"))
    t("de locatie heeft een expliciete tijdzone, niet de browser", v("locatieTz()") == "Europe/Amsterdam")

    print("— 4. dienstcapaciteit per dienst —")
    v(f"""(()=>{{S.res=S.res.filter(r=>r.date!=='{DI}'); S.arrival.capOn=true; S.arrival.cap=100;
      S.week.Dinsdag.svc[0].cap={{modus:'eigen',waarde:12}}; touchRes();}})()""")
    a1 = boek(DI, "19:00", 10)
    sc = v(f"(()=>{{const c=serviceCap('{DI}',mins('19:00'),null);return c?[c.max,c.nu]:null}})()")
    t("eigen bovengrens van de dienst telt, niet de algemene", sc == [12, 10], sc)
    t("een boeking die erboven komt wordt geweigerd",
      v(f"validateReservation({{date:'{DI}',t:'20:00',dur:60,pax:4,seatId:null,zoneId:S.zones[0].id}},{{channel:'offline'}}).errors.some(e=>e.code==='service-cap')"))
    v("(()=>{S.week.Dinsdag.svc[0].cap={modus:'onbeperkt',waarde:0}; touchRes();})()")
    t("'onbeperkt' zet de dienstlimiet uit", v(f"serviceCap('{DI}',mins('19:00'),null)") is None)
    v("(()=>{S.week.Dinsdag.svc[0].cap={modus:'erf',waarde:0}; S.arrival.cap=20; touchRes();})()")
    t("'erf' volgt de algemene bovengrens", v(f"serviceCap('{DI}',mins('19:00'),null).max") == 20)
    t("capaciteit verlagen onder het bestaande aantal wijzigt geen reservering",
      v(f"""(()=>{{S.arrival.cap=4; touchRes(); const r=S.res.find(x=>x.id==='{a1}');
        return [r.pax, r.st, r.seatId!==null]}})()""") == [10, 'bev', True])
    t("maar geeft wel een zichtbaar CAPACITY_CONFLICT",
      "CAPACITY_CONFLICT" in v(f"conflictenVoor(S.res.find(r=>r.id==='{a1}'))"), v(f"conflictenVoor(S.res.find(r=>r.id==='{a1}'))"))
    v("(()=>{S.arrival.cap=100; touchRes();})()")

    print("— 5. configuratiewijzigingen raken bestaande reserveringen niet stil —")
    voorState = v(f"JSON.stringify(S.res.find(r=>r.id==='{a1}'))")
    v("(()=>{S.week.Dinsdag.svc[0].f='21:00'; touchRes();})()")
    t("diensttijd wijzigen laat de reservering ongemoeid", v(f"JSON.stringify(S.res.find(r=>r.id==='{a1}'))") == voorState)
    t("het conflict heet SERVICE_TIME_CONFLICT", "SERVICE_TIME_CONFLICT" in v(f"conflictenVoor(S.res.find(r=>r.id==='{a1}'))"))
    v("(()=>{S.week.Dinsdag.svc[0].f='17:00'; touchRes();})()")
    t("na herstel van de tijden is het conflict weg", v(f"conflictenVoor(S.res.find(r=>r.id==='{a1}'))") == [])

    print("— 6. tafel deactiveren en verwijderen —")
    tid = v(f"S.res.find(r=>r.id==='{a1}').seatId")
    t("tafel archiveren laat de reservering staan",
      v(f"""(()=>{{const t=tableById('{tid}'); t.gearchiveerd=true; touchRes();
        const r=S.res.find(x=>x.id==='{a1}'); return [r.seatId==='{tid}', resTafel(r)!=='' ]}})()""") == [True, True])
    t("de tafel is niet meer boekbaar voor nieuwe gasten",
      not v(f"suggestSeats('{DI}',mins('19:00'),105,2,null).some(o=>o.id==='{tid}')"))
    v(f"(()=>{{tableById('{tid}').gearchiveerd=false; touchRes();}})()")

    print("— 7. dienst archiveren in plaats van verwijderen —")
    t("een dienst met reserveringen wordt niet verwijderd",
      v(f"""(()=>{{const n=S.week.Dinsdag.svc.length; dropSvc('Dinsdag',0); return S.week.Dinsdag.svc.length===n}})()"""))
    v("archiveerSvc('Dinsdag',0)")
    t("gearchiveerde dienst is niet meer boekbaar", v(f"servicesFor('{DI}','offline').length") == 0)
    t("bestaande reserveringen houden hun dienst en tellen mee",
      v(f"!!dienstVan(S.res.find(r=>r.id==='{a1}'))") and v(f"(()=>{{const c=serviceCap('{DI}',mins('19:00'),null);return c?c.nu:null}})()") == 10)
    v("archiveerSvc('Dinsdag',0)")

    print("— 8. idempotency —")
    n0 = v("S.res.length")
    eerste = v(f"""(()=>{{const t=allTables().find(t=>seatFree('{DI}',mins('18:00'),105,t.id,null));
      const x=createReservation({{date:'{DI}',t:'18:00',dur:105,pax:2,seatId:t.id,name:'Idem',src:'widget'}},
        {{system:true,stil:true,requestId:'req-123',skip:['arrival-cap','service-cap']}}); return x.ok?x.res.id:null}})()""")
    tweede = v(f"""(()=>{{const x=createReservation({{date:'{DI}',t:'18:00',dur:105,pax:2,seatId:null,zoneId:S.zones[0].id,name:'Idem',src:'widget'}},
      {{system:true,stil:true,requestId:'req-123',skip:['arrival-cap','service-cap']}}); return [x.ok, x.res?x.res.id:null, !!x.idempotent]}})()""")
    t("dezelfde requestId geeft dezelfde reservering terug", tweede == [True, eerste, True], tweede)
    t("en maakt geen tweede reservering", v("S.res.length") == n0 + 1, [n0, v("S.res.length")])
    t("de reservering draagt de requestId", v(f"S.res.find(r=>r.id==='{eerste}').requestId") == "req-123")

    print("— 9. gesimuleerd concurrency-conflict —")
    v(f"""(()=>{{S.res=S.res.filter(r=>r.date!=='{DI}'); S.zones.forEach(z=>z.gearchiveerd=z.id!=='zconc');
      S.zones.push({{id:'zconc',name:'Concurrency',online:true,prio:1,w:100,l:100,overbookPct:0,gearchiveerd:false,
        tables:[{{id:'tconc',zoneId:'zconc',n:'C1',type:'recht',min:1,s:4,prio:5,online:true,excl:false}}]}}); touchRes();}})()""")
    kand = "{date:'"+DI+"',t:'19:00',dur:105,pax:4,seatId:'tconc',st:'bev',src:'widget'}"
    beide = v(f"[validateReservation({kand},{{channel:'online',skip:['arrival-cap','service-cap']}}).ok, validateReservation({kand},{{channel:'online',skip:['arrival-cap','service-cap']}}).ok]")
    t("twee clients zien allebei beschikbaarheid (indicatief)", beide == [True, True], beide)
    A = v(f"(()=>{{const x=createReservation({kand},{{system:true,stil:true,skip:['arrival-cap','service-cap']}});return x.ok?x.res.id:null}})()")
    B = v(f"""(()=>{{const x=createReservation({kand},{{system:true,stil:true,skip:['arrival-cap','service-cap']}});
      return x.ok?'OK':{{codes:(x.errors||[]).map(e=>e.code), conflict:(x.errors||[]).map(e=>FOUT_NAAR_CONFLICT[e.code]).filter(Boolean)}} }})()""")
    t("de eerste schrijver wint", str(A).startswith('r'), A)
    t("de tweede wordt geweigerd bij het schrijven, niet bij het kijken", isinstance(B, dict), B)
    t("de weigering vertaalt naar een stabiele conflictcode", isinstance(B, dict) and "TABLE_CONFLICT" in B["conflict"], B)
    v("(()=>{S.zones=S.zones.filter(z=>z.id!=='zconc'); S.zones.forEach(z=>z.gearchiveerd=false); touchRes();})()")

    print("— 10. locatiecontext —")
    t("elke levende reservering hoort bij de huidige locatie", v("S.res.filter(isLive).every(r=>r.locationId===locatieId())"))
    t("zones en weekdiensten dragen de locatie", v("S.zones.every(z=>z.locationId===locatieId())") and v("Object.values(S.week).every(w=>(w.svc||[]).every(s=>!s.locationId||s.locationId===locatieId()))"))
    t("een reservering van een andere locatie geeft CONFIGURATION_CONFLICT",
      v(f"""(()=>{{const r=S.res.find(x=>isLive(x)); const oud=r.locationId; r.locationId='loc_andere';
        const c=conflictenVoor(r); r.locationId=oud; return c.includes('CONFIGURATION_CONFLICT')}})()"""))
    t("geen JavaScript-fouten", not errs, errs[:2])
    b.close()
print(f"ronde13: {ok[0]}/{ok[0]+ok[1]}")
import sys; sys.exit(1 if ok[1] else 0)
