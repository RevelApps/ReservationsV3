"""Echte browserflows voor ronde 13.

Kanaalbeleid en bovengrens per weekdienst via de diensteditor, de precedence
met een datumuitzondering, een dienst archiveren in plaats van verwijderen,
en een configuratiewijziging die een bestaande reservering ongemoeid laat maar
het conflict zichtbaar maakt.
"""
import re
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow, balie_zonder_tafel

U = Uitslag("e2e-ronde13")
DI = "2026-09-22"

def dienst_open(s, dag="Dinsdag"):
    s.naar("Openingstijden")
    rij = s.pg.locator(".wk span.d", has_text=re.compile(rf"^\s*{dag}\s*$")).locator("xpath=following-sibling::span[1]")
    rij.locator("button.svc").first.click(); s.rust(300)
    return s.pg.locator(".edwrap")

def tijd(ed, label, waarde, s):
    v = ed.get_by_label(label, exact=True); v.click(); v.fill(""); v.type(waarde, delay=10); v.press("Tab"); s.rust(200)

with sync_playwright() as p:
    s = Sessie(p)
    print("— kanaalbeleid op de weekdienst —")
    ed = dienst_open(s)
    tijd(ed, "Eerste aankomst", "17:00", s); tijd(ed, "Laatste aankomst", "00:00", s)
    ed = dienst_open(s)
    ed.locator("select").nth(0).select_option("eigen"); s.rust(250)     # balie
    ed = dienst_open(s)
    tijd(ed, "Balie en walk-in laatste aankomst", "23:30", s)
    ed = dienst_open(s)
    ed.locator("select").nth(1).select_option("eigen"); s.rust(250)     # online
    ed = dienst_open(s)
    tijd(ed, "Online laatste aankomst", "21:30", s)
    svc = s.lees("(()=>{const x=normSvc(S.week.Dinsdag.svc[0]);return [x.f,x.t,x.kanalen.offline,x.kanalen.online]})()")
    U.t("weekdienst 17:00–00:00 met eigen kanaalvensters", svc[0] == "17:00" and svc[1] == "00:00"
        and svc[2]["tot"] == "23:30" and svc[3]["tot"] == "21:30", svc)
    U.t("één operationele dienst, niet twee", s.lees(f"dienstenVanDag('{DI}').length") == 1)
    U.t("de dienst blijft 17:00–00:00", s.lees(f"dienstenVanDag('{DI}').map(x=>x.f+'-'+x.t)") == ["17:00-00:00"])
    U.t("online mag tot 21:30, de balie tot 23:30",
        s.lees(f"[servicesFor('{DI}','online').map(x=>x.t), servicesFor('{DI}','offline').map(x=>x.t)]") == [["21:30"], ["23:30"]])
    s.naar("Reserveringen"); s.pg.locator(".datepick input[type=date]").first.fill(DI); s.rust(300)
    s.pg.locator(".dagdienst button", has_text="Dienst").click(); s.rust(350)
    chip = s.pg.locator('.dienstbar .chip:not([data-actie])').first
    U.t("de dienstbalk toont één dienst met het kanaalverschil",
        "17:00–00:00" in chip.inner_text() and "online 17:00–21:30" in chip.inner_text(), chip.inner_text())
    s.pg.screenshot(path=s.screenshot_pad("kanaalbeleid-weekdienst.png"))

    print("— bovengrens per dienst —")
    ed = dienst_open(s)
    ed.locator("select").nth(2).select_option("eigen"); s.rust(250)
    ed = dienst_open(s)
    veld = ed.get_by_label(re.compile("^Bovengrens voor"))
    veld.click(); veld.fill(""); veld.type("12", delay=15); veld.press("Tab"); s.rust(250)
    U.t("eigen bovengrens van 12 gasten opgeslagen", s.lees("normSvc(S.week.Dinsdag.svc[0]).cap") == {"modus": "eigen", "waarde": 12})
    U.t("de dienstlimiet gebruikt die waarde", s.lees(f"(()=>{{const c=serviceCap('{DI}',mins('19:00'),null);return c?c.max:null}})()") == 12)
    a = balie_zonder_tafel(s, "Tien Gasten", 10, "19:00", "Restaurant", DI)
    U.t("tien gasten geboekt", bool(a))
    # de dienstlimiet is overridebaar; de weigering blijkt vóór de override
    n0 = s.aantal_res()
    s.naar("Reserveringen")
    s.pg.locator(".calbar button, .planhead button", has_text=re.compile(r"^\s*Reservering")).first.click(); s.rust(350)
    s.pg.locator("#draftName").type("Nog Vier", delay=5)
    s.pg.locator(".slideover input[type=date]").first.fill(DI); s.rust(250)
    s.pg.locator(".slideover select").first.select_option("20:00"); s.rust(250)
    for _ in range(4 - s.lees("S.draft.pax")):
        s.pg.locator(".slideover .field", has_text="Personen").locator("button", has_text="+").click(); s.rust(60)
    s.pg.locator('.slideover [data-actie="seatKies"]', has_text="Nog niet toewijzen").click(); s.rust(200)
    s.pg.get_by_role("button", name="Opslaan als reservering").click(); s.rust(400)
    ovbox = s.pg.locator(".ovbox")
    U.t("vier gasten erbij wordt tegengehouden door de dienstlimiet (10 + 4 > 12)",
        ovbox.count() == 1 and s.aantal_res() == n0 and "12 gasten" in ovbox.inner_text(),
        ovbox.inner_text()[:90] if ovbox.count() else "geen melding")
    s.pg.keyboard.press("Escape"); s.rust(200); s.sluit_paneel()

    print("— datumuitzondering gaat boven het weekbeleid —")
    s.naar("Boekbaarheid")
    s.pg.locator(".screenhead .btn-primary", has_text="Uitzondering").click(); s.rust(300)
    ex = s.pg.locator(".edwrap")
    ex.locator(".field", has_text="Van").locator("input[type=date]").fill(DI); s.rust(150)
    ex.locator(".field", has_text="Tot en met").locator("input[type=date]").fill(DI); s.rust(150)
    ex.locator("button", has_text="Tijden aanpassen").click(); s.rust(300)
    online = ex.locator('[role=checkbox][aria-label="Online"]')
    if online.get_attribute("aria-checked") != "true": online.click(); s.rust(150)
    balie = ex.locator('[role=checkbox][aria-label="Aan de balie"]')
    if balie.get_attribute("aria-checked") == "true": balie.click(); s.rust(150)
    kaart = ex.locator(".shiftcard").first
    kaart.locator("select").select_option("overschrijven"); s.rust(250)
    veld = kaart.locator('[aria-label$="laatste aankomst"]'); veld.click(); veld.fill(""); veld.type("19:00", delay=10); veld.press("Tab"); s.rust(250)
    U.t("uitzondering wint: online tot 19:00 in plaats van 21:30", s.lees(f"servicesFor('{DI}','online').map(x=>x.t)") == ["19:00"])
    U.t("de balie houdt zijn weekbeleid tot 23:30", s.lees(f"servicesFor('{DI}','offline').map(x=>x.t)") == ["23:30"])
    kaart.locator("select").select_option("overnemen"); s.rust(250)
    U.t("'overnemen' valt terug op het weekbeleid (21:30)", s.lees(f"servicesFor('{DI}','online').map(x=>x.t)") == ["21:30"])
    kaart.locator("select").select_option("dicht"); s.rust(250)
    U.t("'gesloten' sluit alleen online", s.lees(f"[servicesFor('{DI}','online').length, servicesFor('{DI}','offline').length]") == [0, 1])
    U.t("de dienst blijft in het operationele overzicht staan", s.lees(f"dienstenVanDag('{DI}').length") == 1)

    print("— configuratie wijzigen laat reserveringen ongemoeid —")
    voor = s.lees(f"JSON.stringify(S.res.find(r=>r.id==='{a}'))")
    ed = dienst_open(s)
    tijd(ed, "Eerste aankomst", "21:00", s)
    U.t("de reservering is niet gewijzigd", s.lees(f"JSON.stringify(S.res.find(r=>r.id==='{a}'))") == voor)
    codes = s.lees(f"conflictenVoor(S.res.find(r=>r.id==='{a}'))")
    U.t("het conflict heet SERVICE_TIME_CONFLICT", "SERVICE_TIME_CONFLICT" in codes, codes)
    s.open_blok(a) if s.lees(f"dienstOp('{DI}',mins('19:00'))") else None
    s.naar("Reserveringen"); s.pg.locator(".datepick input[type=date]").first.fill(DI); s.rust(300)
    s.pg.locator(".dagdienst button", has_text="Dag").click(); s.rust(300)
    s.pg.locator(".ph-right .iconseg button[aria-label='Lijst']").click(); s.rust(250)
    s.pg.locator(".planbody .tbl tbody tr", has_text="Tien Gasten").first.click(); s.rust(400)
    paneel = s.pg.locator(".slideover").inner_text()
    U.t("de editor toont de conflictcode en zegt dat er niets is gewijzigd",
        "SERVICE_TIME_CONFLICT" in paneel and "niet gewijzigd" in paneel, paneel[:120].replace("\n", " "))
    s.pg.screenshot(path=s.screenshot_pad("conflict-na-configuratiewijziging.png"))
    s.sluit_paneel()

    print("— dienst archiveren in plaats van verwijderen —")
    ed = dienst_open(s)
    tijd(ed, "Eerste aankomst", "17:00", s)          # het team draait de tijdwijziging terug
    U.t("na herstel van de tijden is het conflict weg", s.lees(f"conflictenVoor(S.res.find(r=>r.id==='{a}'))") == [])
    ed = dienst_open(s)
    ed.locator(".btn-danger", has_text="Dienst verwijderen").click(); s.rust(300)
    U.t("verwijderen geweigerd zolang er reserveringen zijn", s.lees("S.week.Dinsdag.svc.length") == 1)
    U.t("de melding wijst op archiveren", "Archiveer" in s.pg.locator("#toast").inner_text(), s.pg.locator("#toast").inner_text()[:80])
    ed = dienst_open(s)
    ed.locator("button", has_text="Dienst archiveren").click(); s.rust(300)
    U.t("dienst gearchiveerd", s.lees("normSvc(S.week.Dinsdag.svc[0]).actief") is False)
    U.t("niet meer boekbaar, wel nog ingedeeld en meetellend",
        s.lees(f"servicesFor('{DI}','offline').length") == 0 and s.lees(f"!!dienstVan(S.res.find(r=>r.id==='{a}'))"))
    na_flow(s, U, "ronde 13")
    s.sluit()
U.einde()
