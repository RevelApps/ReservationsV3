import sys, time, json
from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
out={}
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1440,"height":900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    t0=time.time(); pg.goto(HTML, wait_until="domcontentloaded")
    pg.wait_for_selector(".gnav-item", timeout=20000)
    out['eerste_render_ms']=round((time.time()-t0)*1000)
    v=pg.evaluate
    t=time.time(); v("go('res');S.mxZone='alle';render()"); pg.wait_for_timeout(50)
    out['naar_res_ms']=round((time.time()-t)*1000)
    out['dom_totaal']=v("document.querySelectorAll('*').length")
    out['matrix_interactief']=v("document.querySelectorAll('.mx-wrap button,.mx-wrap [tabindex]').length")
    out['matrix_dom']=v("(()=>{const w=document.querySelector('.mx-wrap');return w?w.querySelectorAll('*').length:0})()")
    out['matrix_html_kb']=v("(()=>{const w=document.querySelector('.mx-wrap');return w?Math.round(w.innerHTML.length/1024):0})()")
    rid=v("liveOn(S.today)[0].id")
    t=time.time(); v(f"openRes('{rid}')"); pg.wait_for_timeout(50)
    out['open_res_ms']=round((time.time()-t)*1000)
    v("closeSlide()"); pg.wait_for_timeout(60)
    t=time.time(); v(f"markVisit('{rid}','aangekomen')"); pg.wait_for_timeout(50)
    out['status_ms']=round((time.time()-t)*1000)
    v("S.gen.offlineSlot=5;render()"); pg.wait_for_timeout(200)
    out['5min_interactief']=v("document.querySelectorAll('.mx-wrap button,.mx-wrap [tabindex]').length")
    out['5min_dom']=v("(()=>{const w=document.querySelector('.mx-wrap');return w?w.querySelectorAll('*').length:0})()")
    t=time.time(); v("render()"); pg.wait_for_timeout(30)
    out['5min_render_ms']=round((time.time()-t)*1000)
    v("S.gen.offlineSlot=15;render()")
    pg2=b.new_page(viewport={"width":390,"height":844})
    pg2.goto(HTML, wait_until="domcontentloaded"); pg2.wait_for_timeout(1500)
    pg2.evaluate("go('res');render()"); pg2.wait_for_timeout(300)
    out['mobiel_verborgen_matrix']=pg2.evaluate("document.querySelectorAll('.planbody.desk .mx-blk,.planbody.desk button').length")
    out['errors']=errs[:2]
    b.close()
print(json.dumps(out, indent=1))
