"""Draait alle tests en schrijft de uitslag in de documentatie.

Gebruik:  python3 alles.py [pad/naar/guestit-reservations-round13.html]

Categorieën:
  browser  — uitsluitend echte bediening (klikken, typen, tikken, toetsen);
             de toestand wordt alleen gelezen om het resultaat te controleren
  gemengd  — opzet of controle via interne toestand, deels echte invoer of
             DOM-inspectie; telt NIET als bewijs dat een zichtbare instelling werkt
  engine   — roept engine- en commandfuncties rechtstreeks aan (unit/engine)
  statisch — syntaxcontrole en onafhankelijke zoekcontrole op de bronnen

De totalen worden gegenereerd: tests/resultaat.json, en de blokken tussen
<!-- TESTUITSLAG:BEGIN --> en <!-- TESTUITSLAG:END --> in START-HERE.md en
docs/TEST-REPORT.md worden overschreven. Nergens staat een getypt totaal.
"""
import subprocess, sys, re, os, time, json, datetime

HIER = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HIER)
ARGS = [a for a in sys.argv[1:] if a.endswith(".html")]

SUITES = [
    ("e2e_instellingen", "browser",  "Iedere instelling aan en uit via de interface, met de bijbehorende flow"),
    ("e2e_aanbod",       "browser",  "Aanbieding volledig via de editor; effect in de widget"),
    ("e2e_flows",        "browser",  "No-show, uitchecken, tafel wijzigen, hernoemen, capaciteit, dubbelklik, aanbetaling"),
    ("e2e_apparaten",    "browser",  "Mobiel 390×844 touch, tablet 1024×768 touch, desktop 1440/1920, toetsenbord"),
    ("e2e_combinaties",  "browser",  "Combinatie aanmaken, tafels, zone, gebruiken, hernoemen, wijzigen met reserveringen, verwijderen"),
    ("e2e_middernacht",  "browser",  "Dienst 18:00–01:00 via de editor, widget en balie, sluiting, uitchecken over middernacht, vier klokken"),
    ("e2e_toewijzen",    "browser",  "Nog toe te wijzen: filters, sortering, voorstel, zelf kiezen, zone, vol, annuleren, mobiel en tablet"),
    ("e2e_overboeken",   "browser",  "Overboekmarge per zone: 0/15/30%, ongeldige invoer, hoofdschakelaar, grens, fysieke tafel"),
    ("e2e_annuleren",    "browser",  "Gast annuleert zelf: termijn exact en één minuut erbinnen, codes, dubbelklik, capaciteit"),
    ("e2e_capaciteit",   "browser",  "Zonecapaciteit bij gemengde boekingen: zone en tafel via de UI, weigering, toewijzen, annuleren"),
    ("e2e_kalender",     "browser",  "Kalender tot de horizon: >60 dagen, laatste/verboden datum, jaarwisseling, sluiting, vol, toetsenbord, touch"),
    ("e2e_dienst",       "browser",  "Dag/Dienst: dienst over middernacht, +1, vertrek, totalen, filters, dezelfde reservering, tablet, mobiel, dagwissel"),
    ("e2e_diensten",     "browser",  "Kanaalsluitingen en dienstweergave, gewijzigde openingstijden, 'Deze dienst' bij toewijzen; tablet en mobiel"),
    ("e2e_dienstid",     "browser",  "Eén dienst met kanaalvensters: gedeelde limiet, sluiting, middernacht, hernoemen, 'Deze dienst'; tablet en mobiel"),
    ("e2e_ronde13",      "browser",  "Kanaalbeleid en bovengrens per weekdienst, precedence met datumuitzondering, conflict na configuratiewijziging, dienst archiveren"),
    ("e2e_klantwensen",  "browser",  "Klantwensen 2026-11: reserveringstypes, paperclip, bijlagen en factuurgegevens; de zeven acceptatiescenario's van de klant; DEF-003 editor scrolt op telefoon en tablet; DEF-004 kop op 390 px"),
    ("e2e_experiences",  "browser",  "Booking Experiences (FEAT-007): inrichten, aanbod in de widget, bevestiging, verwerking, ongeldige dag, volle tijd, quotum, wijzigen, uitzetten, type + experience; de tien acceptatietests"),
    ("e2e_pos",          "browser",  "Guestit Kassa × Reserveringen (FEAT-008): reserveringen in de kassa, inchecken, tafel, experience en korting bij de tafel, één keer toepassen, verplaatsen, splitsen, netwerkuitval en synchroniseren, rechten, zelfstandig, handheld; de twaalf acceptatietests"),
    ("e2e_google",       "browser",  "Google Reservations (FEAT-009): link per vestiging, kopiëren en openen, Google-bedrijfsprofiel, boeken via de Google-link in een tweede tabblad, herkomst in Reserveringen, kassa en rapportage, Verbonden pas na bewijs, annuleren, pauzeren, testomgeving"),
    ("tfase7",           "gemengd",  "Browserflows per formaat; opzet deels via state"),
    ("tfase1",           "gemengd",  "Datumkiezer"),
    ("tfase3",           "gemengd",  "Focusstack en lagen"),
    ("tfase4",           "gemengd",  "Toegankelijke namen"),
    ("tfase5",           "gemengd",  "Toetsenbordbediening"),
    ("tfase6",           "gemengd",  "Rich text en sanitizer"),
    ("klem",             "gemengd",  "Kopbalk op 14 breedtes (DOM-meting)"),
    ("a11y",             "gemengd",  "Knoppen zonder naam of type op 27 schermen (DOM-inspectie)"),
    ("t_ids",            "engine",   "Stabiele ids, kwaadaardige invoer, integriteit"),
    ("t_audit",          "engine",   "Auditlogging"),
    ("t_rap",            "engine",   "Rapportage op vaste data"),
    ("t_inst",           "engine",   "Instellingen in de engine"),
    ("t_widget8",        "engine",   "Widgetinstellingen in de engine"),
    ("t_aanbod",         "engine",   "Aanbiedingen in de engine"),
    ("tregr",            "engine",   "Regressievoorwaarden"),
    ("acc",              "engine",   "Acceptatiescenario's"),
    ("t_middernacht",    "engine",   "Diensten over middernacht, overlap, dienstcapaciteit, sluiting, uitchecken over de daggrens"),
    ("t_ronde9",         "engine",   "Migratie combinaties en overboeken, atomaire toewijzing, tokens, annuleringsgrens"),
    ("t_capaciteit",     "engine",   "Capaciteitslek: beide volgordes, combinatie, groep, verplaatsen, zonewissel, omdektijd, middernacht, serviceCap per kanaal"),
    ("t_diensten",       "engine",   "Diensten per kanaal, operationeel overzicht, overlappende diensten, dienstcapaciteit en prioriteit"),
    ("t_dienstid",       "engine",   "Dienstidentiteit en kanaalvensters: gedeelde capaciteit, sluitingen, overlap, hernoemen, annuleren en toewijzen"),
    ("t_ronde13",        "engine",   "Kanaalbeleid, precedence, businessDate en tijdzone, dienstcapaciteit, conflictcodes, archiveren, idempotency, concurrency, locatie"),
    ("t_experiences",    "engine",   "Booking Experiences: aanbod, geldigheid, capaciteit, quotum bij gelijktijdige sessies, bevroren voorwaarden, één keer verstrekken, Smart Optimization, termijn, rechten"),
    ("t_pos",            "engine",   "Kassakoppeling: voordelenmodel, gebruik precies één keer, brug naar FEAT-007, rekening en btw, splitsen zonder dubbele korting, wachtrij, idempotentie, conflictregels, rechten"),
    ("t_google",         "engine",   "Google Reservations: status uit feiten, route en herkomst, boeken via dezelfde widgetbevestiging, idempotentie en drukte, pauze, rwg_token en conversie, feeds, Booking Server v3, Real-Time Updates, tijdzones, rapportage, kassa, rechten"),
    ("t_prestatie",      "engine",   "Prestatiemeting bij 100, 500 en 1000 reserveringen"),
    ("check",            "statisch", "Syntax van alle inline scripts (node)"),
    ("controleer_pakket","statisch", "Elk vereist opleverbestand aanwezig, niet leeg en leesbaar"),
    ("scan",             "statisch", "Onafhankelijke zoekcontrole; schrijft docs/SCAN-RAPPORT.md"),
]
PATROON = re.compile(r"^\s*(?:\d+\.\s*)?(OK|FOUT|OVERGESLAGEN)\b", re.M)

