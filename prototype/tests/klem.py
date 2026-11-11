from playwright.sync_api import sync_playwright
import klok  # vaste browserklok, zie klok.py
import os, sys
from gpad import HTML, PAD
with sync_playwright() as p:
    b=p.chromium.launch(); slecht=[]
    for w in (1920,1800,1700,1660,1600,1500,1440,1366,1280,1180,1024,900,768,390):
        pg=b.new_page(viewport={"width":w,"height":900})
        pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1300)
        pg.evaluate("go('res');S.resView='matrix';render()"); pg.wait_for_timeout(220)
        r=pg.evaluate("""()=>{const res=[];
          document.querySelectorAll('.planhead,.ph-mid,.ph-right,.ph-left').forEach(c=>{
            const cr=c.getBoundingClientRect();
            c.querySelectorAll(':scope > button,:scope > label,:scope > .srch,:scope > span > button').forEach(e=>{
              const b=e.getBoundingClientRect();
              if(b.width<=0) return;
              /* in een schuifbare groep is niets onbereikbaar */
              if(e.parentElement && e.parentElement.scrollWidth > e.parentElement.clientWidth + 1) return;
              if(b.right>cr.right+1||b.left<cr.left-1)
                res.push((e.innerText||e.className).trim().slice(0,16));});});
          // overlap tussen midden en rechts
          const m=document.querySelector('.ph-mid').getBoundingClientRect();
          const rr=document.querySelector('.ph-right').getBoundingClientRect();
          /* alleen een probleem als beide op dezelfde regel staan */
          const zelfdeRegel = Math.abs(m.top - rr.top) < 8;
          const overlap = zelfdeRegel && m.right > rr.left + 1;
          return {afg:[...new Set(res)], overlap, h:Math.round(document.querySelector('.planhead').getBoundingClientRect().height)};}""")
        ok = not r['afg'] and not r['overlap']
        if not ok: slecht.append((w,r))
        print(f"{'OK  ' if ok else 'FOUT'} breedte {w}: hoogte={r['h']} afgesneden={r['afg'] or '-'} overlap={r['overlap']}")
        pg.close()
    b.close()
    print(f"klem: {14-len(slecht)}/14")
    sys.exit(1 if slecht else 0)
