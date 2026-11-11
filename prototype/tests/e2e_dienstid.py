"""Echte browserflows voor ronde 12: één operationele dienst met kanaalvensters.

Via de interface: openingstijden, een online uitzondering met een korter
venster, de dienstlimiet, reserveringen aan de balie, de dienstweergave, de
widget en "Deze dienst" bij toewijzen. Desktop, tablet met touch en mobiel.
"""
import re
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow, balie_zonder_tafel

U = Uitslag("e2e-dienstid")
DI = "2026-09-22"          # dinsdag
VR, ZA = "2026-09-25", "2026-09-26"

def dienst_tijden(s, dag, van, tot):
    s.naar("Openingstijden")
    rij = s.pg.locator(".wk span.d", has_text=re.compile(rf"^\s*{dag}\s*$")).locator("xpath=following-sibling::span[1]")
    rij.locator("button.svc").first.click(); s.rust(250)
    for label, w in (("Eerste aankomst", van), ("Laatste aankomst", tot)):
        v = s.pg.locator(".edwrap").get_by_label(label, exact=True); v.click(); v.fill(""); v.type(w, delay=10); v.press("Tab"); s.rust(200)

def online_venster(s, datum, van, tot):
    """uitzondering 'tijden aanpassen', alleen online, met een korter venster"""
    s.naar("Boekbaarheid")
    s.pg.locator(".screenhead .btn-primary", has_text="Uitzondering").click(); s.rust(300)
    ed = s.pg.locator(".edwrap")
    # eerst de datum (in 'sluiten'-modus), dan omschakelen: de standaardvensters
    # worden dan opgebouwd uit de diensten van die dag
    ed.locator(".field", has_text="Van").locator("input[type=date]").fill(datum); s.rust(150)
    ed.locator(".field", has_text="Tot en met").locator("input[type=date]").fill(datum); s.rust(150)
    ed.locator("button", has_text="Tijden aanpassen").click(); s.rust(300)
    online = ed.locator('[role=checkbox][aria-label="Online"]')
    if online.get_attribute("aria-checked") != "true": online.click(); s.rust(150)
    balie = ed.locator('[role=checkbox][aria-label="Aan de balie"]')
    if balie.get_attribute("aria-checked") == "true": balie.click(); s.rust(150)
    kaart = ed.locator(".shiftcard", has_text="Diner")
    for label, w in ((" eerste aankomst", van), (" laatste aankomst", tot)):
        veld = kaart.locator(f'[aria-label$="{label}"]'); veld.click(); veld.fill(""); veld.type(w, delay=10); veld.press("Tab"); s.rust(200)

def dienstlimiet(s, aantal):
    s.naar("Aankomstbeheer")
    sw = s.pg.locator('[role=switch][aria-label="Bovengrens per dienst actief"]')
    if sw.get_attribute("aria-checked") != "true": sw.click(); s.rust(200)
    rij = s.pg.locator(".card", has_text="Bovengrens voor de hele dienst").first
    for _ in range(40):
        nu = s.lees("S.arrival.cap")
        if nu == aantal: break
        rij.locator(".stepper button", has_text="+" if nu < aantal else "−").click(); s.rust(60)
    return s.lees("S.arrival.cap")

def naar_dienst(s, datum):
    s.naar("Reserveringen"); s.pg.locator(".datepick input[type=date]").first.fill(datum); s.rust(300)
    s.pg.locator(".dagdienst button", has_text="Dienst").click(); s.rust(350)

