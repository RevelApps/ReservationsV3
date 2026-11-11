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
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1900)
    v=pg.evaluate
    # gecontroleerde dataset: alles wissen en handmatig narekenbare set plaatsen
    v("""(()=>{
      S.res.length=0; touchRes();
      const tb=S.zones[0].tables.slice(0,3);
      const mk=(id,t,dur,pax,st,visit,extra)=>Object.assign({id,date:S.today,t,dur,pax,
        seatId:tb[0].id, name:'Test '+id, st, src:'widget', tel:'',mail:'',note:'',
        arr:'geen',tags:[],visit,ph:null,log:[]}, extra||{});
      /* 5 boekingen in het verleden (12:00), 2 in de toekomst (23:30) */
      S.res.push(mk('a','12:00',120,2,'bev','klaar',{seatedAt:12*60,leftAt:13*60,guestId:'g1'}));      // 60 min gemeten
      S.res.push(mk('b','12:00',120,4,'bev','klaar',{seatedAt:12*60,leftAt:14*60,seatId:tb[1].id,guestId:'g1'})); // 120
      S.res.push(mk('c','12:00',120,3,'no','verwacht',{seatId:tb[2].id}));
      S.res.push(mk('d','12:00',120,2,'gean','verwacht'));
      S.res.push(mk('e','12:00',120,5,'bev','gezeten',{seatedAt:12*60,guestId:'g2'}));
      S.res.push(mk('f','23:30',120,2,'bev','verwacht'));   // toekomst
      S.res.push(mk('g','23:30',120,2,'bev','verwacht'));   // toekomst
      touchRes();})()""")
    pg.wait_for_timeout(300)
    K=v("JSON.stringify(kpis(1))")
    import json; K=json.loads(K)
    print("  ", {k:K[k] for k in ('gasten','res','geboekt','noAantal','noNoemer','geanAantal','geanNoemer','zit','zitBron','zitGemeten','herhaal','herhaalNoemer')})
    t("gekomen gasten telt alleen aangekomen", K['gasten']==2+4+5, f"(verwacht 11, kreeg {K['gasten']})")
    t("toekomstige boeking is geen gekomen gast", K['res']==3, f"(verwacht 3, kreeg {K['res']})")
    t("no-show noemer = afgeronde boekingen", K['noNoemer']==5, f"(verwacht 5, kreeg {K['noNoemer']})")
    t("no-showpercentage", round(K['noPct'],1)==20.0, f"(1/5 = 20%, kreeg {round(K['noPct'],1)}%)")
    t("geannuleerd over alle boekingen", K['geanNoemer']==7 and K['geanAantal']==1,
      f"(1 van 7, kreeg {K['geanAantal']} van {K['geanNoemer']})")
    t("zittijd gemeten waar mogelijk", K['zitBron']=='gemeten' and K['zit']==90,
      f"((60+120)/2 = 90, kreeg {K['zit']} {K['zitBron']})")
    t("herhaalbezoek op gast-id", round(K['herhaal'])==50 and K['herhaalNoemer']==2,
      f"(g1 tweemaal van 2 gasten = 50%, kreeg {round(K['herhaal'])}% van {K['herhaalNoemer']})")
    t("table turns per gebruikte tafel", K['turns']>0, f"({round(K['turns'],2)})")
    print("— teksten —")
    v("go('reports');S.repDagen=7;render()"); pg.wait_for_timeout(450)
    tekst=v("document.body.innerText")
    t("geen vaste conclusie over zaterdag", 'bijna een derde' not in tekst)
    t("geen vaste conclusie over 20:00", 'belast je keuken het zwaarst' not in tekst)
    # Labels staan in hoofdletters via CSS (text-transform), dus innerText geeft
    # 'GEPLANDE BEZETTING'. Vergelijk op de bronteksten van zichtbare labels.
    labels=v("""[...document.querySelectorAll('body *')].filter(e=>!e.children.length
      && e.tagName!=='SCRIPT' && e.tagName!=='STYLE' && e.offsetParent!==null)
      .map(e=>e.textContent.trim()).filter(x=>/bezetting/i.test(x))""")
    t("bezetting heet niet 'werkelijk'", 'Geplande bezetting' in labels
      and not any('erkelijke bezetting' in x for x in labels), f"(labels {labels[:3]})")
    t("noemers zichtbaar", 'afgeronde boekingen' in tekst and 'gemaakte boekingen' in tekst)
    print("errors:", errs[:2])
    print(f"\nrapportage: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