def afhankelijkheden():
    """meet wat er werkelijk beschikbaar is; niets wordt aangenomen"""
    uit = {"playwright": None, "chromium": None, "node": None}
    try:
        from playwright.sync_api import sync_playwright
        uit["playwright"] = "ok"
        try:
            with sync_playwright() as p:
                b = p.chromium.launch(); uit["chromium"] = b.version; b.close()
        except Exception as e:
            uit["chromium"] = None; uit["chromium_fout"] = str(e).splitlines()[0][:120]
    except Exception as e:
        uit["playwright_fout"] = str(e)[:120]
    try:
        r = subprocess.run(["node", "--version"], capture_output=True, text=True, timeout=20)
        uit["node"] = r.stdout.strip() or None
    except Exception:
        uit["node"] = None
    return uit

def draai(naam):
    cmd = (["node", os.path.join(HIER, "check.js")] if naam == "check"
           else [sys.executable, os.path.join(HIER, naam + ".py")]) + ARGS
    t0 = time.time()
    r = subprocess.run(cmd, cwd=HIER, capture_output=True, text=True)
    uit = r.stdout + r.stderr
    tel = [m.group(1) for m in PATROON.finditer(uit)]
    ok, fout, over = tel.count("OK"), tel.count("FOUT"), tel.count("OVERGESLAGEN")
    if r.returncode != 0 and fout == 0: fout = 1          # afgebroken suite telt als mislukt
    if ok + fout == 0: fout = 1                           # nul controles uitgevoerd telt nooit als geslaagd
    return ok, fout, over, round(time.time() - t0), uit