with sync_playwright() as p:
    print("— A. één dienst, twee kanaalvensters —")
    s = Sessie(p)
    dienst_tijden(s, "Dinsdag", "17:00", "23:00")
    online_venster(s, DI, "17:00", "21:00")
    U.t("balie 17:00–23:00, online 17:00–21:00 via de interface ingesteld",
        s.lees(f"[servicesFor('{DI}','offline').map(x=>x.f+'-'+x.t), servicesFor('{DI}','online').map(x=>x.f+'-'+x.t)]")
        == [["17:00-23:00"], ["17:00-21:00"]])
    t19 = balie_zonder_tafel(s, "Gast Negentien", 10, "19:00", "Restaurant", DI)
    t22 = balie_zonder_tafel(s, "Gast Tweeentwintig", 10, "22:00", "Restaurant", DI)
    U.t("twee balieboekingen van tien gasten (19:00 en 22:00)", bool(t19 and t22))
    naar_dienst(s, DI)
    chips = s.pg.locator('.dienstbar .chip:not([data-actie])')      # niet de knop "Toewijzen"
    U.t("het overzicht toont de dienst één keer", chips.count() == 1, s.pg.locator(".dienstbar").inner_text()[:90])
    U.t("de chip toont de envelop en het kanaalverschil",
        "17:00–23:00" in chips.first.inner_text() and "online 17:00–21:00" in chips.first.inner_text(), chips.first.inner_text())
    rijen = s.pg.evaluate("[...document.querySelectorAll('.planbody .tbl tbody tr td:nth-child(2) b')].map(e=>e.textContent.trim())")
    U.t("beide reserveringen staan onder dezelfde dienst", "Gast Negentien" in rijen and "Gast Tweeentwintig" in rijen, rijen)
    U.t("gastentotaal van de dienst is 20", s.pg.locator(".ph-tel").inner_text().replace("\n", " ").startswith("2 res · 20 gasten"),
        s.pg.locator(".ph-tel").inner_text())
    s.pg.screenshot(path=s.screenshot_pad("kanaalvensters-een-dienst.png"))
    U.t("beide kanalen zien dezelfde gebruikte dienstcapaciteit",
        s.lees(f"[serviceCap('{DI}',mins('20:00'),null,'online').nu, serviceCap('{DI}',mins('20:00'),null,'offline').nu]") == [20, 20])

    print("— B. gedeelde dienstlimiet weigert een extra boeking —")
    U.t("dienstlimiet op 20 gezet via Aankomstbeheer", dienstlimiet(s, 20) == 20)
    # de dienstlimiet is overridebaar; de weigering moet dus blijken vóór de
    # override, uit de melding die het team te zien krijgt
    n0 = s.aantal_res()
    s.naar("Reserveringen")
    s.pg.locator(".calbar button, .planhead button", has_text=re.compile(r"^\s*Reservering")).first.click(); s.rust(350)
    s.pg.locator("#draftName").type("Een Te Veel", delay=5)
    s.pg.locator(".slideover input[type=date]").first.fill(DI); s.rust(250)
    s.pg.locator(".slideover select").first.select_option("22:30"); s.rust(250)
    s.pg.locator('.slideover [data-actie="seatKies"]', has_text="Nog niet toewijzen").click(); s.rust(200)
    s.pg.get_by_role("button", name="Opslaan als reservering").click(); s.rust(400)
    ovbox = s.pg.locator(".ovbox")
    U.t("balieboeking binnen het balievenster wordt tegengehouden door de dienstlimiet",
        ovbox.count() == 1 and s.aantal_res() == n0, ovbox.inner_text()[:80] if ovbox.count() else "geen melding")
    # 20 al geboekte gasten + 2 nieuwe = 22 tegen een bovengrens van 20
    U.t("de melding noemt de dienst en de gedeelde telling",
        ovbox.count() == 1 and "Diner" in ovbox.inner_text() and "20 gasten" in ovbox.inner_text() and "nu 22" in ovbox.inner_text(),
        ovbox.inner_text()[:120] if ovbox.count() else "")
    s.pg.keyboard.press("Escape"); s.rust(200); s.sluit_paneel()
    U.t("na afbreken is er niets geboekt", s.aantal_res() == n0)
    s.widget_open(); s.w_klik("2")
    dag = s.pg.locator(f'.g-cal [data-dag="{DI}"]')
    dag.scroll_into_view_if_needed(); s.rust(100)
    U.t("de widget biedt die dienst niet meer aan (vol)", dag.get_attribute("data-status") == "vol", dag.get_attribute("data-status"))
    na_flow(s, U, "kanaalvensters")
    s.sluit()

    print("— D/E. kanalen sluiten met bestaande boekingen —")
    s = Sessie(p)
    dienst_tijden(s, "Dinsdag", "17:00", "23:00")
    a = balie_zonder_tafel(s, "Blijft Staan", 4, "19:00", "Restaurant", DI)
    s.naar("Boekbaarheid")
    s.pg.locator(".screenhead .btn-primary", has_text="Uitzondering").click(); s.rust(300)
    ed = s.pg.locator(".edwrap")
    ed.locator(".field", has_text="Van").locator("input[type=date]").fill(DI); s.rust(150)
    ed.locator(".field", has_text="Tot").locator("input[type=date]").fill(DI); s.rust(200)
    for lbl in ("Online", "Aan de balie"):
        c = ed.locator(f'[role=checkbox][aria-label="{lbl}"]')
        if c.get_attribute("aria-checked") != "true": c.click(); s.rust(150)
    U.t("beide kanalen gesloten via de interface", s.lees(f"S.avail.exceptions.some(e=>e.from==='{DI}'&&e.kind==='close'&&e.online&&e.offline)"))
    naar_dienst(s, DI)
    rijen = s.pg.evaluate("[...document.querySelectorAll('.planbody .tbl tbody tr td:nth-child(2) b')].map(e=>e.textContent.trim())")
    U.t("de reservering blijft zichtbaar onder haar dienst", "Blijft Staan" in rijen, rijen)
    U.t("en telt nog mee in de gedeelde dienstcapaciteit",
        s.lees(f"(()=>{{const c=serviceCap('{DI}',mins('19:00'),null);return c?c.nu:null}})()") == 4)
    # met beide kanalen dicht biedt de balie geen tijden meer aan voor die dag
    s.naar("Reserveringen")
    s.pg.locator(".calbar button, .planhead button", has_text=re.compile(r"^\s*Reservering")).first.click(); s.rust(350)
    s.pg.locator(".slideover input[type=date]").first.fill(DI); s.rust(300)
    opties = s.pg.locator(".slideover select").first.locator("option").all_inner_texts()
    # de keuzelijst houdt alleen de al ingevulde tijd over; er is niets te kiezen
    huidig = s.lees("S.draft.t")
    U.t("nieuwe boekingen worden geblokkeerd: geen keuze meer op die dag", [o.strip() for o in opties] == [huidig], (opties[:4], huidig))
    U.t("de engine weigert een boeking op die dag", s.lees(f"validateReservation({{date:'{DI}',t:'19:30',dur:60,pax:2,seatId:null,zoneId:S.zones[0].id}},{{channel:'offline'}}).errors.some(e=>['closed','outside-service'].includes(e.code))"))
    s.sluit_paneel()
    na_flow(s, U, "beide kanalen dicht")
    s.sluit()

    print("— F/H. middernacht, hernoemen en 'Deze dienst' —")
    s = Sessie(p)
    dienst_tijden(s, "Vrijdag", "18:00", "01:00")
    online_venster(s, VR, "18:00", "21:00")
    avond = balie_zonder_tafel(s, "Avond Zonder Tafel", 2, "22:00", "Terras", VR)
    nacht = balie_zonder_tafel(s, "Nacht Zonder Tafel", 2, "00:30", "Terras", ZA)
    naar_dienst(s, VR)
    chips = s.pg.locator(".dienstbar .chip")
    U.t("middernachtdienst staat één keer in het overzicht, met +1 en kanaalverschil",
        chips.count() >= 1 and "+1" in chips.first.inner_text() and "online" in chips.first.inner_text(), chips.first.inner_text())
    U.t("aankomst na middernacht hoort bij dezelfde dienst",
        s.lees(f"dienstSleutel(dienstOp('{ZA}',mins('00:30')))") == s.lees(f"dienstSleutel(dienstOp('{VR}',mins('22:00')))"))
    s.pg.screenshot(path=s.screenshot_pad("dienst-over-middernacht-kanaalvensters.png"))
    knop = s.pg.locator('.dienstbar [data-actie="twDienstOpen"]')
    knop.click(); s.rust(400)
    lijst = s.pg.evaluate("[...document.querySelectorAll('.tbl tbody tr[data-res]')].map(tr=>tr.dataset.res)")
    U.t("'Deze dienst' bevat de avond- én de nachtreservering", sorted(lijst) == sorted([avond, nacht]), lijst)
    s.pg.screenshot(path=s.screenshot_pad("toewijzen-deze-dienst-kanaalvensters.png"))
    gekozen = s.lees("JSON.stringify(S.twDienst)")
    dienst_tijden(s, "Vrijdag", "18:30", "01:00")
    naam = s.pg.locator(".edwrap").get_by_label("Naam van de dienst", exact=True)
    naam.click(); naam.press("Control+a"); naam.type("Nachtdienst", delay=10); naam.press("Enter"); s.rust(250)
    s.naar("Nog toe te wijzen")
    lijst2 = s.pg.evaluate("[...document.querySelectorAll('.tbl tbody tr[data-res]')].map(tr=>tr.dataset.res)")
    U.t("na hernoemen en andere tijden wijst 'Deze dienst' nog naar dezelfde dienst", sorted(lijst2) == sorted([avond, nacht]), lijst2)
    chip = s.pg.locator('[data-actie="twFilter"][data-waarde="dienst"]')
    U.t("de chip toont de nieuwe naam", "Nachtdienst" in chip.inner_text(), chip.inner_text())
    U.t("de opgeslagen selectie gebruikt de stabiele dienst-id", '"id"' in gekozen and s.lees("S.twDienst.id") == s.lees("S.week.Vrijdag.svc[0].id"))
    na_flow(s, U, "middernacht en hernoemen")
    s.sluit()

    print("— tablet met touch en mobiel —")
    for breed, hoog, wat in ((1024, 768, "tablet"), (390, 844, "mobiel")):
        s = Sessie(p, breed=breed, hoog=hoog, touch=True)
        dienst_tijden(s, "Vrijdag", "18:00", "01:00")
        a = balie_zonder_tafel(s, "Avond", 2, "22:00", "Terras", VR)
        b = balie_zonder_tafel(s, "Nacht", 2, "00:30", "Terras", ZA)
        naar_dienst(s, VR)
        knop = s.pg.locator('.dienstbar [data-actie="twDienstOpen"]')
        knop.scroll_into_view_if_needed(); knop.tap(); s.rust(400)
        lijst = s.pg.evaluate("[...document.querySelectorAll('.tbl tbody tr[data-res]')].map(tr=>tr.dataset.res)")
        U.t(f"{wat}: 'Deze dienst' met beide reserveringen", sorted(lijst) == sorted([a, b]), lijst)
        U.t(f"{wat}: geen horizontale overloop", s.pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        na_flow(s, U, wat)
        s.sluit()
U.einde()
