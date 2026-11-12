"""Voegt Google Reservations (FEAT-009) toe aan het prototype met FEAT-003 t/m FEAT-008.

Gebruik: python3 patch_google.py <bron.html> <doel.html>   (bron = uitvoer van patch_pos.py)
Elke vervanging moet precies het verwachte aantal keren voorkomen; anders stopt het script.
"""
import sys, os

HIER = os.path.dirname(os.path.abspath(__file__))
bron, doel = sys.argv[1], sys.argv[2]
s = open(bron, encoding="utf-8").read()
JS = open(os.path.join(HIER, "src", "google.js"), encoding="utf-8").read()
CSS = open(os.path.join(HIER, "src", "google.css"), encoding="utf-8").read()

def rep(oud, nieuw, n=1):
    global s
    c = s.count(oud)
    if c != n:
        sys.exit(f"anker {n}x verwacht, {c}x gevonden:\n{oud[:220]}")
    s = s.replace(oud, nieuw)

rep("</style>\n</head>", CSS + "</style>\n</head>")
rep("""  gift:'<rect x="3" y="8" width="18" height="4" rx="1"/>""",
    """  warn:'<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.01"/>',
  lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  gift:'<rect x="3" y="8" width="18" height="4" rx="1"/>""")

# ---- de Google-kaart bij Integraties: de oude schakelaar 'Verbonden' zei iets wat niet waar was ----
rep("""    {id:'i1',name:'Google Reserveren',desc:'Gasten boeken rechtstreeks vanuit Google Zoeken en Maps.',on:true,lg:'G',c:'#4285F4',tag:'Gratis'},""",
    """    {id:'i1',name:'Google Reservations',desc:'Ontvang rechtstreeks reserveringen via Google Search en Google Maps.',on:false,lg:'G',c:'#4285F4',tag:'Gratis'},""")
rep("""    <div class="card flush">${S.intg.map(i=>`<div class="intg">""",
    """    <div class="card flush">${S.intg.map(i=> i.id==='i1' ? gIntgKaart(i) : `<div class="intg">""")
anker_zij = s[s.index("""      <div class="card"><h3>Google Reserveren</h3>"""):]
anker_zij = anker_zij[:anker_zij.index("</div>\n      </div>") + len("</div>\n      </div>")]
rep(anker_zij, "      ${gIntgZij()}")

# ---- navigatie: de Google-pagina hoort onder Integraties ----
rep("staff:'adm.staff', intg:'set.intg',", "staff:'adm.staff', intg:'set.intg', google:'set.intg',")
rep("const inSettings = k => SETKEYS.includes(k);", "const inSettings = k => SETKEYS.includes(k) || k === 'google';")
rep("""class="gnav-item ${S.nav===k?'on':''}" """, """class="gnav-item ${navAan(k)?'on':''}" """)
rep("""aria-current="${S.nav===k?'page':'false'}">""", """aria-current="${navAan(k)?'page':'false'}">""")

# ---- toestand ----
rep("""  posVerwerkt:{},\n  vdNieuw:null,\n""", """  posVerwerkt:{},
  vdNieuw:null,

  /* Google Reservations (FEAT-009): één reserveringslink per vestiging; de rest
     wordt afgeleid uit wat er echt gebeurt (boekingen, controles, uploads) */
  google:{slug:'tatsu-haarlem-1', locatieId:null, linkToegevoegd:null, beheer:'actief', bereik:null,
          locatie:{naam:'Tatsu Haarlem 1', adres:'Grote Houtstraat 42', plaats:'Haarlem', tel:'023 531 7720', placeId:''},
          partner:{aangemeld:false}, runs:[], fouten:[], conversies:[], verwerkt:{}, log:[],
          boekingen:{}, e2eTokens:{}, rtu:[], toon:null, console:{}},
  googleTab:'overzicht',
  publiek:null,
""")

# ---- publieke reserveringspagina: alleen de widget, zonder werkplek eromheen ----
rep("""function render(){\n  const bewaard = bewaarUI();""", """function render(){\n  if (S.publiek){ gRenderPubliek(); return; }\n  const bewaard = bewaarUI();""")

# ---- widget: de herkomst gaat mee met de boeking; opnieuw versturen boekt niet dubbel ----
rep("""    name:(bestaand ? bestaand.name : g.naam.trim()), src:'widget',""",
    """    name:(bestaand ? bestaand.name : g.naam.trim()), src:(g.bron && g.bron.kanaal ? 'google' : 'widget'), google:gBronOpslag(g.bron),""")
