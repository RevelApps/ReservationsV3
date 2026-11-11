"""Echte browserflows voor ronde 11.

1. Een sluiting die alleen online geldt, mag de baliedienst en bestaande
   reserveringen niet verbergen: de reservering blijft zichtbaar én
   bewerkbaar in de dag- en dienstweergave (screenshot).
2. "Deze dienst" in het toewijsscherm, geopend vanuit de dienstweergave:
   dienstdag en dienst gaan mee, ook aankomsten na middernacht (screenshot).
   Desktop, tablet met touch en mobiel.
"""
import re
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow, balie_zonder_tafel

U = Uitslag("e2e-diensten")
VR, ZA = "2026-09-25", "2026-09-26"

def vrijdag_nacht(s):
    """vrijdagdienst via Openingstijden op 18:00–01:00"""
    s.naar("Openingstijden")
    rij = s.pg.locator(".wk span.d", has_text=re.compile(r"^\s*Vrijdag\s*$")).locator("xpath=following-sibling::span[1]")
    rij.locator("button.svc").first.click(); s.rust(250)
    for label, w in (("Eerste aankomst", "18:00"), ("Laatste aankomst", "01:00")):
        v = s.pg.locator(".edwrap").get_by_label(label, exact=True); v.click(); v.fill(""); v.type(w, delay=10); v.press("Tab"); s.rust(200)

def sluit_online(s, dag):
    """uitzondering 'sluiten' voor één dag, alleen voor het online kanaal"""
    s.naar("Boekbaarheid")
    s.pg.locator(".screenhead .btn-primary", has_text="Uitzondering").click(); s.rust(300)
    ed = s.pg.locator(".edwrap")
    ed.locator(".field", has_text="Van").locator("input[type=date]").fill(dag); s.rust(150)
    ed.locator(".field", has_text="Tot").locator("input[type=date]").fill(dag); s.rust(200)
    online = ed.locator('[role=checkbox][aria-label="Online"]')
    if online.get_attribute("aria-checked") != "true": online.click(); s.rust(150)
    balie = ed.locator('[role=checkbox][aria-label="Aan de balie"]')
    if balie.count() and balie.get_attribute("aria-checked") == "true": balie.click(); s.rust(150)

def naar_dag(s, datum):
    s.naar("Reserveringen"); s.pg.locator(".datepick input[type=date]").first.fill(datum); s.rust(300)

def namen(s):
    return s.pg.evaluate("""[...document.querySelectorAll('.planbody .tbl tbody tr td:nth-child(2) b, .planbody .mob-res .mr-top b')].map(e=>e.textContent.trim())""")

