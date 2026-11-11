"""Echte browserflows voor "Nog toe te wijzen" (fase 4).

Balie: reserveringen zonder tafel met een expliciet gekozen zone. Lijst:
bereikbaar via de navigatie, filters op periode en zone, sortering op
aankomst, zone en groepsgrootte. Acties: voorstel toewijzen, zelf een tafel
kiezen, zone wijzigen (en geweigerd als de zone vol is), openen. Mobiel en
tablet. Alles via klikken; de toestand wordt alleen gelezen.
"""
import re, json
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow
from e2e_lib import balie_zonder_tafel as _bzt
def balie_zonder_tafel(s, naam, pax, tijd, zonenaam): return _bzt(s, naam, pax, tijd, zonenaam, DAG)

U = Uitslag("e2e-toewijzen")
DAG = "2026-09-22"

def rij_volgorde(s):
    return s.pg.evaluate("[...document.querySelectorAll('.tbl tbody tr[data-res]')].map(tr=>tr.dataset.res)")

with sync_playwright() as p:
    s = Sessie(p)
    print("— reserveringen zonder tafel, met gekozen zone —")
    a = balie_zonder_tafel(s, "Anna", 2, "19:00", "Terras")
    b = balie_zonder_tafel(s, "Bram", 6, "18:30", "Restaurant")
    c = balie_zonder_tafel(s, "Cas", 4, "20:00", "Terras")
    U.t("drie reserveringen zonder tafel aangemaakt", all([a, b, c]))
    U.t("zone expliciet gekozen aan de balie wordt opgeslagen",
        s.lees(f"[S.res.find(r=>r.id==='{a}').zoneId, S.res.find(r=>r.id==='{b}').zoneId]") == ["z1", "z2"])

    print("— bereikbaar, filters en sortering —")
    s.naar("Nog toe te wijzen")
    U.t("scherm bereikbaar via de navigatie", s.lees("S.nav") == "assign" and "Nog toe te wijzen" in s.pg.locator("h1").inner_text())
    s.pg.locator('[data-actie="twFilter"]', has_text="Komende 7 dagen").click(); s.rust(250)
    zicht = rij_volgorde(s)
    U.t("periode 'komende 7 dagen' toont de nieuwe reserveringen", all(x in zicht for x in (a, b, c)))
    s.pg.locator('[data-actie="twFilter"]', has_text="Vandaag").click(); s.rust(250)
    U.t("periode 'vandaag' toont ze niet", not any(x in rij_volgorde(s) for x in (a, b, c)))
    s.pg.locator('[data-actie="twFilter"]', has_text="Komende 7 dagen").click(); s.rust(250)
    s.pg.locator('[data-actie="twFilter"][data-veld="twZone"]', has_text="Terras").click(); s.rust(250)
    z = rij_volgorde(s)
    U.t("zonefilter Terras: alleen Terras", a in z and c in z and b not in z
        and s.lees(f"{json.dumps(z)}.every(id=>S.res.find(r=>r.id===id).zoneId==='z1')"))
    s.pg.locator('[data-actie="twFilter"][data-veld="twZone"]', has_text="Alle zones").click(); s.rust(250)
    s.pg.locator('[data-actie="twFilter"]', has_text="Groepsgrootte").click(); s.rust(250)
    v = [x for x in rij_volgorde(s) if x in (a, b, c)]
    U.t("sorteren op groepsgrootte: 6, 4, 2", v == [b, c, a], v)
    s.pg.locator('[data-actie="twFilter"]', has_text="Aankomst").click(); s.rust(250)
    v = [x for x in rij_volgorde(s) if x in (a, b, c)]
    U.t("sorteren op aankomst: 18:30, 19:00, 20:00", v == [b, a, c], v)
    s.pg.locator('[data-actie="twFilter"][data-veld="twSort"]', has_text="Zone").click(); s.rust(250)
    v = [x for x in rij_volgorde(s) if x in (a, b, c)]
    U.t("sorteren op zone: Restaurant vóór Terras", v.index(b) < v.index(a) and v.index(b) < v.index(c), v)

    print("— voorstel toewijzen —")
    s.pg.locator('[data-actie="twFilter"]', has_text="Aankomst").click(); s.rust(250)
    knop = s.pg.locator(f'tr[data-res="{b}"] [data-actie="twToewijs"]')
    voorstel = knop.get_attribute("data-seat-id") if knop.count() else None
    if knop.count(): knop.click(); s.rust(350)
    rb = s.lees(f"JSON.parse(JSON.stringify(S.res.find(r=>r.id==='{b}')))")
    U.t("voorstel toegewezen via de knop in de rij", rb["seatId"] == voorstel and rb["zoneId"] is None, rb["seatId"])
    U.t("toegewezen reservering verdwijnt uit de lijst", b not in rij_volgorde(s))
    U.t("één auditregel voor de toewijzing", sum(1 for l in rb["log"] if l["actie"] == "Tafel gewijzigd") == 1)

    print("— zelf een tafel in een andere zone kiezen: zonecapaciteit komt vrij —")
    s.pg.locator(f'tr[data-res="{a}"]').click(); s.rust(300)
    voor = s.lees(f"zoneBelasting('{DAG}',mins('19:00'),'z1',null,105)")
    chip = s.pg.locator(f'.edwrap [data-actie="twToewijs"]', has_text="Restaurant").first
    gekozen = chip.get_attribute("data-seat-id")
    chip.click(); s.rust(350)
    na = s.lees(f"zoneBelasting('{DAG}',mins('19:00'),'z1',null,105)")
    U.t("tafel uit een andere zone gekozen in het paneel", s.lees(f"S.res.find(r=>r.id==='{a}').seatId") == gekozen)
    U.t("de gereserveerde capaciteit in Terras is direct vrij", na == voor - 2, f"{voor}→{na}")

    print("— zone wijzigen, en geweigerd als de doelzone vol is —")
    s.pg.locator(f'tr[data-res="{c}"]').click(); s.rust(300)
    s.pg.locator(".edwrap").get_by_label("Zone").select_option("z2"); s.rust(300)
    rc = s.lees(f"JSON.parse(JSON.stringify(S.res.find(r=>r.id==='{c}')))")
    U.t("zone gewijzigd via het paneel", rc["zoneId"] == "z2" and rc["seatId"] is None)
    U.t("één auditregel 'Zone gewijzigd' met namen", [ (l["oud"], l["nieuw"]) for l in rc["log"] if l["actie"] == "Zone gewijzigd"] == [("Terras", "Restaurant")])
    vol1 = balie_zonder_tafel(s, "Bar vol 1", 4, "20:00", "Bar")
    vol2 = balie_zonder_tafel(s, "Bar vol 2", 4, "20:00", "Bar")
    U.t("Bar (8 stoelen) gevuld met twee keer 4", bool(vol1 and vol2))
    s.naar("Nog toe te wijzen"); s.pg.locator('[data-actie="twFilter"]', has_text="Komende 7 dagen").click(); s.rust(250)
    s.pg.locator(f'tr[data-res="{c}"]').click(); s.rust(300)
    s.pg.locator(".edwrap").get_by_label("Zone").select_option("z3"); s.rust(300)
    rc2 = s.lees(f"JSON.parse(JSON.stringify(S.res.find(r=>r.id==='{c}')))")
    U.t("naar volle zone geweigerd: zone en reservering intact", rc2["zoneId"] == "z2" and rc2["log"] == rc["log"])
    U.t("keuzelijst toont weer de echte zone", s.pg.locator(".edwrap").get_by_label("Zone").input_value() == "z2")

    print("— annuleren geeft zonecapaciteit direct vrij —")
    voor = s.lees(f"zoneBelasting('{DAG}',mins('20:00'),'z3',null,105)")
    s.pg.locator(f'tr[data-res="{vol1}"]').click(); s.rust(300)
    s.pg.locator(".edwrap").get_by_role("button", name="Reservering openen").click(); s.rust(450)
    U.t("'openen' toont de reservering in Reserveringen", s.lees("S.nav") == "res" and s.lees("S.resSel") == vol1 and s.lees("dateFor()") == DAG)
    s.meer_actie("Annuleren"); s.sluit_paneel()
    U.t("geannuleerd", s.lees(f"S.res.find(r=>r.id==='{vol1}').st") == "gean")
    U.t("capaciteit Bar direct vrij", s.lees(f"zoneBelasting('{DAG}',mins('20:00'),'z3',null,105)") == voor - 4)
    na_flow(s, U, "toewijzen desktop")
    s.sluit()

    print("— mobiel 390×844 en tablet 1024×768 (touch) —")
    for breed, hoog, wat in ((390, 844, "mobiel"), (1024, 768, "tablet")):
        s = Sessie(p, breed=breed, hoog=hoog, touch=True)
        ids = [balie_zonder_tafel(s, f"{wat} {i}", 2, t, "Terras") for i, t in enumerate(("19:00", "19:30"))]
        s.naar("Nog toe te wijzen")
        s.pg.locator('[data-actie="twFilter"]', has_text="Komende 7 dagen").tap(); s.rust(300)
        U.t(f"{wat}: lijst zichtbaar", all(s.pg.locator(f'tr[data-res="{x}"]').count() for x in ids if x))
        U.t(f"{wat}: geen horizontale overloop van de pagina", s.pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        knop = s.pg.locator(f'tr[data-res="{ids[0]}"] [data-actie="twToewijs"]')
        knop.scroll_into_view_if_needed(); knop.tap(); s.rust(400)
        U.t(f"{wat}: voorstel toewijzen met een tik", bool(s.lees(f"S.res.find(r=>r.id==='{ids[0]}').seatId")))
        na_flow(s, U, wat)
        s.sluit()
U.einde()
