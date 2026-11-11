"""Onafhankelijke zoekcontrole op de HTML, de tests en de documentatie.

Controleert de tien punten uit de opdracht voor ronde 8.1 en schrijft een
rapport naar docs/SCAN-RAPPORT.md. Elke bevinding is een regel OK of FOUT.
Gebruik: python3 scan.py [pad/naar/html]
"""
import os, re, sys, glob
from gpad import PAD
HIER = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HIER)
html = open(PAD, encoding="utf-8").read()
js = "\n".join(re.findall(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", html, re.S))
regels = js.split("\n")
ok = fout = 0; rapport = []

def t(naam, c, detail=""):
    global ok, fout
    ok += bool(c); fout += (not c)
    print(("OK  " if c else "FOUT") + " " + naam + (f" — {detail}" if detail else ""))
    rapport.append(f"| {'OK' if c else '**FOUT**'} | {naam} | {str(detail).replace('|','/')[:180]} |")

def vind(patroon, uitsluiten=None):
    uit = []
    for i, r in enumerate(regels, 1):
        if re.search(patroon, r) and not (uitsluiten and re.search(uitsluiten, r)):
            uit.append((i, r.strip()[:120]))
    return uit

# 1. oude dubbele instellingen
oud = vind(r"S\.gen\.(enquiries|offersRequired|commBox)|S\.widget\.askMarketing|S\.rules\.walkin\b|G\.(enquiries|offersRequired|commBox)\b|'askMarketing'|\bwaitComm\b", r"^\s*\['(gen|widget|rules)',|const INST_DOOD")
t("1. geen oude dubbele instellingsvelden buiten de migratietabel", not oud, oud[:3] or "0 voorkomens")
seed = js[js.index("rules:{"):js.index("widget:{")+400]
t("1b. seed bevat geen oude velden", not re.search(r"enquiries|offersRequired|commBox|askMarketing|\bwalkin:|waitComm|overbook:0|dur2", seed))

# 2. tbl als identiteit
# De vaste demoseed staat bewust in het oude formaat (tbl: naam) en gaat door
# dezelfde eenmalige migratie als bestaande data. Die letterlijke rijen tellen niet.
tbl = vind(r"\.tbl\b|\btbl\s*:", r"^\s*\{id:'[rm]\d+'|^\s*\.tbl|class=\"tbl|\.tbl\{|\.tbl th|\.tbl td|\.tbl tr|\.tbl tbody|'tbl' in p|tbl bestaat niet meer|if \('tbl' in r\)|r\.seatId = seatIdByName\(r\.tbl\)|delete r\.tbl")
t("2. nergens 'tbl' als identiteit (alleen de eenmalige migratie)", not tbl, tbl[:3] or "0 voorkomens")
naam = vind(r"\b(comboByName|tableByName)\s*\(")
t("2b. geen opzoeken op naam (comboByName/tableByName) in runtimepaden", not naam, naam[:3] or "0 voorkomens")
byname = [x for x in vind(r"seatIdByName\s*\(") if "function seatIdByName" not in x[1]]
t("2c. seatIdByName alleen in migreerRes", len(byname) == 1 and "r.tbl" in byname[0][1], byname)
t("2d. combinaties zonder namenspiegel (.tables)", not vind(r"\bc\.tables\b|combo\.tables\b|x\.tables\.join", r"tableIdByName\(nm\)|delete c\.tables"))

# 3. nieuwe reserveringen zonder seatId of zoneId (statisch + runtime)
cr = js[js.index("function createReservation("):js.index("/* bestaande reservering wijzigen")]
t("3. createReservation dwingt seatId óf geldige zone af", "if (!r.seatId) r.zoneId" in cr and "no-zone" in cr)
try:
    import klok  # noqa
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(); pg.goto("file://" + PAD); pg.wait_for_timeout(1500)
        slecht = pg.evaluate("S.res.filter(r=>!(r.seatId?seatInfo(r.seatId):zoneById(r.zoneId))).length")
        heefttbl = pg.evaluate("S.res.filter(r=>'tbl' in r).length")
        legacy = pg.evaluate("[...S.combos.filter(c=>'zone' in c||'tables' in c).map(c=>'combo '+c.id), ...S.zones.filter(z=>'overbook' in z).map(z=>'zone '+z.id), ...S.combos.filter(c=>!zoneById(c.zoneId)).map(c=>'combo zonder zone '+c.id)]")
        ongeldigpct = pg.evaluate("S.zones.filter(z=>!Number.isInteger(z.overbookPct)||z.overbookPct<0||z.overbookPct>30).length")
        b.close()
    t("3b. runtime: elke reservering heeft een geldig seatId of een geldige zone", slecht == 0, f"{slecht} ongeldig")
    t("3c. runtime: geen enkel reserveringsobject draagt nog 'tbl'", heefttbl == 0, f"{heefttbl}")
    t("3d. runtime: geen legacyvelden op combinaties of zones (zone, tables, overbook)", not legacy, legacy[:4] or "0")
    t("3e. runtime: elke zone heeft een geldige overbookPct (0–30)", ongeldigpct == 0, f"{ongeldigpct} ongeldig")
except Exception as e:
    t("3b. runtime-controle uitvoerbaar", False, e)

# 2e. combinaties: zone en tables alleen in migreerCombo()
mig = js[js.index("function migreerCombo("):]; mig = mig[:mig.index("\n}\n")]
combo_legacy = [x for x in vind(r"\b(c|combo)\.(zone|tables)\b|\by\.zone\b(?!Id)|\bcombo\w*\.(zone|tables)\b") if x[1] not in mig]
t("2e. combo.zone / c.zone / combo.tables / c.tables alleen in migreerCombo()", not combo_legacy, combo_legacy[:3] or "0 voorkomens")
# 2f. diensten: geen losse tijdvergelijkingen buiten de centrale intervalberekening (demoseed uitgezonderd)
los = vind(r"m\s*<=\s*mins\(t\)|m\s*<=\s*mins\(s\[2\]\)|mins\(s\[2\]\)\s*-\s*mins\(s\[1\]\)|mins\(r\.t\)\s*<=\s*mins\(tot\)", r"rr\(\)|rnd\(\)")
t("2f. dienstvensters alleen via dienstInterval()/dienstOp()", not los, los[:3] or "0 voorkomens")
# 2g. overboeken: geen vaste globale marge of boolean per zone meer
ob = vind(r"OVERBOEK_MARGE|\bz\.overbook\b(?!Pct)|zoneOver\(", r"'overbook' in z|delete z\.overbook|z\.overbookPct = z\.overbook")
t("2g. overboeken alleen via zone.overbookPct (geen vaste 15%, geen boolean)", not ob, ob[:3] or "0 voorkomens")

# 5b. geen testconstructies die altijd slagen
altijd = []
for f in glob.glob(os.path.join(HIER, "*.py")):
    if os.path.basename(f) in ("scan.py",): continue
    for i, r in enumerate(open(f, encoding="utf-8"), 1):
        if re.search(r"\bor\s+True\b|^\s*(U\.)?t\(.*,\s*True\)\s*$|\bif\s+False\b|return true;\s*\}\)\(\)\s*\"\"\"\s*\)\)", r):
            altijd.append(f"{os.path.basename(f)}:{i}")
t("5b. geen testconstructies die altijd slagen (or True, vaste True, if False)", not altijd, altijd[:5] or "0 voorkomens")

# 2h. zonecapaciteit geldt ook voor boekingen mét tafel (ronde 10)
vr = js[js.index("function validateReservation("):]; vr = vr[:vr.index("\n}\n")]
t("2h. validatie toetst zonecapaciteit ook met tafel of combinatie (zoneRuimte)",
  "if (cand.seatId){" in vr and "zoneRuimte(" in vr[vr.index("if (cand.seatId){"):] and "serviceCap(iso, m, ignore, kanaal)" in vr)
# 2i. geen vaste grens van 60 dagen of 12 datums in de datumkeuze van de gast
gd = js[js.index("function gDates("):]; gd = gd[:gd.index("\n}\n")]
t("2i. datumkeuze: geen vaste grens van 60 dagen; kalender tot rules.horizon", "60" not in gd and "gHorizonEind" in gd and "function gKalender(" in js)

# 2j. servicesFor zonder kanaal = de operationele unie van beide kanalen (ronde 11)
sf = js[js.index("function servicesFor("):]; sf = sf[:sf.index("\n}\n")]
t("2j. servicesFor() zonder kanaal geeft de operationele dienst (envelop van de kanalen)",
  "if (!kanaal) return dienstenOperationeel(iso)" in sf and "vensters[kanaal].open" in sf and "!kanaal ||" not in sf)
# 2k. dienstcapaciteit telt per toegewezen dienst, niet puur per interval
scp = js[js.index("function serviceCap("):]; scp = scp[:scp.index("\n}\n")]
t("2k. serviceCap() telt gedeeld: dezelfde toewijzingsregel, zonder kanaal",
  "dienstSleutel(dienstVan(r)) === sleutel" in scp and "dienstOp(iso, m)" in scp)
# 2m. dienstidentiteit is een stabiele id, geen naam of tijd
t("2m. dienstSleutel gebruikt de stabiele dienst-id",
  "const dienstSleutel = d => d ? `${d.dag}|${d.id}` : null;" in js and "function normSvc(" in js and "function migreerDiensten(" in js)
# 2l. dienstprioriteit is vastgelegd, niet afhankelijk van arrayvolgorde
dr = js[js.index("function dienstenRond("):]; dr = dr[:dr.index("\n}\n")]
t("2l. dienstenRond() sorteert vast (begintijd, eindtijd, naam)", ".sort((a,b) => a.van - b.van" in dr)

# 4. directe pushes naar r.log
pushes = vind(r"\.log\.push\(|\blog\s*:\s*\[\s*\{|\.log\s*=\s*\[\s*\{")
t("4. auditregels ontstaan alleen in logAudit()", len(pushes) == 1 and "r.log.push({" in pushes[0][1], pushes)

# 5. hardcoded testpaden
hard = []
for f in glob.glob(os.path.join(HIER, "*.py")) + glob.glob(os.path.join(HIER, "*.js")):
    if f.endswith("scan.py"): continue
    for i, r in enumerate(open(f, encoding="utf-8"), 1):
        if re.search(r"/home/|/tmp/|/mnt/|[A-Z]:\\\\", r): hard.append(f"{os.path.basename(f)}:{i}")
t("5. geen vaste paden in tests", not hard, hard[:4] or "0 voorkomens")

# 6. testclaims over niet-meegeleverde bestanden
docs = "\n".join(open(f, encoding="utf-8").read() for f in [g for g in glob.glob(os.path.join(ROOT, "docs", "*.md")) if not g.endswith("SCAN-RAPPORT.md")] + [os.path.join(ROOT, "START-HERE.md"), os.path.join(HIER, "README.md")] if os.path.exists(f))
genoemd = set(re.findall(r"(?<![\w.-])([a-z][\w-]*\.(?:py|js))\b", docs)) - {"w.js", "node.js"}
ontbreekt = sorted(x for x in genoemd if not os.path.exists(os.path.join(HIER, x)))
t("6. elk genoemd testbestand is meegeleverd", not ontbreekt, ontbreekt or f"{len(genoemd)} genoemd, alle aanwezig")

# 7. meldingen die een echte externe actie suggereren
verdacht = []
for i, r in enumerate(regels, 1):
    for m in re.finditer(r"toast\(\s*[`'\"](.*?)[`'\"]\s*[,)]", r):
        tekst = m.group(1)
        if re.search(r"verstuurd|verzonden|gepubliceerd|gekoppeld met|betaald|gedownload|geëxporteerd|sms naar", tekst, re.I) \
           and not re.search(r"simulatie|gesimuleerd|niet (werkelijk|echt)|geen (sms|e-mail|bestand)", tekst, re.I):
            verdacht.append(f"r{i}: {tekst[:70]}")
t("7. geen melding die een externe actie suggereert zonder 'simulatie'", not verdacht, verdacht[:4] or "0 voorkomens")

# 8. inline JavaScript met geïnterpoleerde gebruikersinvoer
inline = []
for m in re.finditer(r'on(?:click|change|input|keydown)="([^"]*\$\{[^"]*)"', html):
    for expr in re.findall(r"\$\{([^}]*)\}", m.group(1)):
        e = expr.strip()
        # vaste interne waarden: kleurpaletten, enum 'kind', stapsleutels, getallen
        # Elk van deze komt uit een vaste interne lijst, nooit uit gebruikersinvoer:
        # c = kleurpalet, e.kind = enum close/amend, first.go/s.go/s.k = stapsleutels,
        # fn/on = vaste handlernaam, korter.dur/r.pax = getal, nm = 'Lunch'/'Diner',
        # p = vaste periode- of prioriteitswaarde, d = dagnummer, x.k = schermsleutel,
        # x.t = tijd uit de engine (HH:MM), v = vaste sjabloontoken, x[0] = editorcommando uit RTE_BTNS.
        if e in ("c", "e.kind", "first.go", "fn", "korter.dur", "S.setLast||'general'", "nm", "on", "p", "d", "r.pax",
                 "s.go", "s.k", "v", "x.k", "x.t", "x[0]", "r.pax===1?'gast':'gasten'") or e.startswith("r._draft?"):
            continue
        if re.fullmatch(r"[\w.\[\]]*\.id|r\.id|o\.id|c\.id|z\.id|x\.id|w\.id|t\.id|g\.id|id|i|x|n|d|r|k|m|pax|\d+|-?d|oid|rid|zid|obj===S\.gen\?'gen':'rules'|tgt|k\w*|o\.online===false|t\.excl|!\$\{t\.excl\}|w\.serif|S\.\w+", e) \
           or re.fullmatch(r"[\w.]+\s*[-+*]\s*\d+|[a-zA-Z_]+\s*\?\s*'[^']*'\s*:\s*'[^']*'", e):
            continue
        inline.append(e[:50])
t("8. geen gebruikersinvoer geïnterpoleerd in inline JavaScript", not inline, sorted(set(inline))[:6] or "alleen ids, getallen en vaste sleutels")

nep = re.findall(r"onclick=\"toast\('[^']*geselecteerd", html)
t("8b. geen knoppen die alleen een melding tonen in plaats van iets te doen", not nep, nep[:3] or "0 voorkomens")

blok = js[js.index("const NIET_GEIMPLEMENTEERD"):]; blok = blok[:blok.index("};")]
labels = re.findall(r"'([^']+)':", blok)
los = [l for l in labels if f"grow('{l}'" not in js]
t("8c. elk label 'niet geïmplementeerd/gesimuleerd' hangt aan een bestaande rij", not los and labels, los or f"{len(labels)} labels")

# 9 en 10. instellingen zonder gedrag en enginevelden zonder bediening
INFORMATIEF = {"smsPrice": "tarief in de kostenraming, vaste prijs",
               "recurring": "zichtbaar gelabeld als niet geïmplementeerd",
               "screensaver": "zichtbaar gelabeld als niet geïmplementeerd"}
def seedkeys(obj):
    blok = js[js.index(f"  {obj}:{{"):]
    blok = blok[:blok.index("\n  },") if obj == "gen" else blok.index("},\n")]
    return sorted(set(re.findall(r"(?<![\w.'])([a-zA-Z]\w*)\s*:", re.sub(r"/\*.*?\*/|//[^\n]*", "", blok, flags=re.S))) - {obj})
zonder_gedrag, zonder_bediening = [], []
for obj, alias in (("rules", "R"), ("gen", "G"), ("widget", "w")):
    for k in seedkeys(obj):
        lezen = len(re.findall(rf"(?:S\.{obj}|\b{alias}|\bobj|\bG|\bw)\.{k}\b|\b{obj}\[['\"]?{k}", js)) + len(re.findall(rf"'{k}'", js))
        bediening = (k == "style" and "setStyle(" in js) or re.search(rf"(?:sw|gsw|gsel|st)\((?:[\w.]+,\s*)?'{k}'|ruleStep\('{k}'|S\.{obj}\.{k}\s*=|S\.{obj}\.{k}=|{obj}Set\([^)]*'{k}'", js)
        if not bediening and k not in INFORMATIEF: zonder_bediening.append(f"{obj}.{k}")
        if k == "style": lezen += 2 if "Object.assign(S.widget,{style:k,accent" in js else 0   # stijl = voorinstelling
        if lezen < 2 and k not in INFORMATIEF: zonder_gedrag.append(f"{obj}.{k}")
t("9. elke zichtbare instelling wordt ergens gelezen (of is expliciet gelabeld)", not zonder_gedrag, zonder_gedrag or "")
t("10. elk instellingsveld heeft een zichtbare bediening (of is expliciet informatief)", not zonder_bediening, zonder_bediening or "")

print(f"scan: {ok}/{ok+fout}")
os.makedirs(os.path.join(ROOT, "docs"), exist_ok=True)
with open(os.path.join(ROOT, "docs", "SCAN-RAPPORT.md"), "w", encoding="utf-8") as f:
    f.write("# Onafhankelijke zoekcontrole\n\nGegenereerd door `tests/scan.py`. Niet met de hand bewerken.\n\n")
    f.write("| Uitslag | Controle | Detail |\n|---|---|---|\n" + "\n".join(rapport) + "\n\n")
    f.write("Informatieve velden zonder eigen gedrag, met reden:\n\n" + "\n".join(f"- `{k}` — {v}" for k, v in INFORMATIEF.items()) + "\n")
sys.exit(1 if fout else 0)
