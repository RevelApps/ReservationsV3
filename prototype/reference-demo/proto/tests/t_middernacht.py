from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+str(x) if x!='' else ""))
VR, ZA = "2026-09-25", "2026-09-26"
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1440,"height":900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(2000)
    v=pg.evaluate
    print("— regressie: normale dagdienst —")
    t("za 19 sep 12:00 in de lunch", v("!!serviceAt(S.today, mins('12:00'))"))
    t("za 19 sep 16:00 buiten de diensten", not v("serviceAt(S.today, mins('16:00'))"))
    t("za 19 sep 23:00 op de grens van het diner", v("!!serviceAt(S.today, mins('23:00'))"))
    t("za 19 sep 23:15 buiten", not v("serviceAt(S.today, mins('23:15'))"))
    t("zo 20 sep 00:30 niet in de zaterdagdienst (die eindigt 23:00)", not v("serviceAt(isoAdd(S.today,1), mins('00:30'))"))
    v("S.week.Vrijdag.svc=[['Diner','18:00','01:00']]; touchRes();")
    print("— vrijdagdienst 18:00–01:00 —")
    t("vr 23:30 binnen", v(f"!!serviceAt('{VR}', mins('23:30'))"))
    d = v(f"(()=>{{const d=dienstOp('{ZA}', mins('00:30'));return d?[d.naam,d.dag,d.door]:null}})()")
    t("za 00:30 binnen de vrijdagdienst", d == ["Diner", VR, True], d)
    t("za 01:00 op de toegestane grens", v(f"!!serviceAt('{ZA}', mins('01:00'))"))
    t("za 01:15 buiten de dienst", not v(f"serviceAt('{ZA}', mins('01:15'))"))
    t("za 01:15 in de engine: outside-service", v(f"validateReservation({{date:'{ZA}',t:'01:15',dur:90,pax:2,seatId:null}},{{channel:'offline'}}).errors.some(e=>e.code==='outside-service')"))
    t("za 00:30 in de engine geen dienstfout", not v(f"validateReservation({{date:'{ZA}',t:'00:30',dur:90,pax:2,seatId:null}},{{channel:'offline'}}).errors.some(e=>e.code==='outside-service'||e.code==='closed')"))
    t("isOpenOn(za) ook door de staart van vrijdag", v(f"isOpenOn('{ZA}')"))
    t("dagweergave za begint om 00:00", v(f"dayRange('{ZA}').from")==0)
    tijden = v(f"gTimes('{ZA}',2).map(x=>x.t)")
    t("widget: za 00:30 en 01:00 aanbiedbaar, 01:15 niet", "00:30" in tijden and "01:00" in tijden and "01:15" not in tijden, tijden[:6])
    t("widget: vr 23:45 aanbiedbaar", "23:45" in v(f"gTimes('{VR}',2).map(x=>x.t)"))
    t("balie: tijdopties za bevatten 00:30", v(f"tijdOpties('{ZA}','12:00').includes(mins('00:30'))"))
    print("— tafeloverlap en omdektijd over middernacht —")
    tb = v("S.zones[0].tables.find(t=>t.s>=2&&!t.gearchiveerd).id")
    r = v(f"(()=>{{const x=createReservation({{date:'{VR}',t:'23:30',dur:120,pax:2,seatId:'{tb}',name:'Laat',src:'telefoon'}},{{system:true,stil:true,skip:['arrival-cap','service-cap']}});return x.ok?x.res.id:(x.errors||[]).map(e=>e.code).join()}})()")
    t("reservering vr 23:30, 120 min (loopt over middernacht)", isinstance(r,str) and r.startswith('r'), r)
    t("za 00:30 dezelfde tafel: overlap", v(f"validateReservation({{date:'{ZA}',t:'00:30',dur:60,pax:2,seatId:'{tb}'}},{{skip:['arrival-cap','service-cap']}}).errors.some(e=>e.code==='overlap')"))
    buf = v("S.stay.buffer||0")
    grens = 90 + buf     # 01:30 + omdektijd
    t(f"za {grens//60:02d}:{grens%60:02d} (einde + omdektijd) geen overlap meer",
      not v(f"validateReservation({{date:'{ZA}',t:'{grens//60:02d}:{grens%60:02d}',dur:60,pax:2,seatId:'{tb}'}},{{skip:['arrival-cap','service-cap','outside-service']}}).errors.some(e=>e.code==='overlap')"))
    t(f"één minuut eerder wel overlap (omdektijd telt)",
      v(f"validateReservation({{date:'{ZA}',t:'{(grens-1)//60:02d}:{(grens-1)%60:02d}',dur:60,pax:2,seatId:'{tb}'}},{{skip:['arrival-cap','service-cap','outside-service']}}).errors.some(e=>e.code==='overlap')"))
    t("vr 23:00 dezelfde tafel: overlap", v(f"validateReservation({{date:'{VR}',t:'23:00',dur:60,pax:2,seatId:'{tb}'}},{{skip:['arrival-cap','service-cap']}}).errors.some(e=>e.code==='overlap')"))
    print("— dienstcapaciteit en rapportage over middernacht —")
    v("S.arrival.capOn=true; S.arrival.cap=500;")
    t("dienstcapaciteit za 00:30 telt vr 23:30 mee", v(f"serviceCap('{ZA}', mins('00:30'), null).nu") >= 2 and v(f"serviceCap('{ZA}', mins('00:30'), null).naam")=="Diner")
    v("S.arrival.capOn=false;")
    print("— sluitingsuitzondering voor de vrijdagdienst —")
    v(f"S.avail.exceptions.push({{id:'xtest',kind:'close',from:'{VR}',to:'{VR}',reason:'Test',online:true,offline:true}}); touchRes();")
    t("vr gesloten", not v(f"isOpenOn('{VR}','offline')"))
    t("za 00:30 dicht: de staart hoort bij de gesloten vrijdag", not v(f"serviceAt('{ZA}', mins('00:30'), 'offline')"))
    t("za 12:00 eigen lunch blijft open", v(f"!!serviceAt('{ZA}', mins('12:00'), 'offline')"))
    v("S.avail.exceptions=S.avail.exceptions.filter(e=>e.id!=='xtest'); touchRes();")
    print("— automatisch uitchecken over de daggrens —")
    v("S.gen.autoCheckout=15;")
    rid = v(f"(()=>{{const t=S.zones[0].tables.find(t=>!t.gearchiveerd&&seatFree(S.today,mins('23:30'),120,t.id,null));"
            f"const x=createReservation({{date:S.today,t:'23:30',dur:120,pax:2,seatId:t.id,name:'Nacht',src:'telefoon',visit:'gezeten',seatedAt:mins('23:30')}},"
            f"{{system:true,stil:true,skip:['arrival-cap','service-cap','outside-service','lead']}});return x.ok?x.res.id:null}})()")
    t("gezeten reservering 23:30–01:30", bool(rid))
    ander = v("(()=>{const L=liveOn(S.today).filter(r=>r.visit==='gezeten'&&r.id!=='"+str(rid)+"');return L.map(r=>r.id)})()")
    geannuleerd = v("(()=>{const r=S.res.find(r=>r.date===S.today&&r.st==='gean');return r?[r.id,r.visit]:null})()")
    eind = 1440 + 90 + 15
    v(f"autoUitchecken({eind-1})")
    t("één minuut vóór 01:45 (einde + 15) nog aan tafel", v(f"S.res.find(r=>r.id==='{rid}').visit")=="gezeten")
    n1 = v(f"autoUitchecken({eind})")
    t("op 01:45 van de volgende dag uitgecheckt", v(f"S.res.find(r=>r.id==='{rid}').visit")=="klaar")
    t("leftAt = geplande eindtijd 01:30", v(f"S.res.find(r=>r.id==='{rid}').leftAt")==90)
    v(f"autoUitchecken({eind+1}); autoUitchecken({eind+30});")
    t("herhaald uitvoeren: precies één auditregel", v(f"S.res.find(r=>r.id==='{rid}').log.filter(l=>l.actie==='Automatisch uitgecheckt').length")==1)
    t("geannuleerde reservering niet geraakt", geannuleerd is None or v(f"S.res.find(r=>r.id==='{geannuleerd[0]}').visit")==geannuleerd[1])
    gist = v(f"(()=>{{const d=isoAdd(S.today,-1);const t=S.zones[0].tables.find(t=>!t.gearchiveerd&&seatFree(d,mins('23:30'),120,t.id,null));"
             f"const x=createReservation({{date:d,t:'23:30',dur:120,pax:2,seatId:t.id,name:'Gisteren',src:'telefoon',visit:'gezeten',seatedAt:mins('23:30')}},"
             f"{{system:true,stil:true,skip:['arrival-cap','service-cap','outside-service','lead','closed']}});return x.ok?x.res.id:null}})()")
    v("autoUitchecken(104)")      # vandaag 01:44: gisteren 23:30 + 120 + 15 = vandaag 01:45
    voor = v(f"S.res.find(r=>r.id==='{gist}').visit") if gist else None
    v("autoUitchecken(105)")
    t("reservering van de vorige kalenderdag: 01:44 nog aan tafel, 01:45 uitgecheckt",
      bool(gist) and voor=="gezeten" and v(f"S.res.find(r=>r.id==='{gist}').visit")=="klaar", voor)
    t("geen JavaScript-fouten", not errs, errs[:2])
    b.close()
print(f"middernacht: {ok[0]}/{ok[0]+ok[1]}")
import sys; sys.exit(1 if ok[1] else 0)
