"""Voegt de koppeling Guestit Kassa × Reserveringen (FEAT-008) toe aan het prototype met FEAT-003 t/m FEAT-007.

Gebruik: python3 patch_pos.py <bron.html> <doel.html>   (bron = uitvoer van patch_bx.py)
Elke vervanging moet precies het verwachte aantal keren voorkomen; anders stopt het script.
De wijzigingen aan FEAT-007 zelf (beloning als gebruik vastleggen, korting, kassagroep)
staan in src/experiences.js en komen al mee met patch_bx.py.
"""
import sys, os

HIER = os.path.dirname(os.path.abspath(__file__))
bron, doel = sys.argv[1], sys.argv[2]
s = open(bron, encoding="utf-8").read()
JS = open(os.path.join(HIER, "src", "pos.js"), encoding="utf-8").read()
CSS = open(os.path.join(HIER, "src", "pos.css"), encoding="utf-8").read()

def rep(oud, nieuw, n=1):
    global s
    c = s.count(oud)
    if c != n:
        sys.exit(f"anker {n}x verwacht, {c}x gevonden:\n{oud[:220]}")
    s = s.replace(oud, nieuw)

rep("</style>\n</head>", CSS + "</style>\n</head>")
rep("""  gift:'<rect x="3" y="8" width="18" height="4" rx="1"/>""",
    """  wifi:'<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0"/><circle cx="12" cy="19.5" r="1"/>',
  wifioff:'<path d="M3 3l18 18M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 5-3.3M10.7 5.1A15 15 0 0 1 22 9M5 12.5a10 10 0 0 1 4-2.4M14.8 10.3A10 10 0 0 1 19 12.5"/><circle cx="12" cy="19.5" r="1"/>',
  sync:'<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"/>',
  split:'<path d="M12 3v18M5 7l-3 3 3 3M19 7l3 3-3 3M2 10h7M15 10h7"/>',
  gift:'<rect x="3" y="8" width="18" height="4" rx="1"/>""")

# ---- navigatie: Kassa alleen als Guestit Kassa gekoppeld is ----
rep("""  ['floor','layout','Tafeloverzicht'],\n""", """  ['floor','layout','Tafeloverzicht'],\n  ['pos','pos','Kassa'],\n""")
rep("dash:'res.view', res:'res.view', assign:'res.view', floor:'res.view',", "dash:'res.view', res:'res.view', assign:'res.view', floor:'res.view', pos:'res.view',")
rep("function canNav(k){ const p = NAVPERM[k]; return p ? can(p) : false; }",
    "function canNav(k){ if (k === 'pos' && !posAan()) return false; const p = NAVPERM[k]; return p ? can(p) : false; }")

# ---- toestand ----
rep("""  bxStats:{},\n""", """  bxStats:{},

  /* Guestit Kassa (FEAT-008): de lokale kopie en de wachtrij van de kassa, en de
     verwerkte sleutels aan de reserveringskant (idempotent, precies één keer) */
  pos:{net:true, stand:null, standDag:null, cache:{}, seq:0, evSeq:0, outbox:[], verzonden:[], conflicten:[], events:[], orders:[], extra:[],
       scherm:'tafels', zone:null, paneel:null, sel:null, resDatum:null, resQ:'', resFilter:'alle', nieuw:null, wijzig:null, kiesTafel:null,
       annuleer:null, order:null, cat:'welkom', splits:null, verplaats:false, vorm:'kassa', hhTab:'bon', rapport:null, walkPax:2},
  posVerwerkt:{},
  vdNieuw:null,
""")

# ---- reserveringseditor: afspraken en voordelen onder de Booking Experience ----
rep("""    ${bxSectie(r)}""", """    ${bxSectie(r)}
    ${voordelenSectie(r)}""")

# ---- bron "Kassa" alleen tonen bij een reservering die uit de kassa komt ----
rep("""        <div class="statusrow">${Object.keys(SRC).map(k=>`""",
    """        <div class="statusrow">${Object.keys(SRC).filter(k=>k!=='pos'||r.src==='pos').map(k=>`""")

# ---- klikdelegatie ----
rep("""  bxZet:     el => bxZetActie(el.dataset.bx, el.dataset.veld, el.dataset.waarde)\n};""",
    """  bxZet:     el => bxZetActie(el.dataset.bx, el.dataset.veld, el.dataset.waarde),
  pos:       el => posKlik(el.dataset),
  vd:        el => vdKlik(el.dataset)\n};""")

# ---- code ----
rep("""/* ---------- aansluiting op Guestit-login (alleen in de Netlify-versie) ----------""",
    JS + "\n/* ---------- aansluiting op Guestit-login (alleen in de Netlify-versie) ----------")

open(doel, "w", encoding="utf-8").write(s)
print("ok:", doel, len(s), "tekens")
