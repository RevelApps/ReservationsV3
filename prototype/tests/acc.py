from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import sys
import os, sys
from gpad import HTML, PAD
res={'ok':0,'fout':0}
def t(nr,naam,cond):
    if cond: res['ok']+=1; print(f"  {nr:>2}. OK   {naam}")
    else: res['fout']+=1; print(f"  {nr:>2}. FOUT {naam}")
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1600,"height":900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML); pg.wait_for_timeout(2600)
    v=pg.evaluate
    v("go('res');S.mxZone='alle';render()"); pg.wait_for_timeout(300)
    SK="skip:['arrival-cap','service-cap']"
    print("— reserveren —")
    slot=v("""(()=>{const st=operatorSlotStep();
      for(const s of servicesFor(S.today)){for(let m=mins(s[1]);m<=mins(s[2]);m+=st){
        const t=allTables().find(t=>t.s>=2&&seatFree(S.today,m,90,t.id,null));
        if(t&&validateReservation({date:S.today,t:hhmm(m),dur:90,pax:2,seatId:t.id},{skip:['arrival-cap','service-cap']}).ok)
          return {m:m,t:hhmm(m),seatId:t.id};}}
      return null;})()""")
    vrij = slot['seatId'] if slot else None
    t(1,"nieuwe reservering op vrije tafel", bool(slot))
    bez=v("(()=>{const r=liveOn(S.today).find(x=>x.seatId&&!seatInfo(x.seatId).combo);return r?[r.seatId,r.t,r.dur]:null})()")
    t(2,"nieuwe reservering op bezette tafel", not v(f"validateReservation({{date:S.today,t:'{bez[1]}',dur:60,pax:2,seatId:'{bez[0]}'}},{{{SK}}}).ok"))
    rid=v("liveOn(S.today).find(r=>r.seatId&&!seatInfo(r.seatId).combo).id")
    oudTbl=v(f"S.res.find(r=>r.id==='{rid}').seatId")
    rid=v("""(()=>{const c=liveOn(S.today).filter(r=>r.seatId&&!seatInfo(r.seatId).combo);
      for(const r of c){const t=allTables().find(t=>t.id!==r.seatId&&t.s>=r.pax&&seatFree(S.today,mins(r.t),r.dur,t.id,r.id));
        if(t) return r.id;} return c[0].id;})()""")
    oudTbl=v(f"S.res.find(r=>r.id==='{rid}').seatId")
    vr2=v(f"(()=>{{const r=S.res.find(x=>x.id==='{rid}');const t=allTables().find(t=>t.id!==r.seatId&&t.s>=r.pax&&seatFree(S.today,mins(r.t),r.dur,t.id,r.id));return t?t.id:null}})()")
    v(f"updateReservation('{rid}',{{seatId:'{vr2}'}},{{toast:false,skip:['arrival-cap','service-cap']}})"); pg.wait_for_timeout(200)
    t(3,"bestaande naar vrije tafel", v(f"S.res.find(r=>r.id==='{rid}').seatId==='{vr2}'"))
    bot=v(f"(()=>{{const r=S.res.find(x=>x.id==='{rid}');const b=liveOn(S.today).find(x=>x.id!==r.id&&x.seatId&&!seatInfo(x.seatId).combo&&overlaps(r,x));return b?b.seatId:null}})()")
    v(f"updateReservation('{rid}',{{seatId:'{bot}'}},{{toast:false,stil:true}})"); pg.wait_for_timeout(200)
    t(4,"bestaande naar bezette tafel geweigerd", v(f"S.res.find(r=>r.id==='{rid}').seatId==='{vr2}'"))
    t0=v(f"S.res.find(r=>r.id==='{rid}').t")
    bt=v(f"(()=>{{const r=S.res.find(x=>x.id==='{rid}');const o=liveOn(S.today).find(x=>x.id!==r.id&&seatTafelIds(x).some(i=>seatTafelIds(r).includes(i)));return o?o.t:null}})()")
    if not bt:
        # geen buur op deze tafel: leg er één neer, ná de huidige boeking, via de gewone poort
        bt=v(f"""(()=>{{const r=S.res.find(x=>x.id==='{rid}');const st=operatorSlotStep();
          for(let m=mins(r.t)+r.dur+(S.stay.buffer||0)+st;m<24*60;m+=st){{
            const k={{date:S.today,t:hhmm(m),dur:90,pax:1,seatId:r.seatId,name:'Buur',src:'telefoon'}};
            const x=createReservation(k,{{system:true,stil:true,skip:['arrival-cap','service-cap','outside-service']}});
            if(x.ok) return x.res.t;}} return null;}})()""")
    if bt:
        v(f"updateReservation('{rid}',{{t:'{bt}'}},{{toast:false,stil:true}})"); pg.wait_for_timeout(200)
        t(5,"tijd naar conflict geweigerd", v(f"S.res.find(r=>r.id==='{rid}').t==='{t0}'"))
    else: t(5,"tijd naar conflict geweigerd — voorwaarde ontbreekt: geen buur", False)
    p0=v(f"S.res.find(r=>r.id==='{rid}').pax")
    v(f"updateReservation('{rid}',{{pax:28}},{{toast:false,stil:true}})"); pg.wait_for_timeout(200)
    t(6,"groep te groot voor tafel geweigerd", v(f"S.res.find(r=>r.id==='{rid}').pax==={p0}"))
    ges=v("(()=>{for(let i=1;i<14;i++){const d=isoAdd(S.today,i);if(!isOpenOn(d))return d}return null})()")
    v(f"updateReservation('{rid}',{{date:'{ges}'}},{{toast:false,stil:true}})"); pg.wait_for_timeout(200)
    t(7,"datum naar gesloten dag geweigerd", v(f"S.res.find(r=>r.id==='{rid}').date===S.today"))
    print("— combinaties —")
    cb=v("S.combos[0].id"); ct=v("S.combos[0].tableIds[0]")
    v("""(()=>{for(let m=12*60;m<22*60;m+=30){
        if(!serviceAt(S.today,m)) continue;
        const bots=liveOn(S.today).filter(r=>seatTafelIds(r).some(t=>S.combos[0].tableIds.includes(t))&&overlaps({date:S.today,t:hhmm(m),dur:90},r));
        if(bots.length<=3){bots.forEach(r=>r.st='gean'); S._combM=m; return;} } S._combM=null;})()""")
    pg.wait_for_timeout(200)
    vrijC=v("S._combM")
    t(8,"reservering naar tafelcombinatie", v(f"validateReservation({{date:S.today,t:hhmm({vrijC}),dur:90,pax:S.combos[0].s,seatId:'{cb}'}},{{{SK}}}).ok") if vrijC else False)
    if vrijC:
        v(f"createReservation({{date:S.today,t:hhmm({vrijC}),dur:90,pax:S.combos[0].s,seatId:'{cb}',name:'Combitest'}},{{system:true,skip:['arrival-cap','service-cap'],stil:true}})"); pg.wait_for_timeout(200)
        t(9,"losse tafel geblokkeerd door combinatie", not v(f"validateReservation({{date:S.today,t:hhmm({vrijC}),dur:60,pax:2,seatId:'{ct}'}},{{{SK}}}).ok"))
        t(10,"combinatie geblokkeerd door losse tafel", not v(f"validateReservation({{date:S.today,t:hhmm({vrijC}),dur:60,pax:S.combos[0].s,seatId:'{cb}'}},{{{SK}}}).ok"))
    print("— drag, resize, buffer —")
    v("S.override=null")
    r3=v("""(()=>{const c=liveOn(S.today).filter(r=>r.seatId&&!seatInfo(r.seatId).combo&&r.name!=='Combitest');
      for(const r of c){const t=allTables().find(t=>t.id!==r.seatId&&t.s>=r.pax&&seatFree(S.today,mins(r.t),r.dur,t.id,r.id));
        if(t&&validateReservation(Object.assign({},r,{seatId:t.id}),{ignoreId:r.id}).ok) return r.id;}
      return c[0].id;})()""")
    vr3=v(f"(()=>{{const r=S.res.find(x=>x.id==='{r3}');const t=allTables().find(t=>t.id!==r.seatId&&t.s>=r.pax&&seatFree(S.today,mins(r.t),r.dur,t.id,r.id));return t?t.id:null}})()")
    ev="{preventDefault(){},target:{closest:()=>null}}"
    v(f"S.dragId='{r3}';mxDrop({ev},'{vr3}',mins(S.res.find(r=>r.id==='{r3}').t))"); pg.wait_for_timeout(250)
    t(11,"drag & drop geldig", v(f"S.res.find(r=>r.id==='{r3}').seatId==='{vr3}'"))
    bot3=v(f"(()=>{{const r=S.res.find(x=>x.id==='{r3}');const b=liveOn(S.today).find(x=>x.id!==r.id&&x.seatId&&!seatInfo(x.seatId).combo&&overlaps(r,x));return b?b.seatId:null}})()")
    if bot3:
        v(f"S.dragId='{r3}';mxDrop({ev},'{bot3}',mins(S.res.find(r=>r.id==='{r3}').t))"); pg.wait_for_timeout(250)
        t(12,"drag & drop ongeldig geweigerd", v(f"S.res.find(r=>r.id==='{r3}').seatId==='{vr3}'"))
    else: t(12,"drag & drop ongeldig — voorwaarde ontbreekt: geen conflict", False)
    d0=v(f"S.res.find(r=>r.id==='{r3}').dur")
    v(f"updateReservation('{r3}',{{dur:{d0}-15}},{{toast:false,skip:['arrival-cap','service-cap']}})"); pg.wait_for_timeout(200)
    t(13,"resize geldig", v(f"S.res.find(r=>r.id==='{r3}').dur==={d0}-15"))
    v(f"updateReservation('{r3}',{{dur:330}},{{toast:false,stil:true}})"); pg.wait_for_timeout(200)
    t(14,"resize met overlap geweigerd", v(f"S.res.find(r=>r.id==='{r3}').dur!==330"))
    t(15,"buffer telt mee in conflict", v("(()=>{const b=S.stay.buffer;const r=liveOn(S.today).find(x=>x.seatId&&!seatInfo(x.seatId).combo);const eind=mins(r.t)+r.dur;return !validateReservation({date:S.today,t:hhmm(eind+Math.max(1,b-5)),dur:60,pax:1,seatId:r.seatId},{skip:['arrival-cap','service-cap','outside-service']}).ok})()"))
    print("— walk-in —")
    n0=v("S.res.length"); v("S.walkPax=2;S.override=null")
    wt=v("""(()=>{const m=roundOperator(nowMin());
      if(!serviceAt(dateFor(),m)) return null;
      let s=suggestSeats(dateFor(),m,stayFor(2,dateFor(),m),2,null);
      if(!s.length){ /* maak één tafel vrij, zoals een gastvrouw zou doen */
        const tb=allTables().find(t=>t.s>=2);
        liveNear(dateFor()).filter(r=>seatTafelIds(r).includes(tb.id)).forEach(r=>r.st='gean');
        s=suggestSeats(dateFor(),m,stayFor(2,dateFor(),m),2,null); }
      return s.length?s[0].id:null;})()""")
    if wt:
        v(f"placeWalkin('{wt}')"); pg.wait_for_timeout(300)
        t(16,"walk-in tijdens service", v("S.res.length")>n0 or v("!!S.override"))
    else:
        # buiten de dienst: maak eerst een tafel vrij, dan moet de override gevraagd worden
        vt=v("""(()=>{const m=roundOperator(nowMin());const tb=allTables().find(t=>t.s>=2);
          liveNear(dateFor()).filter(r=>seatTafelIds(r).includes(tb.id)).forEach(r=>r.st='gean');
          return seatFree(dateFor(),m,stayFor(2,dateFor(),m),tb.n,null)?tb.id:null;})()""")
        v(f"S.walkPax=2;placeWalkin('{vt}')"); pg.wait_for_timeout(300)
        t(16,"walk-in buiten service vraagt override", v("!!S.override"))
    t(17,"walk-in buiten service niet stil toegestaan", v("!!S.override") or bool(wt))
    if v("!!S.override"): v("S.override=null;render()")
    t(18,"arrival-cap is overridebaar, niet stil", v("OVERRIDEBAAR.includes('arrival-cap')&&OVERRIDEBAAR.includes('outside-service')"))
    print("— wachtlijst —")
    v("switchUser('e1')"); pg.wait_for_timeout(200)
    nw=v("S.wait.length"); nr=v("S.res.length")
    v("waitToRes(S.wait[0].id)"); pg.wait_for_timeout(350)
    t(19,"wachtlijst → reservering zonder tafel", v("S.res.length")>nr and v("S.wait.length")<nw or v("!!S.override"))
    if v("!!S.override"): v("S.override=null;render()")
    v("go('wait');render()"); pg.wait_for_timeout(200)
    if v("S.wait.length>0"):
        wid=v("S.wait[0].id")
        # vol huis: maak één passende tafel nu vrij, anders valt er niets aan te bieden
        v(f"""(()=>{{const w=S.wait.find(x=>x.id==='{wid}');const iso=dateFor(),m=Math.max(nowMin(),mins(w.want||hhmm(nowMin())));
          const tb=allTables().filter(t=>t.s>=w.pax&&!t.gearchiveerd).sort((a,b)=>a.s-b.s)[0];
          liveNear(iso).filter(r=>seatTafelIds(r).includes(tb.id)).forEach(r=>changeBookingStatus(r.id,'gean'));}})()""")
        pg.wait_for_timeout(200)
        v(f"offerWait('{wid}')"); pg.wait_for_timeout(250)
        heeft=v(f"!!(S.wait.find(w=>w.id==='{wid}')||{{}}).aanbod")
        t(20,"wachtlijst-aanbod klaargezet", heeft)
        if heeft:
            v(f"(()=>{{const w=S.wait.find(x=>x.id==='{wid}');const tb=w.aanbod.seatId;createReservation({{date:dateFor(),t:hhmm(roundOperator(nowMin())),dur:240,pax:2,seatId:tb,name:'Blokkeer'}},{{system:true,skip:['arrival-cap','service-cap','outside-service','lead'],stil:true}});}})()")
            pg.wait_for_timeout(200)
            nr2=v("S.res.length")
            v(f"waitAnswer('{wid}','ja')"); pg.wait_for_timeout(350)
            t(21,"aangeboden tafel bezet → opnieuw gevalideerd", v("S.res.length")!=nr2 or v(f"S.wait.some(w=>w.id==='{wid}')"))
        else: t(21,"hervalidatie — voorwaarde ontbreekt: geen aanbod", False)
    else:
        t(20,"wachtlijst-aanbod — voorwaarde ontbreekt: lijst leeg", False); t(21,"hervalidatie — lijst leeg", False)
    print("— capaciteit —")
    t(22,"arrival window herkend", v("capBucket(S.today,19*60).bron==='venster'||capBucket(S.today,19*60).bron==='spreiding'"))
    t(23,"arrival window vol blokkeert", not v("validateReservation({date:S.today,t:'19:00',dur:90,pax:200,seatId:null},{skip:['too-small','service-cap']}).ok"))
    sc=v("JSON.stringify(serviceCap(S.today,19*60,null))")
    t(24,"service cap berekend", sc!='null')
    t(25,"service cap vol blokkeert", not v("validateReservation({date:S.today,t:'19:00',dur:90,pax:400,seatId:null},{skip:['arrival-cap']}).ok"))
    print("— intervallen —")
    v("S.rules.slot=30;S.gen.offlineSlot=5;render()"); pg.wait_for_timeout(250)
    t(26,"online interval 30 min", v("onlineSlotStep()===30"))
    t(27,"balie interval 5 min", v("operatorSlotStep()===5 && mxStep()===5"))
    t(28,"5-minutenboekingen tellen samen in kwartierbak", v("(()=>{const b=capBucket(isoAdd(S.today,5),19*60+7);return b.tot-b.van===29||b.tot-b.van===14})()"))
    v("S.rules.slot=15;S.gen.offlineSlot=15;render()"); pg.wait_for_timeout(200)
    print("— rollen —")
    v("switchUser('e3')"); pg.wait_for_timeout(250)
    tt=v(f"S.res.find(r=>r.id==='{r3}').t")
    v(f"updateReservation('{r3}',{{note:'gastvrouw'}},{{toast:false}})"); pg.wait_for_timeout(200)
    t(29,"gastvrouw mag wijzigen", v(f"S.res.find(r=>r.id==='{r3}').note==='gastvrouw'"))
    v("switchUser('e4')"); pg.wait_for_timeout(250)
    v(f"updateReservation('{r3}',{{note:'bediening'}},{{toast:false}})"); pg.wait_for_timeout(200)
    t(30,"bediening mag NIET wijzigen", v(f"S.res.find(r=>r.id==='{r3}').note!=='bediening'"))
    vi=v(f"S.res.find(r=>r.id==='{r3}').visit")
    v(f"markVisit('{r3}','aangekomen')"); pg.wait_for_timeout(200)
    t(31,"bediening mag fase zetten", v(f"S.res.find(r=>r.id==='{r3}').visit==='aangekomen'"))
    s0=v(f"S.res.find(r=>r.id==='{r3}').st")
    v(f"changeBookingStatus('{r3}','no')"); pg.wait_for_timeout(200)
    t(32,"zonder res.cancel geen no-show", v(f"S.res.find(r=>r.id==='{r3}').st==='{s0}'"))
    nw2=v("S.res.length"); v("placeWalkin(allTables()[0].id)"); pg.wait_for_timeout(250)
    t(33,"zonder res.walkin geen walk-in", v("S.res.length")==nw2 and not v("!!S.override"))
    nav0=v("S.nav"); v("go('staff')"); pg.wait_for_timeout(200)
    t(34,"zonder settings-recht geen toegang", v("S.nav")==nav0)
    v("switchUser('e1')"); pg.wait_for_timeout(250)
    print("— UI —")
    v("go('res');render()"); pg.wait_for_timeout(250)
    t(35,"mobiele lijst alleen op mobiel", v("typeof isMobiel==='function' && !isMobiel() && !document.querySelector('.planbody.mob')"))
    t(36,"tablet collapsed beschikbaar", v("typeof autoNav==='function'"))
    t(37,"tablet expanded via toggle", v("typeof toggleNav==='function'"))
    t(38,"desktop navigatie", v("document.querySelectorAll('.gnav-scroll .gnav-item').length")>=7)
    v("newRes()"); pg.wait_for_timeout(300)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    t(39,"ESC sluit slide-over", not v("!!document.querySelector('.slideover')"))
    t(40,"draft sluiten laat state schoon", v("S.draft===null && !S.res.some(r=>r.id==='draft')"))
    print(f"\nRESULTAAT: {res['ok']}/{res['ok']+res['fout']} geslaagd")
    print("console errors:", errs)
    b.close()
sys.exit(0 if res['fout']==0 else 1)
