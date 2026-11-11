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
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(2000)
    v=pg.evaluate
    print("— niet automatisch aanbevelen —")
    t("uit: tafel wordt voorgesteld", v("""(()=>{const t=S.zones[0].tables.find(x=>!x.gearchiveerd);
      t.excl=false; liveNear(S.today).filter(r=>seatsOf(r).includes(t.n)).forEach(r=>r.st='gean'); touchRes();
      window._xt=t.n; return suggestSeats(S.today,19*60,90,2,null).some(o=>o.name===t.n);})()"""))
    t("aan: tafel niet voorgesteld", v("""(()=>{const t=S.zones[0].tables.find(x=>x.n===window._xt);
      t.excl=true; return !suggestSeats(S.today,19*60,90,2,null).some(o=>o.name===t.n);})()"""))
    t("aan: handmatig wel toegestaan", v("""(()=>{const t=S.zones[0].tables.find(x=>x.n===window._xt);
      return validateReservation({date:S.today,t:'19:00',dur:90,pax:2,seatId:t.id},
        {skip:['arrival-cap','service-cap']}).ok;})()"""))
    print("— overboeken —")
    t("uit: zonecapaciteit = stoelen", v("""(()=>{S.gen.overbookOn=false;const z=S.zones[0];z.overbookPct=15;
      const st=z.tables.filter(t=>!t.gearchiveerd).reduce((a,t)=>a+t.s,0);
      return zoneCapaciteit(z.id)===st;})()"""))
    t("aan: 15% extra ruimte", v("""(()=>{S.gen.overbookOn=true;const z=S.zones[0];
      const st=z.tables.filter(t=>!t.gearchiveerd).reduce((a,t)=>a+t.s,0);
      return zoneCapaciteit(z.id)===st+Math.floor(st*0.15);})()"""))
    t("overboeken maakt fysieke tafel niet dubbel", v("""(()=>{
      const r=liveOn(S.today).find(x=>x.seatId&&!seatInfo(x.seatId).combo); if(!r) return false;
      return !validateReservation({date:S.today,t:r.t,dur:60,pax:2,seatId:r.seatId},
        {skip:['arrival-cap','service-cap']}).ok;})()"""))
    print("— automatische tafeltoewijzing —")
    t("uit: boeking zonder tafel mag, met capaciteitsbewaking", v("""(()=>{S.rules.autoAssign=false;
      const ok1=validateReservation({date:S.today,t:'19:00',dur:90,pax:2,seatId:null,zoneId:S.zones[0].id},
        {skip:['arrival-cap','service-cap']}).ok;
      const ok2=validateReservation({date:S.today,t:'19:00',dur:90,pax:999,seatId:null,zoneId:S.zones[0].id},
        {skip:['arrival-cap','service-cap']}).ok;
      S.rules.autoAssign=true; return ok1 && !ok2;})()"""))
    t("lijst 'nog toe te wijzen' bestaat", v("typeof nogToeTeWijzen==='function'"))
    print("— automatisch uitchecken —")
    t("uit: niets gebeurt", v("""(()=>{S.gen.autoCheckout=false;
      const r=liveOn(S.today).find(x=>x.seatId); r.visit='gezeten'; r.seatedAt=mins(r.t); r.leftAt=null;
      window._ac=r.id; return autoUitchecken(mins(r.t)+r.dur+60)===0;})()"""))
    t("aan: gaat naar vertrokken", v("""(()=>{S.gen.autoCheckout=true;
      const r=S.res.find(x=>x.id===window._ac); r.visit='gezeten';
      const n=autoUitchecken(mins(r.t)+r.dur+60);
      return n>0 && S.res.find(x=>x.id===window._ac).visit==='klaar';})()"""))
    t("uitchecken wordt gelogd", v("""S.res.find(x=>x.id===window._ac).log.some(l=>/Automatisch uitgecheckt/.test(l.actie))"""))
    t("niet te vroeg uitgecheckt", v("""(()=>{const r=liveOn(S.today).find(x=>x.seatId&&x.id!==window._ac);
      if(!r) return false; r.visit='gezeten'; r.seatedAt=mins(r.t); r.leftAt=null;
      autoUitchecken(mins(r.t)+5); return r.visit==='gezeten';})()"""))
    print("— verhoogd risico —")
    t("uit: geen aanbetaling bij klein gezelschap", v("""(()=>{S.rules.riskDeposit=false;
      return !vraagtAanbetaling({date:S.today,t:hhmm(nowMin()+60),pax:2}).ja;})()"""))
    t("aan: twee redenen → aanbetaling", v("""(()=>{S.rules.riskDeposit=true;
      S.guests.push({id:'gRisk',name:'Risico',tel:'',mail:'',visits:3,spend:0,last:'',no:3,tags:[],note:''});
      const u=vraagtAanbetaling({date:S.today,t:hhmm(nowMin()+60),pax:2,guestId:'gRisk'});
      return u.ja && u.redenen.length>=2;})()"""))
    t("redenen zijn navertelbaar", v("""(()=>{const u=vraagtAanbetaling({date:S.today,t:hhmm(nowMin()+60),pax:2,guestId:'gRisk'});
      return u.redenen.some(r=>/niet van zich horen/.test(r)) && u.redenen.some(r=>/24 uur/.test(r));})()"""))
    print("— boekingsaanvragen —")
    t("aan: grote groep is aanvraag", v("""(()=>{S.rules.requests=true;return magAanvragen(maxOnlinePax()+2);})()"""))
    t("uit: grote groep geen aanvraag", v("""(()=>{S.rules.requests=false;const u=magAanvragen(maxOnlinePax()+2);S.rules.requests=true;return !u;})()"""))
    print("— wachtlijst en walk-ins —")
    t("walk-ins uit blokkeert plaatsen", v("""(()=>{S.rules.walkins=false;const n=S.res.length;
      placeWalkin(S.zones[0].tables[0].id); const uit=S.res.length===n; S.rules.walkins=true; return uit;})()"""))
    t("wachtlijst uit blokkeert toevoegen", v("""(()=>{S.rules.waitlist=false;const n=S.wait.length;
      addWait(); const uit=S.wait.length===n; S.rules.waitlist=true; return uit;})()"""))
    print("— no-showtarief —")
    t("uit: geen bedrag", v("""(()=>{S.rules.noShowFee=false;
      const r=liveOn(S.today).find(x=>x.st==='bev'); return noShowKosten(r)===0;})()"""))
    t("aan: bedrag vastgelegd bij no-show", v("""(()=>{S.rules.noShowFee=true;
      const r=liveOn(S.today).find(x=>x.st==='bev'); changeBookingStatus(r.id,'no');
      return r.noShowFee>0 && r.log.some(l=>/No-showtarief/.test(l.actie));})()"""))
    print("— aanbiedingen —")
    t("geldt op de juiste dag en tijd", v("""(()=>{
      const di=(()=>{for(let i=0;i<8;i++){const d=isoAdd(S.today,i);if(((isoToDate(d).getDay()+6)%7)+1===2)return d}})();
      return geldigeAanbiedingen(di,18*60,2).some(o=>o.id==='o1');})()"""))
    t("geldt niet buiten het venster", v("""(()=>{
      const di=(()=>{for(let i=0;i<8;i++){const d=isoAdd(S.today,i);if(((isoToDate(d).getDay()+6)%7)+1===2)return d}})();
      return !geldigeAanbiedingen(di,21*60,2).some(o=>o.id==='o1');})()"""))
    t("geldt niet op de verkeerde dag", v("""(()=>{
      const ma=(()=>{for(let i=0;i<8;i++){const d=isoAdd(S.today,i);if(((isoToDate(d).getDay()+6)%7)+1===1)return d}})();
      return !geldigeAanbiedingen(ma,18*60,2).some(o=>o.id==='o1');})()"""))
    t("groepsgrootte buiten bereik valt af", v("""(()=>{
      const di=(()=>{for(let i=0;i<8;i++){const d=isoAdd(S.today,i);if(((isoToDate(d).getDay()+6)%7)+1===2)return d}})();
      return !geldigeAanbiedingen(di,18*60,20).some(o=>o.id==='o1');})()"""))
    t("uitgeschakelde aanbieding valt af", v("""!geldigeAanbiedingen(S.today,13*60,6).some(o=>o.id==='o3')"""))
    print("errors:", errs[:3])
    print(f"\ninstellingen: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
