from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+str(x) if x!='' else ""))
D = "2026-09-22"          # dinsdag
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(); errs=[]
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(2000)
    v=pg.evaluate
    def opzet(online_van='17:00', online_tot='21:00', balie_van='17:00', balie_tot='23:00', limiet=20):
        """één dienst Diner; online een korter venster dan de balie, via een online uitzondering"""
        v(f"""(()=>{{S.week.Dinsdag.open=true; S.week.Dinsdag.svc=[['Diner','{balie_van}','{balie_tot}']];
          S.avail.exceptions=S.avail.exceptions.filter(e=>!String(e.id).startsWith('tst'));
          S.avail.exceptions.push({{id:'tst1',kind:'amend',online:true,offline:false,from:'{D}',to:'{D}',reason:'',
            shifts:{{Diner:{{on:true,from:'{online_van}',to:'{online_tot}'}}}} }});
          S.arrival.capOn=true; S.arrival.cap={limiet}; S.res=S.res.filter(r=>r.date!=='{D}'); touchRes();}})()""")
    def boek(tijd, pax, kanaal='offline'):
        return v(f"""(()=>{{const t=S.zones[0].tables.concat(S.zones[1]?S.zones[1].tables:[]).find(t=>t.s>={pax}&&seatFree('{D}',mins('{tijd}'),105,t.id,null))
            ||S.combos.find(c=>(c.s||0)>={pax});
          const x=createReservation({{date:'{D}',t:'{tijd}',dur:105,pax:{pax},seatId:t.id,name:'G{tijd}',src:'{'widget' if kanaal=='online' else 'telefoon'}'}},
            {{system:true,stil:true,skip:['arrival-cap','service-cap','zone-cap','outside-service']}});
          return x.ok?x.res.id:'X:'+(x.errors||[]).map(e=>e.code).join()}})()""")

    print("— A. één dienst, twee kanaalvensters —")
    opzet()
    t("testgegevens: balie 17:00–23:00, online 17:00–21:00",
      v(f"JSON.stringify([servicesFor('{D}','offline'),servicesFor('{D}','online')].map(l=>l.map(s=>[s[0]||s.naam,s[1]||s.f,s[2]||s.t])))")
      == '[[["Diner","17:00","23:00"]],[["Diner","17:00","21:00"]]]')
    r19, r22 = boek('19:00', 10), boek('22:00', 10)
    t("twee boekingen aangemaakt (19:00 en 22:00, elk 10 gasten)", r19.startswith('r') and r22.startswith('r'), [r19, r22])
    L = v(f"dienstenVanDag('{D}')")
    t("het operationele overzicht toont de dienst één keer", len(L) == 1, [ (x.get('naam'), x.get('f'), x.get('t')) for x in L])
    t("de getoonde tijden omvatten beide kanalen (tot 23:00)", len(L) == 1 and L[0].get('t') == '23:00', L[0].get('t') if L else None)
    ids = v(f"""(()=>{{const a=dienstOp('{D}',mins('19:00')), b=dienstOp('{D}',mins('22:00'));
      return [a?dienstSleutel(a):null, b?dienstSleutel(b):null]}})()""")
    t("19:00 en 22:00 horen bij dezelfde operationele dienst", ids[0] is not None and ids[0] == ids[1], ids)
    caps = v(f"""(()=>{{const a=serviceCap('{D}',mins('20:00'),null,'online'), b=serviceCap('{D}',mins('20:00'),null,'offline');
      return [a?a.nu:null, b?b.nu:null]}})()""")
    t("beide kanalen zien dezelfde gebruikte dienstcapaciteit: 20", caps == [20, 20], caps)

    print("— B. gedeelde dienstlimiet weigert een extra boeking —")
    extra = v(f"""(()=>{{const x=validateReservation({{date:'{D}',t:'20:00',dur:105,pax:4,seatId:null,zoneId:S.zones[0].id,st:'bev',src:'widget'}},{{channel:'online'}});
      return x.errors.map(e=>e.code)}})()""")
    t("online boeking binnen het online venster geweigerd op de dienstlimiet", 'service-cap' in extra, extra)
    balie = v(f"""(()=>{{const x=validateReservation({{date:'{D}',t:'22:30',dur:60,pax:4,seatId:null,zoneId:S.zones[0].id,st:'bev',src:'telefoon'}},{{channel:'offline'}});
      return x.errors.map(e=>e.code)}})()""")
    t("balieboeking in het eigen venster ook geweigerd op de dienstlimiet", 'service-cap' in balie, balie)
    t("online boeking om 22:00 valt buiten het online venster",
      v(f"validateReservation({{date:'{D}',t:'22:00',dur:60,pax:2,seatId:null,zoneId:S.zones[0].id,st:'bev',src:'widget'}},{{channel:'online'}}).errors.some(e=>e.code==='outside-service')"))
    t("balieboeking om 22:00 valt wél binnen het balievenster",
      not v(f"validateReservation({{date:'{D}',t:'22:00',dur:60,pax:2,seatId:null,zoneId:S.zones[0].id,st:'bev',src:'telefoon'}},{{channel:'offline',skip:['service-cap']}}).errors.some(e=>e.code==='outside-service')"))

    print("— C. alleen de begintijd verschilt —")
    opzet(online_van='18:00', online_tot='23:00')
    r19b, r22b = boek('19:00', 10), boek('22:00', 10)
    caps = v(f"""(()=>{{const a=serviceCap('{D}',mins('20:00'),null,'online'), b=serviceCap('{D}',mins('20:00'),null,'offline');
      return [a?a.nu:null,b?b.nu:null]}})()""")
    t("afwijkende begintijd: gedeelde telling blijft 20 op beide kanalen", caps == [20, 20], caps)
    t("17:30 mag aan de balie, niet online",
      v(f"!validateReservation({{date:'{D}',t:'17:30',dur:60,pax:2,seatId:null,zoneId:S.zones[0].id}},{{channel:'offline',skip:['service-cap']}}).errors.some(e=>e.code==='outside-service')")
      and v(f"validateReservation({{date:'{D}',t:'17:30',dur:60,pax:2,seatId:null,zoneId:S.zones[0].id}},{{channel:'online'}}).errors.some(e=>e.code==='outside-service')"))

    print("— D. één kanaal gesloten —")
    for dicht, open_k in (('online', 'offline'), ('offline', 'online')):
        opzet()
        rA, rB = boek('19:00', 10), boek('22:00', 10)
        v(f"""(()=>{{S.avail.exceptions=S.avail.exceptions.filter(e=>!String(e.id).startsWith('tst'));
          S.avail.exceptions.push({{id:'tst2',kind:'close',online:{str(dicht=='online').lower()},offline:{str(dicht=='offline').lower()},from:'{D}',to:'{D}',reason:'',shifts:{{}} }}); touchRes();}})()""")
        t(f"{dicht} dicht: bestaande boekingen blijven bestaan", v(f"resOn('{D}').filter(r=>isLive(r)).length") == 2)
        t(f"{dicht} dicht: het operationele overzicht toont de dienst nog", len(v(f"dienstenVanDag('{D}')")) == 1)
        t(f"{dicht} dicht: gedeelde capaciteit telt beide gasten ({open_k})",
          v(f"(()=>{{const s=serviceCap('{D}',mins('20:00'),null,'{open_k}');return s?s.nu:null}})()") == 20)
        t(f"{dicht} dicht: nieuwe boeking op dat kanaal geweigerd",
          v(f"validateReservation({{date:'{D}',t:'19:30',dur:60,pax:2,seatId:null,zoneId:S.zones[0].id}},{{channel:'{dicht}',skip:['service-cap']}}).errors.some(e=>['closed','outside-service'].includes(e.code))"))

    print("— E. beide kanalen gesloten —")
    opzet(); rA, rB = boek('19:00', 10), boek('22:00', 10)
    v(f"""(()=>{{S.avail.exceptions=S.avail.exceptions.filter(e=>!String(e.id).startsWith('tst'));
      S.avail.exceptions.push({{id:'tst3',kind:'close',online:true,offline:true,from:'{D}',to:'{D}',reason:'',shifts:{{}} }}); touchRes();}})()""")
    t("beide dicht: reserveringen blijven bereikbaar", v(f"resOn('{D}').filter(r=>isLive(r)).length") == 2)
    t("beide dicht: ze blijven bij hun dienst horen en tellen mee",
      v(f"(()=>{{const d=dienstOp('{D}',mins('19:00'));return d?serviceCap('{D}',mins('19:00'),null).nu:null}})()") == 20)
    t("beide dicht: nieuwe boekingen geblokkeerd",
      v(f"validateReservation({{date:'{D}',t:'19:30',dur:60,pax:2,seatId:null,zoneId:S.zones[0].id}},{{channel:'offline'}}).errors.some(e=>['closed','outside-service'].includes(e.code))"))

    print("— G. twee werkelijk verschillende, overlappende diensten —")
    v(f"""(()=>{{S.avail.exceptions=S.avail.exceptions.filter(e=>!String(e.id).startsWith('tst'));
      S.week.Dinsdag.svc=[['Diner','17:00','23:00'],['Borrel','16:00','18:00']]; S.res=S.res.filter(r=>r.date!=='{D}'); touchRes();}})()""")
    tw = v(f"dienstenVanDag('{D}').length")
    t("twee diensten in het overzicht", tw == 2, tw)
    hoort = v(f"""(()=>{{const d=dienstOp('{D}',mins('17:30'));return d?d.naam:null}})()""")
    t("17:30 hoort bij precies één dienst (vroegste start: Borrel)", hoort == 'Borrel', hoort)
    r1730 = boek('17:30', 4)
    t("tafelbezetting rekent over de dienstgrens door",
      v(f"""(()=>{{const r=S.res.find(x=>x.id==='{r1730}');
        return validateReservation({{date:'{D}',t:'18:30',dur:60,pax:2,seatId:r.seatId}},{{skip:['arrival-cap','service-cap']}}).errors.some(e=>e.code==='overlap')}})()"""))
    t("de gast van 17:30 telt niet mee in de dienstlimiet van Diner",
      v(f"(()=>{{const s=serviceCap('{D}',mins('19:00'),null);return s?s.nu:null}})()") == 0)

    print("— H. hernoemen en herschikken —")
    v(f"""(()=>{{S.week.Dinsdag.svc=[['Diner','17:00','23:00']]; S.res=S.res.filter(r=>r.date!=='{D}'); touchRes();}})()""")
    rid = boek('19:00', 4)
    voor = v(f"(()=>{{const d=dienstOp('{D}',mins('19:00'));return d?dienstSleutel(d):null}})()")
    v("""(()=>{const s=S.week.Dinsdag.svc[0]; if(Array.isArray(s)){s[0]='Avondservice';} else {s.naam='Avondservice';} touchRes();})()""")
    na = v(f"(()=>{{const d=dienstOp('{D}',mins('19:00'));return d?dienstSleutel(d):null}})()")
    t("hernoemen verandert de dienstidentiteit niet", voor == na, [voor, na])
    v("""(()=>{S.week.Dinsdag.svc=[['Borrel','16:00','16:30'],...S.week.Dinsdag.svc]; touchRes();})()""")
    na2 = v(f"(()=>{{const d=dienstOp('{D}',mins('19:00'));return d?dienstSleutel(d):null}})()")
    t("een dienst ervoor zetten verplaatst de reservering niet", na2 == na, [na, na2])

    print("— I. annuleren en toewijzen —")
    v(f"""(()=>{{S.week.Dinsdag.svc=[['Diner','17:00','23:00']]; S.res=S.res.filter(r=>r.date!=='{D}'); S.arrival.cap=20; touchRes();}})()""")
    a1, a2 = boek('19:00', 10), boek('20:00', 6)
    voor = v(f"serviceCap('{D}',mins('19:00'),null).nu")
    v(f"changeBookingStatus('{a2}','gean',{{gast:true}})")
    t("annuleren geeft dienstcapaciteit vrij", v(f"serviceCap('{D}',mins('19:00'),null).nu") == voor - 6, [voor, v(f"serviceCap('{D}',mins('19:00'),null).nu")])
    zt = v(f"""(()=>{{const x=createReservation({{date:'{D}',t:'19:30',dur:105,pax:4,seatId:null,zoneId:S.zones[0].id,name:'Zonder',src:'telefoon'}},
      {{system:true,stil:true,skip:['arrival-cap']}}); return x.ok?x.res.id:'X:'+(x.errors||[]).map(e=>e.code).join()}})()""")
    voor2 = v(f"serviceCap('{D}',mins('19:00'),null).nu")
    v(f"""(()=>{{const r=S.res.find(x=>x.id==='{zt}');const s=suggestSeats(r.date,mins(r.t),r.dur,r.pax,r.id)[0];
      return updateReservation(r.id,{{seatId:s.id}},{{toast:false,stil:true}}).ok}})()""")
    t("een tafel toewijzen verbruikt geen extra gastcapaciteit", v(f"serviceCap('{D}',mins('19:00'),null).nu") == voor2, voor2)
    t("geen JavaScript-fouten", not errs, errs[:2])
    b.close()
print(f"dienstid: {ok[0]}/{ok[0]+ok[1]}")
import sys; sys.exit(1 if ok[1] else 0)
