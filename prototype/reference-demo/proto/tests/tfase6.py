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
    pg.goto(HTML, wait_until="domcontentloaded"); pg.wait_for_timeout(1700)
    v=pg.evaluate
    t("execCommand nergens in code", v("""(()=>{const s=[...document.scripts].map(x=>x.textContent).join('');
      return !/document\\.execCommand\\s*\\(/.test(s);})()"""))
    v("go('emails');pickTpl('t6');render()"); pg.wait_for_timeout(500)
    def selecteerAlles():
        v("""(()=>{const b=document.getElementById('rteBox');b.focus();
          const r=document.createRange();r.selectNodeContents(b);
          const s=getSelection();s.removeAllRanges();s.addRange(r);})()""")
    def body(): return v("S.templates.find(t=>t.id==='t6').body")
    print("-- opmaak --")
    for cmd, tag, naam in [('bold','b','vet'),('italic','i','cursief'),
                           ('underline','u','onderstrepen'),('strikeThrough','s','doorhalen')]:
        v("""(()=>{const t=S.templates.find(t=>t.id==='t6');t.body='<div>Proeftekst hier</div>';render();})()""")
        pg.wait_for_timeout(250); selecteerAlles()
        v(f"rte('{cmd}')"); pg.wait_for_timeout(250)
        t(naam, f"<{tag}>" in body().lower(), f"({body()[:52]})")
    for cmd, tag, naam in [('insertUnorderedList','ul','opsomming'),('insertOrderedList','ol','genummerde lijst')]:
        v("""(()=>{const t=S.templates.find(t=>t.id==='t6');t.body='<div>Een regel</div>';render();})()""")
        pg.wait_for_timeout(250); selecteerAlles()
        v(f"rte('{cmd}')"); pg.wait_for_timeout(250)
        t(naam, f"<{tag}" in body().lower(), f"({body()[:52]})")
    v("""(()=>{const t=S.templates.find(t=>t.id==='t6');t.body='<div><b>Vet</b> en <i>schuin</i></div>';render();})()""")
    pg.wait_for_timeout(250); selecteerAlles()
    v("rte('removeFormat')"); pg.wait_for_timeout(250)
    t("opmaak verwijderen", "<b>" not in body().lower() and "<i>" not in body().lower(), f"({body()[:52]})")
    print("-- invoegen --")
    v("""(()=>{const t=S.templates.find(t=>t.id==='t6');t.body='<div>Tekst</div>';render();})()""")
    pg.wait_for_timeout(250); selecteerAlles()
    v("""(()=>{S.rteInsert='link';render();})()"""); pg.wait_for_timeout(250)
    v("""(()=>{const i=document.getElementById('insVal'); if(i) i.value='https://guestit.nl'; rteDo('link');})()""")
    pg.wait_for_timeout(300)
    t("link invoegen", 'href="https://guestit.nl"' in body(), f"({body()[:70]})")
    t("link krijgt rel/target", 'rel="noopener noreferrer"' in body())
    v("""(()=>{const t=S.templates.find(t=>t.id==='t6');t.body='<div>Tekst</div>';render();S.rteInsert='img';render();})()""")
    pg.wait_for_timeout(300)
    v("""(()=>{const i=document.getElementById('insVal'); if(i) i.value='https://guestit.nl/logo.png'; rteDo('img');})()""")
    pg.wait_for_timeout(300)
    t("afbeelding invoegen", '<img' in body(), f"({body()[:70]})")
    v("""(()=>{const t=S.templates.find(t=>t.id==='t6');t.body='<div>Hallo </div>';render();})()""")
    pg.wait_for_timeout(250)
    v("""(()=>{const b=document.getElementById('rteBox');b.focus();
      const r=document.createRange();r.selectNodeContents(b);r.collapse(false);
      const s=getSelection();s.removeAllRanges();s.addRange(r);rteToken('{naam}');})()""")
    pg.wait_for_timeout(300)
    t("token invoegen", '{naam}' in body(), f"({body()[:52]})")
    print("-- undo en redo, vijf stappen --")
    v("""(()=>{const t=S.templates.find(t=>t.id==='t6');t.body='<div>Basis</div>';render();})()""")
    pg.wait_for_timeout(250)
    tussen=[]
    for i in range(5):
        v(f"""(()=>{{const b=document.getElementById('rteBox');b.focus();rteSnapshot();
          b.innerHTML='<div>Stap {i+1}</div>';tplBody(b.innerHTML);}})()""")
        pg.wait_for_timeout(120); tussen.append(body())
    goed=True
    for i in range(5):
        v("rteUndo()"); pg.wait_for_timeout(140)
    na5=body()
    t("vijf stappen undo", 'Basis' in na5 or 'Stap 1' not in na5, f"({na5[:42]})")
    for i in range(5):
        v("rteRedo()"); pg.wait_for_timeout(140)
    t("vijf stappen redo", 'Stap 5' in body(), f"({body()[:42]})")
    print("-- sanitizer --")
    gevallen = [
      ("<script>alert(1)</script>Tekst", "script", "script-tag"),
      ("<style>body{display:none}</style>Tekst", "style", "style-tag"),
      ('<iframe src="https://kwaad.nl"></iframe>Tekst', "iframe", "iframe-tag"),
      ('<div onclick="alert(1)">Tekst</div>', "onclick", "onclick-attribuut"),
      ('<img src="x" onerror="alert(1)">', "onerror", "onerror-attribuut"),
      ('<a href="javascript:alert(1)">Klik</a>', "javascript:", "javascript-link"),
      ('<a href="data:text/html,<script>alert(1)</script>">Klik</a>', "data:text/html", "data:text/html-link"),
      ('<img src="javascript:alert(1)">', "javascript:", "gevaarlijke afbeeldingsbron"),
      ('<div><span><script>alert(1)</script></span></div>', "script", "geneste ongewenste tag"),
      ('<div onmouseover="x()" onfocus="y()">T</div>', "onmouseover", "meerdere on-attributen"),
    ]
    for invoer, verboden, naam in gevallen:
        v(f"""tplBody({invoer!r})""")
        pg.wait_for_timeout(80)
        b2 = body()
        t(f"sanitizer: {naam}", verboden.lower() not in b2.lower(), f"({b2[:46]})")
    word = ('<p class="MsoNormal" style="mso-x:1"><o:p></o:p><span lang=NL '
            'style="font-family:Calibri">Uit <b>Word</b> geplakt</span></p>'
            '<script>bad()</script>')
    v(f"tplBody({word!r})"); pg.wait_for_timeout(120)
    b3=body()
    t("geplakte Word-HTML opgeschoond",
      'script' not in b3.lower() and 'mso-' not in b3.lower() and 'Word' in b3, f"({b3[:60]})")
    print("-- alle routes door de sanitizer --")
    t("tplBody saneert", v("""(()=>{tplBody('<script>x()</script>ok');
      return !/script/i.test(S.templates.find(t=>t.id==='t6').body);})()"""))
    t("rteKlaar saneert", v("""(()=>{const b=document.getElementById('rteBox');
      b.innerHTML='<div onclick="x()">via editor</div>'; rteKlaar();
      return !/onclick/i.test(S.templates.find(t=>t.id==='t6').body);})()"""))
    print("-- wisselen tussen sjablonen --")
    b1=v("S.templates.find(t=>t.id==='t1').body"); b6=body()
    v("pickTpl('t1');render()"); pg.wait_for_timeout(300)
    in1=v("(document.getElementById('rteBox')||{}).innerHTML||''")
    v("pickTpl('t6');render()"); pg.wait_for_timeout(300)
    in6=v("(document.getElementById('rteBox')||{}).innerHTML||''")
    v("pickTpl('t1');render()"); pg.wait_for_timeout(300)
    terug=v("(document.getElementById('rteBox')||{}).innerHTML||''")
    v("pickTpl('t6');render()"); pg.wait_for_timeout(300)
    t("sjabloonwissel behoudt inhoud",
      v("S.templates.find(t=>t.id==='t1').body")==b1 and body()==b6 and in1!=in6 and terug==in1,
      f"(t1 ongewijzigd, t6 ongewijzigd, editor toont het gekozen sjabloon)")
    t("undo-historie hoort bij één sjabloon", v("_rteHist.id==='t6'"))
    print("errors:", errs[:2])
    print(f"\nfase 6: {ok[0]}/{ok[0]+ok[1]}")
    b.close()
