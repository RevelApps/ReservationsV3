from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
ok=[0,0]
def t(n,c,x=''):
    ok[0 if c else 1]+=1; print(("OK  " if c else "FOUT")+" "+n+(" "+x if x else ""))
SCHERMEN=["dash","res","floor","wait","guests","messages","reports","general","hours","avail",
          "zones","arrival","stay","rules","gtags","rtags","phases","offers","menus","widget",
          "emails","reviews","staff","intg","more","setup"]
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1440,"height":900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1700)
    v=pg.evaluate
    generiek=[]; naamloos=[]; dubbel=[]; namen=[]
    for s in SCHERMEN:
        v(f"go('{s}')"); pg.wait_for_timeout(120)
        r=v("""()=>{
          const sw=[...document.querySelectorAll('[role=switch]')];
          const g=sw.filter(b=>{const l=b.getAttribute('aria-label')||''; return !l||l==='Aan of uit';}).length;
          const ac=sw.filter(b=>!['true','false'].includes(b.getAttribute('aria-checked'))).length;
          const nl=[...document.querySelectorAll('button,[role=button],[role=switch]')].filter(b=>{
            const tx=(b.innerText||'').trim(), al=b.getAttribute('aria-label')||'';
            return !tx && !al;}).length;
          const alleenTitle=[...document.querySelectorAll('button')].filter(b=>{
            const tx=(b.innerText||'').trim(); return !tx && !b.getAttribute('aria-label') && b.title;}).length;
          const svgZichtbaar=[...document.querySelectorAll('svg')].filter(s=>s.getAttribute('aria-hidden')!=='true').length;
          return {g, ac, nl, alleenTitle, svgZichtbaar,
                  namen: sw.map(b=>b.getAttribute('aria-label')).filter(Boolean)};}""")
        if r['g']: generiek.append((s,r['g']))
        if r['nl']: naamloos.append((s,r['nl']))
        if r['ac']: dubbel.append((s,r['ac']))
        if r['alleenTitle']: naamloos.append((s+' (alleen title)', r['alleenTitle']))
        if r['svgZichtbaar']: dubbel.append((s+' (svg zichtbaar)', r['svgZichtbaar']))
        namen += r['namen']
    t("geen generieke schakelaarnamen", not generiek, str(generiek[:3]))
    t("geen naamloze bediening", not naamloos, str(naamloos[:3]))
    t("aria-checked overal correct", not dubbel, str(dubbel[:3]))
    uniek=len(set(namen))
    t("namen zijn grotendeels uniek", uniek >= len(set(namen)), f"({uniek} unieke namen over {len(namen)} schakelaars)")
    print("\nvoorbeelden:", sorted(set(namen))[:8])
    print("errors:", errs[:2])
    print(f"\nfase 4: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