def blok(res, tot):
    per = {}
    for x in res:
        a = per.setdefault(x["categorie"], [0, 0, 0, 0])
        if x.get("niet_uitgevoerd"): a[3] += 1
        else: a[0] += x["ok"]; a[1] += x["fout"]; a[2] += x.get("over", 0)
    af = tot["afhankelijkheden"]
    r = [f"Laatste run: {tot['tijd']} · vaste browserklok {tot['klok']}",
         f"Afhankelijkheden (gemeten): Playwright {af.get('playwright') or 'ONTBREEKT'} · Chromium {af.get('chromium') or 'ONTBREEKT'} · Node {af.get('node') or 'ONTBREEKT'}",
         "Niet beschikbaar en dus niet getest: Safari/WebKit, Firefox, fysieke tablets en telefoons.", "",
         "Eenheid: controles (asserties). Een suite die nul controles uitvoert telt als mislukt.", "",
         "| Categorie | Geslaagd | Mislukt | Overgeslagen (gemeten) | Suites niet uitgevoerd |", "|---|---|---|---|---|"]
    r += [f"| {k} | {per[k][0]} | {per[k][1]} | {per[k][2]} | {per[k][3]} |" for k in ("browser", "gemengd", "engine", "statisch") if k in per]
    r.append(f"| **totaal** | **{tot['ok']}** | **{tot['fout']}** | **{tot['overgeslagen']}** | **{tot['niet_uitgevoerd']}** |")
    r += ["", "| Suite | Categorie | Wat | Geslaagd | Mislukt | Overgeslagen |", "|---|---|---|---|---|---|"]
    r += [f"| `{x['suite']}` | {x['categorie']} | {x['wat']} | " +
          (f"— | — | niet uitgevoerd: {x['niet_uitgevoerd']} |" if x.get("niet_uitgevoerd") else f"{x['ok']} | {x['fout']} | {x.get('over',0)} |")
          for x in res]
    return "\n".join(r)

