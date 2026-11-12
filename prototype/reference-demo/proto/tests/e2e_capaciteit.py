"""Echte browserflows voor zonecapaciteit bij gemengde boekingen (ronde 10, punt 1).

Een zone met één tafel van vier plaatsen, aangemaakt via Tafels & zones.
Overboeken uit. Vier gasten zonder tafel in die zone; daarna vier gasten op
die tafel aan de balie: geweigerd, met een duidelijke melding (screenshot).
Na annuleren kan het wel. Een bestaande reservering zonder tafel kan de tafel
krijgen zonder extra capaciteit.
"""
import re
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow, balie_zonder_tafel

U = Uitslag("e2e-capaciteit")
DAG = "2026-09-22"

with sync_playwright() as p:
    s = Sessie(p)
    print("— zone met één tafel van vier via de interface —")
    s.naar("Tafels & zones"); s.pg.get_by_role("button", name="Zones", exact=True).click(); s.rust(250)
    s.pg.locator(".screenhead .btn-primary", has_text="Zone").click(); s.rust(300)
    zid = s.lees("S.zoneSel")
    naam = s.pg.locator(".edwrap").get_by_label("Naam van de zone")
    naam.click(); naam.type("Kamer", delay=15); naam.press("Enter"); s.rust(250)
    U.t("zone 'Kamer' aangemaakt door te typen", s.lees(f"zoneById('{zid}').name") == "Kamer")
    s.pg.locator(".edwrap").get_by_role("button", name="Naar tafels").click(); s.rust(250)
    s.pg.locator(".screenhead .btn-primary", has_text="Tafel").click(); s.rust(300)
    tid = s.lees(f"zoneById('{zid}').tables[0].id")
    tn = s.pg.locator(".edwrap").get_by_label("Naam of nummer", exact=True)
    tn.click(); tn.press("Control+a"); tn.type("K1", delay=15); tn.press("Enter"); s.rust(250)
    U.t("tafel hernoemd naar K1", s.lees(f"tableById('{tid}').n") == "K1")
    stap = s.pg.locator(".edwrap .stepper", has_text="gasten").first
    for _ in range(2): stap.locator("button", has_text="+").click(); s.rust(100)
    U.t("één tafel van vier plaatsen", s.lees(f"zoneById('{zid}').tables.length") == 1 and s.lees(f"tableById('{tid}').s") == 4)
    U.t("overboeken staat uit", s.lees("S.gen.overbookOn") is False)

    print("— eerst vier zonder tafel, dan vier op de tafel —")
    a = balie_zonder_tafel(s, "Vier zonder tafel", 4, "19:00", "Kamer", DAG)
    U.t("vier gasten zonder tafel in Kamer geboekt", bool(a) and s.lees(f"S.res.find(r=>r.id==='{a}').zoneId") == zid)
    s.naar("Reserveringen"); n0 = s.aantal_res()
    s.pg.locator(".calbar button, .planhead button", has_text=re.compile(r"^\s*Reservering")).first.click(); s.rust(350)
    s.pg.locator(".slideover input[type=date]").first.fill(DAG); s.rust(250)
    s.pg.locator(".slideover select").first.select_option("19:00"); s.rust(250)
    for _ in range(4 - s.lees("S.draft.pax")):
        s.pg.locator(".slideover .field", has_text="Personen").locator("button", has_text="+").click(); s.rust(50)
    U.t("K1 is fysiek vrij maar wordt niet als keuze aangeboden (zone vol)",
        s.lees(f"seatFree('{DAG}',mins('19:00'),105,'{tid}',null)") and s.pg.locator(f'.slideover [data-actie="seatKies"][data-seat-id="{tid}"]').count() == 0)
    s.sluit_paneel()
    # de gastvrouw klikt toch direct in de rij van K1 om 19:00 in de tijdmatrix
    s.naar("Reserveringen"); s.pg.locator(".datepick input[type=date]").first.fill(DAG); s.rust(350)
    s.pg.locator(".zoneseg button", has_text="Kamer").click(); s.rust(300)
    lane = s.pg.locator(f'.mx-lane[data-seat="{tid}"]')
    lane.scroll_into_view_if_needed(); s.rust(150)
    van, stap = s.pg.evaluate("[+document.getElementById('mxWrap').dataset.van, +document.getElementById('mxWrap').dataset.stap]")
    x = (19*60 - van) / stap * 64 + 10
    s.pg.evaluate(f"document.getElementById('mxWrap').scrollLeft = {max(0, x - 300)}"); s.rust(200)
    bb = lane.bounding_box()
    s.pg.mouse.click(bb["x"] + x, bb["y"] + bb["height"]/2); s.rust(450)
    U.t("klik in de K1-rij om 19:00 opent een nieuwe reservering op K1", s.lees("S.draft && S.draft.seatId") == tid and s.lees("S.draft.t") == "19:00", s.lees("S.draft ? [S.draft.seatId, S.draft.t] : null"))
    s.pg.locator("#draftName").type("Vier op de tafel", delay=5)
    for _ in range(4 - s.lees("S.draft.pax")):
        s.pg.locator(".slideover .field", has_text="Personen").locator("button", has_text="+").click(); s.rust(50)
    melding = s.pg.locator(".slideover .vmsg.fout").all_inner_texts()
    U.t("de editor toont de capaciteitsfout al vóór opslaan", any("al vol" in m for m in melding), melding[:1])
    s.pg.get_by_role("button", name="Opslaan als reservering").click(); s.rust(350)
    toast = s.pg.locator("#toast").inner_text()
    s.pg.evaluate("(()=>{const b=document.querySelector('.slideover .pbody');if(b)b.scrollTop=0;})()"); s.rust(150)
    s.pg.screenshot(path=s.screenshot_pad("geweigerd-zonecapaciteit.png"))
    U.t("opslaan geweigerd: geen nieuwe reservering", s.aantal_res() == n0)
    U.t("melding noemt de zone en de gereserveerde plaatsen", "Kamer" in toast and "al vol" in toast and "4 van 4" in toast, toast)
    s.sluit_paneel()

    print("— een bestaande reservering de tafel geven kost niets extra —")
    s.naar("Nog toe te wijzen"); s.pg.locator('[data-actie="twFilter"]', has_text="Komende 7 dagen").click(); s.rust(250)
    s.pg.locator(f'tr[data-res="{a}"]').click(); s.rust(300)
    s.pg.locator(f'.edwrap [data-actie="twToewijs"][data-seat-id="{tid}"]').click(); s.rust(350)
    U.t("reservering zonder tafel krijgt K-tafel", s.lees(f"S.res.find(r=>r.id==='{a}').seatId") == tid)
    U.t("zonebelasting blijft 4", s.lees(f"zoneBelasting('{DAG}',mins('19:00'),'{zid}',null,105)") == 4)

    print("— na annuleren is er weer plaats —")
    s.open_blok(a); s.meer_actie("Annuleren"); s.sluit_paneel()
    b = balie_zonder_tafel(s, "Nu wel", 4, "19:00", "Kamer", DAG, met_tafel=tid)
    U.t("na annuleren kan de tafel wel", bool(b))
    c = balie_zonder_tafel(s, "Daarna zonder tafel", 1, "19:00", "Kamer", DAG)
    U.t("omgekeerde volgorde: daarna zelfs één gast zonder tafel geweigerd", c is None)
    na_flow(s, U, "capaciteit")
    s.sluit()
U.einde()
