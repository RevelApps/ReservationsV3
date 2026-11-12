from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1440,"height":900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1400)
    v=pg.evaluate
    bad=[]
    for s in ["dash","res","assign","floor","wait","guests","messages","reports","general","hours","avail","zones","stay","rules","gtags","rtags","phases","offers","menus","widget","emails","staff","intg","more","setup","arrival","reviews"]:
        v(f"go('{s}')"); pg.wait_for_timeout(90)
        r=v("""()=>{const leeg=[...document.querySelectorAll('button,[role=button]')].filter(b=>{
          const t=(b.innerText||'').trim(), al=b.getAttribute('aria-label')||'', ti=b.title||'';
          return !t && !al && !ti;}).length;
          const sluitFout=[...document.querySelectorAll('[aria-label="Sluiten"]')].filter(b=>/chev/.test(b.innerHTML)&&/dayOffset/.test(b.getAttribute('onclick')||'')).length;
          const geenType=[...document.querySelectorAll('button:not([type])')].length;
          return [leeg,sluitFout,geenType];}""")
        if any(r): bad.append((s,r))
        print(("FOUT" if any(r) else "OK  ")+f" scherm {s}: zonder naam={r[0]}, verkeerde sluitknop={r[1]}, zonder type={r[2]}")
    v("go('res');S.mxZone='alle';render()"); pg.wait_for_timeout(300)
    print("focusbare elementen in matrix:", v("document.querySelectorAll('#mxWrap button,#mxWrap [tabindex]:not([tabindex=\"-1\"]),#mxWrap a,#mxWrap input').length"))
    print("dagknoppen:", v("[...document.querySelectorAll('.datenav .icbtn')].map(b=>b.getAttribute('aria-label'))"))
    print("datumkiezer:", v("!!document.querySelector('.datepick input[type=date]') || !!document.querySelector('.datebox')"))
    print(("FOUT" if errs else "OK  ")+" geen JavaScript-fouten", errs or "")
    b.close()
print(f"a11y: {27-len(bad)+(0 if errs else 1)}/28")
sys.exit(1 if bad or errs else 0)