def schrijf(pad, tekst):
    if not os.path.exists(pad): return
    s = open(pad, encoding="utf-8").read()
    s = re.sub(r"<!-- TESTUITSLAG:BEGIN -->.*?<!-- TESTUITSLAG:END -->",
               lambda _: "<!-- TESTUITSLAG:BEGIN -->\n" + tekst + "\n<!-- TESTUITSLAG:END -->", s, flags=re.S)
    open(pad, "w", encoding="utf-8").write(s)

if __name__ == "__main__":
    # --alleen a,b draait een deel en bewaart het in tussenresultaat.json;
    # --samenvoegen telt alle bewaarde delen op zonder opnieuw te draaien.
    alleen = next((a.split("=",1)[1].split(",") for a in sys.argv[1:] if a.startswith("--alleen=")), None)
    samen = "--samenvoegen" in sys.argv
    tussen = os.path.join(HIER, "tussenresultaat.json")
    bewaard = json.load(open(tussen)) if os.path.exists(tussen) and (alleen or samen) else {}
    res = []
    af = afhankelijkheden()
    for naam, cat, wat in SUITES:
        if samen or (alleen and naam not in alleen):
            if naam in bewaard: res.append(bewaard[naam])
            continue
        mist = ("Node.js ontbreekt" if naam == "check" and not af.get("node")
                else None if naam == "check"
                else "Playwright ontbreekt" if not af.get("playwright")
                else "Chromium start niet" if not af.get("chromium") else None)
        if mist:
            res.append({"suite": naam, "categorie": cat, "wat": wat, "ok": 0, "fout": 0, "over": 0, "sec": 0, "niet_uitgevoerd": mist})
            bewaard[naam] = res[-1]; json.dump(bewaard, open(tussen, "w"), indent=1, ensure_ascii=False)
            print(f"NIET {naam:17} {cat:8} niet uitgevoerd: {mist}", flush=True)
            continue
        ok, fout, over, sec, uit = draai(naam)
        res.append({"suite": naam, "categorie": cat, "wat": wat, "ok": ok, "fout": fout, "over": over, "sec": sec})
        bewaard[naam] = res[-1]; json.dump(bewaard, open(tussen, "w"), indent=1, ensure_ascii=False)
        print(f"{'OK  ' if not fout else 'FOUT'} {naam:17} {cat:8} {ok:4} geslaagd {fout:3} mislukt {over:3} overgeslagen  ({sec}s)", flush=True)
        if fout:
            print("\n".join("      " + l for l in uit.splitlines() if "FOUT" in l or "Error" in l)[:1500])
    if alleen:
        print("deel klaar; samenvoegen met: python3 alles.py --samenvoegen"); sys.exit(1 if any(x["fout"] for x in res) else 0)
    if samen and len(res) != len(SUITES):
        ontbreekt = [n for n,_,_ in SUITES if n not in bewaard]
        print("niet alle suites gedraaid:", ontbreekt); sys.exit(2)
    sys.path.insert(0, HIER); import klok
    tot = {"ok": sum(x["ok"] for x in res), "fout": sum(x["fout"] for x in res),
           "overgeslagen": sum(x.get("over", 0) for x in res),
           "niet_uitgevoerd": sum(1 for x in res if x.get("niet_uitgevoerd")),
           "tijd": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"), "afhankelijkheden": af,
           "chromium": af.get("chromium") or "ontbreekt", "klok": klok.STANDAARD}
    json.dump({"totaal": tot, "suites": res}, open(os.path.join(HIER, "resultaat.json"), "w"), indent=1, ensure_ascii=False)
    tekst = blok(res, tot)
    for pad in (os.path.join(ROOT, "START-HERE.md"), os.path.join(ROOT, "docs", "TEST-REPORT.md")):
        schrijf(pad, tekst)
    print(f"\nTOTAAL {tot['ok']} geslaagd, {tot['fout']} mislukt, {tot['overgeslagen']} overgeslagen (gemeten), "
          f"{tot['niet_uitgevoerd']} suites niet uitgevoerd")
    sys.exit(1 if tot["fout"] or tot["niet_uitgevoerd"] else 0)