with sync_playwright() as p:
    print("— 1. online sluiting verbergt de baliedienst niet —")
    s = Sessie(p)
    tafel = s.lees(f"S.zones[0].tables.find(t=>t.s>=4&&seatFree('{VR}',mins('19:00'),105,t.id,null)).id")
    rid = balie_zonder_tafel(s, "Balie Vrijdag", 2, "19:00", None, VR, met_tafel=tafel)
    U.t("baliereservering op vrijdag 19:00 aangemaakt via de interface", bool(rid))
    sluit_online(s, VR)
    U.t("uitzondering geldt alleen online", s.lees(f"S.avail.exceptions.some(e=>e.from==='{VR}'&&e.kind==='close'&&e.online&&!e.offline)"))
    U.t("online is vrijdag dicht, de balie niet",
        s.lees(f"servicesFor('{VR}','online').length") == 0 and s.lees(f"servicesFor('{VR}','offline').length") > 0)
    naar_dag(s, VR)
    s.pg.locator(".ph-right .iconseg button[aria-label='Lijst']").click(); s.rust(250)
    U.t("dagweergave toont de reservering", "Balie Vrijdag" in namen(s), namen(s))
    s.pg.locator(".dagdienst button", has_text="Dienst").click(); s.rust(350)
    U.t("dienstweergave toont een dienst (niet leeg)", s.pg.locator(".dienstbar .chip").count() >= 1,
        s.pg.locator(".dienstbar").inner_text()[:80])
    U.t("dienstweergave toont de reservering", "Balie Vrijdag" in namen(s), namen(s))
    s.pg.screenshot(path=s.screenshot_pad("dienstweergave-bij-online-sluiting.png"))
    s.pg.locator(".planbody .tbl tbody tr", has_text="Balie Vrijdag").first.click(); s.rust(350)
    pax0 = s.lees(f"S.res.find(r=>r.id==='{rid}').pax")
    s.pg.locator(".slideover .field", has_text="Personen").locator("button", has_text="+").click(); s.rust(300)
    U.t("reservering blijft bewerkbaar", s.lees(f"S.res.find(r=>r.id==='{rid}').pax") == pax0 + 1)
    s.sluit_paneel()
    s.widget_open()
    U.t("widget: vrijdag is voor gasten wél gesloten",
        s.pg.locator(f'.g-cal [data-dag="{VR}"]').get_attribute("data-status") == "gesloten")
    na_flow(s, U, "online sluiting")
    s.sluit()

    print("— 2. omgekeerd: balie gesloten, online open —")
    s = Sessie(p)
    tafel = s.lees(f"S.zones[0].tables.find(t=>seatFree('{VR}',mins('19:00'),105,t.id,null)).id")
    rid = balie_zonder_tafel(s, "Online Vrijdag", 2, "19:00", None, VR, met_tafel=tafel)
    s.naar("Boekbaarheid")
    s.pg.locator(".screenhead .btn-primary", has_text="Uitzondering").click(); s.rust(300)
    ed = s.pg.locator(".edwrap")
    ed.locator(".field", has_text="Van").locator("input[type=date]").fill(VR); s.rust(150)
    ed.locator(".field", has_text="Tot").locator("input[type=date]").fill(VR); s.rust(150)
    ed.locator('[role=checkbox][aria-label="Online"]').click(); s.rust(150)          # online uit
    balie = ed.locator('[role=checkbox][aria-label="Aan de balie"]')
    if balie.get_attribute("aria-checked") != "true": balie.click(); s.rust(150)     # balie dicht
    U.t("uitzondering geldt alleen aan de balie", s.lees(f"S.avail.exceptions.some(e=>e.from==='{VR}'&&!e.online&&e.offline)"))
    naar_dag(s, VR)
    s.pg.locator(".dagdienst button", has_text="Dienst").click(); s.rust(350)
    U.t("dienstweergave blijft gevuld en toont de reservering",
        s.pg.locator(".dienstbar .chip").count() >= 1 and "Online Vrijdag" in namen(s), namen(s))
    na_flow(s, U, "balie gesloten")
    s.sluit()

    print("— 3. gewijzigde openingstijden: conflicten zichtbaar, niets verplaatst —")
    s = Sessie(p)
    tafel = s.lees(f"S.zones[0].tables.find(t=>seatFree('{VR}',mins('19:00'),105,t.id,null)).id")
    rid = balie_zonder_tafel(s, "Vroege Gast", 2, "19:00", None, VR, met_tafel=tafel)
    voor = s.lees(f"JSON.stringify(S.res.find(r=>r.id==='{rid}'))")
    s.naar("Openingstijden")
    rij = s.pg.locator(".wk span.d", has_text=re.compile(r"^\s*Vrijdag\s*$")).locator("xpath=following-sibling::span[1]")
    rij.locator("button.svc").first.click(); s.rust(250)
    v = s.pg.locator(".edwrap").get_by_label("Eerste aankomst", exact=True)
    v.click(); v.fill(""); v.type("21:00", delay=10); v.press("Tab"); s.rust(250)
    U.t("openingstijden gewijzigd naar 21:00", s.lees("S.week.Vrijdag.svc[0].f") == "21:00")
    U.t("de reservering is niet verplaatst of geannuleerd", s.lees(f"JSON.stringify(S.res.find(r=>r.id==='{rid}'))") == voor)
    naar_dag(s, VR)
    s.pg.locator(".dagdienst button", has_text="Dienst").click(); s.rust(350)
    buiten = s.pg.locator(".dienstbar .chip", has_text="Buiten de diensten")
    U.t("dienstweergave meldt 'Buiten de diensten'", buiten.count() == 1, s.pg.locator(".dienstbar").inner_text()[:90])
    buiten.click(); s.rust(300)
    U.t("de reservering staat in die groep", "Vroege Gast" in namen(s), namen(s))
    s.pg.locator(".planbody .tbl tbody tr", has_text="Vroege Gast").first.click(); s.rust(350)
    U.t("de editor toont het conflict", "dienst" in s.pg.locator(".slideover").inner_text().lower())
    s.sluit_paneel()
    na_flow(s, U, "openingstijden gewijzigd")
    s.sluit()

    print("— 4. 'Deze dienst' bij toewijzen —")
    def opzet_dienst(s):
        vrijdag_nacht(s)
        a = balie_zonder_tafel(s, "Avond Zonder Tafel", 2, "22:00", "Terras", VR)
        b = balie_zonder_tafel(s, "Nacht Zonder Tafel", 2, "00:30", "Terras", ZA)
        c = balie_zonder_tafel(s, "Andere Dag", 2, "19:00", "Terras", "2026-09-24")
        return a, b, c
    s = Sessie(p)
    a, b, c = opzet_dienst(s)
    U.t("drie reserveringen zonder tafel aangemaakt", all([a, b, c]))
    naar_dag(s, VR)
    s.pg.locator(".dagdienst button", has_text="Dienst").click(); s.rust(350)
    knop = s.pg.locator('.dienstbar [data-actie="twDienstOpen"]')
    U.t("dienstweergave biedt 'Toewijzen' met de telling van deze dienst", knop.count() == 1 and knop.inner_text().strip().endswith("2"), knop.inner_text() if knop.count() else "")
    knop.click(); s.rust(400)
    U.t("toewijsscherm geopend met 'Deze dienst'", s.lees("S.nav") == "assign" and s.lees("S.twPeriode") == "dienst")
    chip = s.pg.locator('[data-actie="twFilter"][data-waarde="dienst"]')
    dnaam = s.lees("S.week.Vrijdag.svc[0].naam")          # dienstnaam uit de testgegevens
    U.t("filterchip noemt dienst en dienstdag", chip.count() == 1 and dnaam in chip.inner_text() and "25 september" in chip.inner_text(),
        chip.inner_text() if chip.count() else "")
    lijst = s.pg.evaluate("[...document.querySelectorAll('.tbl tbody tr[data-res]')].map(tr=>tr.dataset.res)")
    U.t("lijst: alleen deze dienst, inclusief de aankomst na middernacht", sorted(lijst) == sorted([a, b]), lijst)
    U.t("teller in de navigatie en de lijst gebruiken dezelfde selectie", len(lijst) == 2)
    s.pg.screenshot(path=s.screenshot_pad("toewijzen-deze-dienst.png"))
    gast = s.lees(f"(()=>{{const r=S.res.find(x=>x.id==='{b}');return [r.name,r.tel,r.log.length,r.guestId]}})()")
    zone0 = s.lees(f"zoneBelasting('{ZA}',mins('00:30'),S.res.find(r=>r.id==='{b}').zoneId,null,105)")
    knop2 = s.pg.locator(f'tr[data-res="{b}"] [data-actie="twToewijs"]')
    voorstel = knop2.get_attribute("data-seat-id")
    knop2.click(); s.rust(400)
    na = s.lees(f"(()=>{{const r=S.res.find(x=>x.id==='{b}');return [r.id,r.name,r.tel,r.log.length,r.guestId,r.seatId,r.date,r.t]}})()")
    U.t("toewijzen behoudt id, gastgegevens en historie (één regel erbij)",
        na[0] == b and na[1] == gast[0] and na[2] == gast[1] and na[3] == gast[2] + 1 and na[4] == gast[3], na)
    U.t("tafel toegewezen zoals voorgesteld", na[5] == voorstel and na[6] == ZA and na[7] == "00:30")
    bel = s.lees(f"""(()=>{{const r=S.res.find(x=>x.id==='{b}'); const z=resZoneId(r);
      return [zoneBelasting('{ZA}',mins('00:30'),z,null,105), zoneBelasting('{ZA}',mins('00:30'),z,r.id,105)+r.pax]}})()""")
    U.t("capaciteit telt de toegewezen reservering precies één keer", bel[0] == bel[1], bel)
    lijst2 = s.pg.evaluate("[...document.querySelectorAll('.tbl tbody tr[data-res]')].map(tr=>tr.dataset.res)")
    U.t("toegewezen reservering verdwijnt uit 'Deze dienst'", lijst2 == [a], lijst2)
    na_flow(s, U, "deze dienst desktop")
    s.sluit()

    print("— 5. tablet met touch en mobiel —")
    for breed, hoog, wat in ((1024, 768, "tablet"), (390, 844, "mobiel")):
        s = Sessie(p, breed=breed, hoog=hoog, touch=True)
        a, b, c = opzet_dienst(s)
        naar_dag(s, VR)
        s.pg.locator(".dagdienst button", has_text="Dienst").tap(); s.rust(350)
        knop = s.pg.locator('.dienstbar [data-actie="twDienstOpen"]')
        knop.scroll_into_view_if_needed(); knop.tap(); s.rust(400)
        lijst = s.pg.evaluate("[...document.querySelectorAll('.tbl tbody tr[data-res]')].map(tr=>tr.dataset.res)")
        U.t(f"{wat}: 'Deze dienst' met beide reserveringen", sorted(lijst) == sorted([a, b]), lijst)
        U.t(f"{wat}: geen horizontale overloop", s.pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        knop2 = s.pg.locator(f'tr[data-res="{b}"] [data-actie="twToewijs"]')
        knop2.scroll_into_view_if_needed(); knop2.tap(); s.rust(400)
        U.t(f"{wat}: toewijzen met een tik", bool(s.lees(f"S.res.find(r=>r.id==='{b}').seatId")))
        na_flow(s, U, f"deze dienst {wat}")
        s.sluit()
U.einde()
