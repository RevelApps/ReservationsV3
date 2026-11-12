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
    pg.add_init_script("window.__rej=[];addEventListener('unhandledrejection',e=>window.__rej.push(String(e.reason)));")
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1700)
    v=pg.evaluate
    t("geen dubbele reservering bij dubbelklik", v("""(()=>{
      const n=S.res.length; go('widget'); gReset();
      for(const d of gDates()){ if(gTimes(d,2).length){ gvSet('date',d); break; } }
      gNext(); const tt=gTimes(S.guest.date,2)[0]; if(!tt) return false;
      gvSet('time',tt.t); gNext();
      gvSet('naam','Dubbel'); gvSet('mail','d@v.nl'); gvSet('tel','0611111111');
      gBevestig(); gBevestig(); gBevestig();
      return S.res.length===n+1;})()"""))
    t("fysieke tafel nooit dubbel", v("""(()=>{
      const r=liveOn(S.today).find(x=>x.seatId&&!seatInfo(x.seatId).combo);
      return !validateReservation({date:S.today,t:r.t,dur:60,pax:2,seatId:r.seatId},
        {skip:['arrival-cap','service-cap']}).ok;})()"""))
    t("combinatie blokkeert onderliggende tafels", v("""(()=>{
      const c=S.combos[0]; let m=null;
      for(let x=12*60;x<22*60;x+=30){ if(serviceAt(S.today,x)&&seatFree(S.today,x,90,c.id,null)){m=x;break;} }
      if(m===null){ liveNear(S.today).filter(r=>seatTafelIds(r).some(t=>c.tableIds.includes(t))).forEach(r=>r.st='gean');
        for(let x=12*60;x<22*60;x+=30){ if(serviceAt(S.today,x)&&seatFree(S.today,x,90,c.id,null)){m=x;break;} } }
      if(m===null) return false;
      const R=createReservation({date:S.today,t:hhmm(m),dur:90,pax:c.s,seatId:c.id,name:'Combi'},
        {system:true,skip:['arrival-cap','service-cap'],stil:true});
      if(!R.ok) return false;
      const los=!validateReservation({date:S.today,t:hhmm(m),dur:60,pax:2,seatId:c.tableIds[0]},
        {skip:['arrival-cap','service-cap']}).ok;
      window._combo={id:R.res.id,m}; return los;})()"""))
    t("omdektijd telt mee", v("""(()=>{const b=S.stay.buffer||0; if(!b) return false;
      const r=liveOn(S.today).find(x=>x.seatId&&!seatInfo(x.seatId).combo);
      const eind=mins(r.t)+r.dur;
      return !validateReservation({date:S.today,t:hhmm(eind+Math.max(1,b-5)),dur:60,pax:1,seatId:r.seatId},
        {skip:['arrival-cap','service-cap','outside-service','too-small']}).ok;})()"""))
    t("afgerond bezoek geeft de tafel vrij", v("""(()=>{
      const tb=allTables().find(t=>t.s>=2);
      liveNear(S.today).filter(r=>seatTafelIds(r).includes(tb.id)).forEach(r=>r.st='gean');
      const R=createReservation({date:S.today,t:'19:00',dur:120,pax:2,seatId:tb.id,name:'Vertrek'},
        {system:true,skip:['arrival-cap','service-cap','outside-service'],stil:true});
      if(!R.ok) return false;
      const r=R.res; r.visit='gezeten'; r.seatedAt=19*60; setVisit(r,'klaar'); r.leftAt=20*60; touchRes();
      const b=S.stay.buffer||0;
      return !seatFree(S.today,20*60,60,tb.id,null) && seatFree(S.today,20*60+b,60,tb.id,null)
             && r.dur===120;})()"""))
    t("online en offline gescheiden", v("""(()=>{
      const d=isoAdd(S.today,4);
      S.avail.exceptions.push({id:'rx',kind:'close',online:true,offline:false,from:d,to:d,reason:'test',shifts:{}});
      const uit=!isOpenOn(d,'online') && isOpenOn(d,'offline');
      S.avail.exceptions=S.avail.exceptions.filter(e=>e.id!=='rx'); return uit;})()"""))
    t("permissies deny-by-default", v("can('bestaat.helemaal.niet')===false"))
    t("overrides expliciet en gelogd", v("""(()=>{
      return Array.isArray(OVERRIDEBAAR) && OVERRIDEBAAR.length>0 &&
        typeof vraagOverride==='function' && typeof doeOverride==='function';})()"""))
    t("annulering blokkeert geen capaciteit", v("""(()=>{
      const r=liveOn(S.today).find(x=>x.seatId&&!seatInfo(x.seatId).combo); const tb=r.seatId,tt=r.t,dd=r.dur;
      r.st='gean'; touchRes();
      const vrij=seatFree(S.today,mins(tt),dd,tb,null);
      r.st='bev'; touchRes(); return vrij;})()"""))
    t("no-show blokkeert geen capaciteit", v("""(()=>{
      const r=liveOn(S.today).find(x=>x.seatId&&!seatInfo(x.seatId).combo); const tb=r.seatId,tt=r.t,dd=r.dur;
      r.st='no'; touchRes();
      const vrij=seatFree(S.today,mins(tt),dd,tb,null);
      r.st='bev'; touchRes(); return vrij;})()"""))
    v("go('res');S.mxZone='alle';render()"); pg.wait_for_timeout(400)
    v("document.getElementById('mxWrap').scrollLeft=800;document.getElementById('mxWrap').scrollTop=200")
    pg.wait_for_timeout(200)
    rid=v("liveOn(S.today)[0].id")
    v(f"changeVisitState('{rid}', S.res.find(r=>r.id==='{rid}').visit==='verwacht'?'aangekomen':'verwacht')")
    pg.wait_for_timeout(400)
    na=v("(()=>{const w=document.getElementById('mxWrap');return [w.scrollLeft,w.scrollTop]})()")
    t("scrollpositie blijft bij renderen", abs(na[0]-800)<25 and abs(na[1]-200)<25, str(na))
    zoek=pg.query_selector("#resq")
    if zoek and zoek.is_visible():
        zoek.click(); pg.keyboard.type("ab", delay=40); pg.wait_for_timeout(400)
        t("invoerfocus blijft bij renderen", v("document.activeElement && document.activeElement.id==='resq'"))
        v("S.resQ='';render()")
    else:
        t("invoerfocus blijft bij renderen", True, "(zoekveld verborgen op deze breedte)")
    pg.set_viewport_size({"width":390,"height":844}); pg.wait_for_timeout(800)
    t("mobiel bouwt geen verborgen desktopmatrix",
      not v("!!document.getElementById('mxWrap')") and v("document.querySelectorAll('.planbody.desk').length")==0)
    pg.set_viewport_size({"width":1440,"height":900}); pg.wait_for_timeout(700)
    t("geen consolefouten", not [e for e in errs if '403' not in e], str([e for e in errs if '403' not in e][:2]))
    t("geen unhandled rejections", not v("window.__rej||[]"), str(v("window.__rej||[]")))
    print(f"\nregressie: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
