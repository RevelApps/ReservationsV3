from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+str(x) if x!='' else ""))
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(); errs=[]
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(2000)
    v=pg.evaluate
    print("— migratie: combinaties en zones —")
    t("seed-combinaties gemigreerd naar het canonieke model",
      v("S.combos.every(c=>Object.keys(c).sort().join()==='id,min,name,online,prio,s,tableIds,zoneId')"))
    c = v("""(()=>{const c={id:'cx',name:'Oud',zone:'z1',tables:['T5','T6'],min:1,s:8,prio:4,online:true};
      migreerCombo(c); return c;})()""")
    t("oude combinatie: zone → zoneId, tables → tableIds, oude velden weg",
      c.get("zoneId")=="z1" and len(c.get("tableIds",[]))==2 and "zone" not in c and "tables" not in c, c)
    z = v("""(()=>{const a={id:'za',name:'A',tables:[],overbook:true}, b={id:'zb',name:'B',tables:[],overbook:false}, c={id:'zc',name:'C',tables:[],overbookPct:55};
      S.zones.push(a,b,c); migreerNaarIds(); const uit=[a,b,c].map(z=>[z.overbookPct,'overbook' in z]);
      S.zones=S.zones.filter(z=>!['za','zb','zc'].includes(z.id)); return uit;})()""")
    t("zone.overbook:true → 15%, false → 0%, beide zonder oud veld", z[0]==[15,False] and z[1]==[0,False], z)
    t("ongeldig percentage bij migratie (55) wordt 0, niet stil afgekapt tot 30", z[2][0]==0, z[2])
    print("— toewijzen faalt atomair —")
    r = v("""(()=>{const d=isoAdd(S.today,3);
      const x=createReservation({date:d,t:'19:00',dur:105,pax:2,seatId:null,zoneId:'z1',name:'Atoom',src:'telefoon'},{system:true,stil:true,skip:['arrival-cap','service-cap']});
      const bez=S.res.find(q=>q.date===d&&isLive(q)&&q.seatId&&overlaps(q,x.res));
      let tafel=bez?bez.seatId:null;
      if(!tafel){const t=S.zones[0].tables.find(t=>t.s>=2);
        createReservation({date:d,t:'19:00',dur:105,pax:2,seatId:t.id,name:'Bezet',src:'telefoon'},{system:true,stil:true,skip:['arrival-cap','service-cap']}); tafel=t.id;}
      const voor=JSON.stringify(x.res);
      const u=updateReservation(x.res.id,{seatId:tafel},{toast:false,stil:true});
      return {ok:u.ok, code:(u.errors||[{}])[0].code, gelijk:JSON.stringify(x.res)===voor, zone:x.res.zoneId};})()""")
    t("conflicterende tafel geweigerd met 'overlap'", r["ok"] is False and r["code"]=="overlap", r)
    t("reservering, zone en audit volledig intact", r["gelijk"] and r["zone"]=="z1")
    print("— tokens —")
    tok = v("Array.from({length:200},()=>nieuwToken())")
    t("200 tokens: allemaal 128 bits hex en uniek", all(len(x)==32 for x in tok) and len(set(tok))==200)
    t("alle online seedreserveringen hebben een token, andere niet",
      v("S.res.filter(r=>ONLINE_BRON.includes(r.src)).every(r=>/^[0-9a-f]{32}$/.test(r.token)) && S.res.filter(r=>!ONLINE_BRON.includes(r.src)).every(r=>!r.token)"))
    t("resOpToken weigert geen-hex en lege waarden", v("resOpToken('')===null && resOpToken('abc')===null && resOpToken(\"' OR 1=1\")===null"))
    print("— grens van de gratis annuleringstermijn —")
    g = v("""(()=>{const nu=nuAbs(); const u=S.rules.cancelHrs*60;
      const mk=off=>({st:'bev',visit:'verwacht',date:S.today,t:hhmm(((nu+u+off)%1440+1440)%1440),__:0});
      const st=off=>{const r=mk(off); r.date=isoAdd(S.today,Math.floor((nu+u+off)/1440)); return gastBeheerStatus(r);};
      return [st(0).kan, st(-1).kan, st(-1).reden, st(600).kan];})()""")
    t("exact op de grens: mag; één minuut erna: termijn; ruim ervoor: mag", g==[True, False, "termijn", True], g)
    t("geen JavaScript-fouten", not errs, errs[:2])
    b.close()
print(f"ronde9: {ok[0]}/{ok[0]+ok[1]}")
import sys; sys.exit(1 if ok[1] else 0)
