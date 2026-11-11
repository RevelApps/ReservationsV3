from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+str(x) if x!='' else ""))
D = "2026-09-22"
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(); errs=[]
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(2000)
    v=pg.evaluate
    # testzone: één tafel van vier, en een tweede zone met een combinatie van 2+2
    v("""(()=>{S.gen.overbookOn=false;
      S.zones.push({id:'zk',name:'Kamer',online:true,prio:1,w:100,l:100,overbookPct:0,tables:[{id:'tk',zoneId:'zk',n:'K1',type:'recht',min:1,s:4,prio:5,online:true,excl:false}]});
      S.zones.push({id:'zc',name:'Serre',online:true,prio:1,w:100,l:100,overbookPct:0,tables:[
        {id:'tc1',zoneId:'zc',n:'S1',type:'recht',min:1,s:2,prio:5,online:true,excl:false},
        {id:'tc2',zoneId:'zc',n:'S2',type:'recht',min:1,s:2,prio:5,online:true,excl:false}]});
      S.combos.push({id:'cc',name:'S1+S2',zoneId:'zc',tableIds:['tc1','tc2'],min:1,s:4,prio:4,online:true});
      touchRes();})()""")
    SK = "skip:['arrival-cap','service-cap']"
    def maak(extra, ctx=""):
        return v(f"""(()=>{{const x=createReservation(Object.assign({{date:'{D}',t:'19:00',dur:105,pax:4,name:'Test',src:'telefoon'}},{extra}),{{system:true,stil:true,{SK}{ctx}}});
          return x.ok?x.res.id:'X:'+(x.errors||[]).map(e=>e.code).join(',')}})()""")
    def status(rid): return v(f"(()=>{{const r=S.res.find(r=>r.id==='{rid}');return r?[r.st,r.seatId,r.zoneId,r.pax,r.t,r.log.length]:null}})()")

    print("— scenario uit de opdracht: eerst zonder tafel, dan met tafel —")
    a = maak("{seatId:null,zoneId:'zk'}")
    t("4 gasten zonder tafel in Kamer geboekt", a.startswith('r'), a)
    bt = maak("{seatId:'tk'}")
    t("daarna 4 gasten op tafel K1: geweigerd (zone-cap)", bt == "X:zone-cap", bt)
    t("balie en online gebruiken dezelfde regel", v(f"validateReservation({{date:'{D}',t:'19:00',dur:105,pax:4,seatId:'tk',st:'bev',src:'widget'}},{{channel:'online',{SK}}}).errors.some(e=>e.code==='zone-cap')"))

    print("— omgekeerde volgorde: eerst met tafel, dan zonder —")
    v(f"changeBookingStatus('{a}','gean',{{gast:true}})")
    c = maak("{seatId:'tk'}")
    t("na annuleren is de tafel weer boekbaar", c.startswith('r'), c)
    d = maak("{seatId:null,zoneId:'zk'}")
    t("daarna 4 zonder tafel in dezelfde zone: geweigerd", d == "X:zone-cap", d)

    print("— tafel geven aan een bestaande reservering verbruikt niets extra —")
    v(f"changeBookingStatus('{c}','gean',{{gast:true}})")
    e = maak("{seatId:null,zoneId:'zk'}")
    u = v(f"(()=>{{const x=updateReservation('{e}',{{seatId:'tk'}},{{toast:false,stil:true,{SK}}});return x.ok}})()")
    t("bestaande reservering zonder tafel krijgt K1 zonder extra capaciteit", u and status(e)[1] == 'tk')
    t("belasting blijft 4 (kandidaat één keer geteld)", v(f"zoneBelasting('{D}',mins('19:00'),'zk',null,105)") == 4)

    print("— groepsgrootte en tijd wijzigen —")
    f = maak("{seatId:null,zoneId:'zk',t:'21:30',pax:2}")
    g = maak("{seatId:null,zoneId:'zk',t:'21:30',pax:2}")
    voor = status(f)
    u = v(f"updateReservation('{f}',{{pax:3}},{{toast:false,stil:true,{SK}}}).ok")
    t("pax 2→3 in een volle zone geweigerd", u is False)
    t("afgewezen wijziging laat alles intact (incl. historie)", status(f) == voor, status(f))
    u = v(f"updateReservation('{f}',{{t:'19:30'}},{{toast:false,stil:true,{SK}}}).ok")
    t("verplaatsen naar een tijd waarin K1 bezet is: geweigerd", u is False and status(f) == voor)

    print("— zonewissel: bestemming eerst controleren —")
    k = maak("{seatId:null,zoneId:'z2',t:'19:00',pax:4}")
    voor = status(k)
    u = v(f"updateReservation('{k}',{{zoneId:'zk'}},{{toast:false,stil:true,{SK}}}).ok")
    t("wisselen naar de volle Kamer geweigerd, reservering intact", u is False and status(k) == voor)

    print("— tafelcombinatie —")
    h = maak("{seatId:null,zoneId:'zc'}")
    i = maak("{seatId:'cc'}")
    t("zone Serre vol zonder tafel: combinatie S1+S2 geweigerd", i == "X:zone-cap", i)
    j = maak("{seatId:'tc1',pax:2}")
    t("ook een losse tafel S1 in die zone geweigerd", j == "X:zone-cap", j)

    print("— omdektijd —")
    buf = v("S.stay.buffer||0")
    v(f"changeBookingStatus('{h}','gean',{{gast:true}})")
    m1 = maak("{seatId:null,zoneId:'zc',t:'18:00',dur:60}")
    t("4 gasten zonder tafel in Serre, 18:00–19:00", m1.startswith('r'), m1)
    eind = 19*60 + buf
    tijd_in = f"{(eind-5)//60:02d}:{(eind-5)%60:02d}"; tijd_na = f"{eind//60:02d}:{eind%60:02d}"
    t(f"combinatie om {tijd_in} (binnen de omdektijd na 19:00) geweigerd", maak(f"{{seatId:'cc',t:'{tijd_in}',dur:60}}") == "X:zone-cap")
    t(f"combinatie om {tijd_na} (na de omdektijd) toegestaan", maak(f"{{seatId:'cc',t:'{tijd_na}',dur:60}}").startswith('r'))

    print("— overlap over middernacht —")
    v("S.week.Dinsdag.svc=[['Diner','17:00','01:00']]; touchRes();")
    n1 = maak("{seatId:null,zoneId:'zk',t:'23:30',dur:120}")
    t("dinsdag 23:30 4 gasten zonder tafel in Kamer", n1.startswith('r'), n1)
    n2 = v(f"""(()=>{{const x=createReservation({{date:'2026-09-23',t:'00:30',dur:60,pax:4,seatId:'tk',name:'Nacht',src:'telefoon'}},{{system:true,stil:true,{SK}}});
      return x.ok?x.res.id:'X:'+(x.errors||[]).map(e=>e.code).join(',')}})()""")
    t("woensdag 00:30 op K1: geweigerd (zone nog vol van 23:30)", n2 == "X:zone-cap", n2)

    print("— dienstcapaciteit per kanaal —")
    v(f"""(()=>{{S.arrival.capOn=true; S.arrival.cap=1000;
      S.avail.exceptions.push({{id:'xk',kind:'amend',online:true,offline:false,from:'{D}',to:'{D}',reason:'',shifts:{{Diner:{{on:true,from:'20:00',to:'21:00'}}}}}});
      touchRes();}})()""")
    on = v(f"(()=>{{const s=serviceCap('{D}',mins('19:00'),null,'online');return s?s.naam:null}})()")
    off = v(f"(()=>{{const s=serviceCap('{D}',mins('19:00'),null,'offline');return s?s.naam:null}})()")
    t("serviceCap online 19:00: geen dienst (online alleen 20:00–21:00)", on is None, on)
    t("serviceCap balie 19:00: de gewone dinerdienst", off == "Diner", off)
    t("validatie online en serviceCap kiezen dezelfde dienst",
      v(f"validateReservation({{date:'{D}',t:'19:00',dur:60,pax:2,seatId:null,zoneId:'z2'}},{{channel:'online'}}).errors.some(e=>e.code==='outside-service')") and on is None)
    t("geen JavaScript-fouten", not errs, errs[:2])
    b.close()
print(f"capaciteit: {ok[0]}/{ok[0]+ok[1]}")
import sys; sys.exit(1 if ok[1] else 0)