rep("""  }, {system:true, channel:'online', actie:'Geboekt via de widget', stil:true});""",
    """  }, {system:true, channel:'online', actie:(g.bron && g.bron.kanaal ? gBoekActie(g.bron) : 'Geboekt via de widget'), stil:true, requestId:g.verzoekId || undefined});""")

# ---- reserveringseditor: waar de boeking vandaan kwam ----
rep("""          <button type="button" class="chip ${r.src===k?'on':''}" onclick="resSet('${r.id}','src','${k}')">${SRC[k]}</button>`).join('')}</div>
      </div>
    </div>""", """          <button type="button" class="chip ${r.src===k?'on':''}" onclick="resSet('${r.id}','src','${k}')">${SRC[k]}</button>`).join('')}</div>
        ${r.google && gKanaalVan(r) && gKanaalVan(r) !== 'handmatig' ? `<span class="hint" data-g-herkomst="1">Binnengekomen via ${esc(gHerkomstTekst(r))}${r.google.bookingId ? ' · Google-boeking ' + esc(r.google.bookingId) : ''}.</span>` : ''}
      </div>
    </div>""")

# ---- rapportage: Google als kanaal ----
rep("""  ${typeRapport(venster)}\n  <div class="card"><h3 class="t-h3">Waar je boekingen vandaan komen</h3>""",
    """  ${typeRapport(venster)}\n  ${gRapport(venster)}\n  <div class="card"><h3 class="t-h3">Waar je boekingen vandaan komen</h3>""")
rep("""        <div class="linkrow"><span class="tx"><b>Google Reserveren uitbreiden</b><span>Nu ${Math.round((K.bronnen.google||0)/(K.res||1)*100)}% van je boekingen.</span></span>
          <button type="button" class="btn-secondary" onclick="go('intg')">Bekijken</button></div>""",
    """        <div class="linkrow"><span class="tx"><b>Google Reservations</b><span>Nu ${Math.round((K.bronnen.google||0)/(K.res||1)*100)}% van je boekingen.</span></span>
          <button type="button" class="btn-secondary" onclick="go('google')">Bekijken</button></div>""")

# ---- kassa (FEAT-008): herkomst Google zichtbaar, zonder het token ----
rep("""src:r.src, voordelen:voordelenVan(r), fp:posFp(r), wacht:0};""",
    """src:r.src, google:r.google ? {kanaal:r.google.kanaal, test:!!r.google.test} : null, voordelen:voordelenVan(r), fp:posFp(r), wacht:0};""")
rep("""  return `<div><h2>${esc(c.name)}</h2><p class="meta">${esc(gDateLbl(c.date))} · ${esc(c.t)} · ${c.pax} pers. · ${c.seatId ? esc(seatNaam(c.seatId)) : 'nog geen tafel'}</p>""",
    """  return `<div><h2>${esc(c.name)}</h2><p class="meta">${esc(gDateLbl(c.date))} · ${esc(c.t)} · ${c.pax} pers. · ${c.seatId ? esc(seatNaam(c.seatId)) : 'nog geen tafel'}</p>
      ${gPosHerkomst(c) ? `<p class="meta pos-herkomst">Herkomst: ${esc(gPosHerkomst(c))}</p>` : ''}""")
rep("""      <p class="meta">${c ? `${c.pax} pers. · gereserveerd ${esc(c.t)}${typeVan(c.typeId) ? ' · ' + esc(typeNaam(c.typeId)) : ''}` : 'Zonder reservering'} · open sinds ${esc(o.geopend)}</p></div>""",
    """      <p class="meta">${c ? `${c.pax} pers. · gereserveerd ${esc(c.t)}${typeVan(c.typeId) ? ' · ' + esc(typeNaam(c.typeId)) : ''}${gPosHerkomst(c) ? ' · via ' + esc(gPosHerkomst(c)) : ''}` : 'Zonder reservering'} · open sinds ${esc(o.geopend)}</p></div>""")

# ---- klikdelegatie ----
rep("""  pos:       el => posKlik(el.dataset),\n  vd:        el => vdKlik(el.dataset)\n};""",
    """  pos:       el => posKlik(el.dataset),
  vd:        el => vdKlik(el.dataset),
  google:    el => gKlik(el.dataset)\n};""")

# ---- code; daarna: publieke pagina of werkplek die als server boekingen aanneemt ----
rep("""/* ---------- aansluiting op Guestit-login (alleen in de Netlify-versie) ----------""",
    JS + """
function navAan(k){ return S.nav === k || (k === 'intg' && S.nav === 'google'); }
S.publiek = gPubliekStart();
if (!S.publiek) gServerAanmelden();

/* ---------- aansluiting op Guestit-login (alleen in de Netlify-versie) ----------""")

open(doel, "w", encoding="utf-8").write(s)
