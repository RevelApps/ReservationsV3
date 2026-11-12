"""Echte browserflow: een aanbieding volledig via de zichtbare editor.

Dinsdag en woensdag, 17:30–18:30, 2–6 gasten, 22 t/m 23 september.
Daarna in de widget: zichtbaar binnen alle grenzen, onzichtbaar erbuiten,
uitschakelen werkt, en een wijziging in de editor werkt direct door.
"""
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow

U = Uitslag("e2e-aanbod")
NAAM = "Dinsdagdeal"

def zichtbaar(s, pax, dag, tijd):
    """staat de aanbieding in de widget bij deze keuze?"""
    if not s.w_tot_tijd(pax, dag, tijd): return None
    return s.pg.locator(".g-opt", has_text=NAAM).count() > 0

with sync_playwright() as p:
    s = Sessie(p)
    s.naar("Aanbiedingen")
    n0 = s.lees("S.offers.length")
    s.pg.locator(".screenhead .btn-primary", has_text="Aanbieding").click(); s.rust(300)
    U.t("nieuwe aanbieding aangemaakt", s.lees("S.offers.length") == n0 + 1)
    nieuw = s.lees("JSON.parse(JSON.stringify(S.offers[S.offers.length-1]))")
    U.t("nieuwe aanbieding heeft direct een compleet model",
        all(k in nieuw for k in ("dagen","from","to","minPax","maxPax","van","tot","on","online","archived")) and nieuw["on"] is False)
    oid = nieuw["id"]
    ed = s.pg.locator(".edwrap")
    veld = ed.locator(".field", has_text="Naam").locator("input").first
    veld.click(); veld.fill(""); veld.type(NAAM, delay=10); veld.press("Tab"); s.rust(200)
    oms = ed.locator("textarea").first
    oms.click(); oms.type("Drie gangen op dinsdag en woensdag.", delay=3); oms.press("Tab"); s.rust(150)
    for dag in ("dinsdag", "woensdag"):
        ed.get_by_role("button", name=dag, exact=True).click(); s.rust(150)
    for label, waarde in (("Aankomst vanaf", "17:30"), ("Aankomst tot en met", "18:30")):
        v = ed.get_by_label(label, exact=True); v.click(); v.fill(""); v.type(waarde, delay=20); v.press("Tab"); s.rust(200)
    ed.get_by_role("button", name="Minimum verhogen").click(); s.rust(150)
    for _ in range(6): ed.get_by_role("button", name="Maximum verhogen").click(); s.rust(80)
    ed.locator(".field", has_text="Loopt vanaf").locator("input[type=date]").fill("2026-09-22"); s.rust(200)
    ed.locator(".field", has_text="Loopt tot en met").locator("input[type=date]").fill("2026-09-23"); s.rust(200)
    o = s.lees(f"JSON.parse(JSON.stringify(aanbodVan('{oid}')))")
    U.t("model uit de editor", o["name"] == NAAM and o["dagen"] == [2, 3] and o["from"] == "17:30" and o["to"] == "18:30"
        and o["minPax"] == 2 and o["maxPax"] == 6 and o["van"] == "2026-09-22" and o["tot"] == "2026-09-23", o)
    wanneer = ed.locator(".edtitle .meta").inner_text()
    U.t("samenvatting gegenereerd uit het model", wanneer.startswith("Di, wo · 17:30–18:30 · 2–6 gasten"), wanneer)
    s.schakel(f"Aanbieding {NAAM} actief", True)
    U.t("aanbieding actief", s.lees(f"aanbodVan('{oid}').on"))

    print("— widget —")
    U.t("binnen venster zichtbaar (di 22 sep 17:45, 2p)", zichtbaar(s, 2, "di 22 sep", "17:45") is True)
    U.t("buiten tijdvenster onzichtbaar (19:00)", zichtbaar(s, 2, "di 22 sep", "19:00") is False)
    U.t("verkeerde weekdag onzichtbaar (do 24 sep)", zichtbaar(s, 2, "do 24 sep", "17:45") is False)
    U.t("verkeerde groepsgrootte onzichtbaar (7p)", zichtbaar(s, 7, "di 22 sep", "17:45") is False)
    U.t("buiten de periode onzichtbaar (di 29 sep)", zichtbaar(s, 2, "di 29 sep", "17:45") is False)

    print("— boeken telt, mislukken niet —")
    s.naar("Aanbiedingen"); s.rij(NAAM)
    teller0 = s.lees(f"aanbodGebruik(aanbodVan('{oid}')).maand")
    s.w_tot_tijd(2, "di 22 sep", "17:45"); s.w_klik(NAAM); s.w_gegevens("Deal Gast", "deal@test.nl")
    s.pg.locator(".g-cta").dblclick(); s.rust(500)
    r = s.laatste()
    U.t("geboekt met het aanbieding-id", r["arr"] == oid, r["arr"])
    U.t("dubbelklik telt één keer", s.lees(f"aanbodGebruik(aanbodVan('{oid}')).maand") == teller0 + 1)
    s.naar("Aanbiedingen")
    rij = s.pg.locator(".tbl tbody tr", has_text=NAAM).first.inner_text()
    U.t("teller in de lijst toont het nieuwe aantal", str(teller0 + 1) in rij, rij.replace("\n", " ")[:80])

    print("— uitschakelen en direct wijzigen —")
    s.rij(NAAM); s.schakel(f"Aanbieding {NAAM} actief", False)
    U.t("uitgeschakeld onzichtbaar", zichtbaar(s, 2, "wo 23 sep", "17:45") is False)
    s.naar("Aanbiedingen"); s.rij(NAAM); s.schakel(f"Aanbieding {NAAM} actief", True)
    U.t("weer aan: zichtbaar op woensdag", zichtbaar(s, 2, "wo 23 sep", "17:45") is True)
    s.naar("Aanbiedingen"); s.rij(NAAM)
    s.pg.locator(".edwrap").locator(".field", has_text="Loopt tot en met").locator("input[type=date]").fill("2026-09-30"); s.rust(200)
    s.pg.locator(".edwrap").get_by_role("button", name="donderdag", exact=True).click(); s.rust(200)
    U.t("wijziging werkt direct door (do 24 sep zichtbaar)", zichtbaar(s, 2, "do 24 sep", "17:45") is True)

    print("— bewaking —")
    s.naar("Aanbiedingen"); s.rij(NAAM)
    tot = s.pg.locator(".edwrap").get_by_label("Aankomst tot en met", exact=True)
    tot.click(); tot.fill(""); tot.type("25:00", delay=20); tot.press("Tab"); s.rust(250)
    U.t("ongeldige tijd zet de aanbieding uit", not s.lees(f"aanbodVan('{oid}').on"))
    U.t("melding in de editor", "uu:mm" in s.pg.locator(".edwrap").inner_text())
    tot = s.pg.locator(".edwrap").get_by_label("Aankomst tot en met", exact=True)
    tot.click(); tot.fill(""); tot.type("01:00", delay=20); tot.press("Tab"); s.rust(250)
    vanaf = s.pg.locator(".edwrap").get_by_label("Aankomst vanaf", exact=True)
    vanaf.click(); vanaf.fill(""); vanaf.type("22:00", delay=20); vanaf.press("Tab"); s.rust(250)
    s.schakel(f"Aanbieding {NAAM} actief", True)
    U.t("venster over middernacht kan aan", s.lees(f"aanbodVan('{oid}').on"))
    U.t("over middernacht: 22:30 geldig, 21:30 niet",
        s.lees(f"geldigeAanbiedingen('2026-09-22', mins('22:30'), 2, 'online').some(o=>o.id==='{oid}') && !geldigeAanbiedingen('2026-09-22', mins('21:30'), 2, 'online').some(o=>o.id==='{oid}')"))
    s.pg.locator(".edwrap").locator(".field", has_text="Loopt vanaf").locator("input[type=date]").fill("2026-10-05"); s.rust(250)
    U.t("omgekeerd datumbereik zet hem uit", not s.lees(f"aanbodVan('{oid}').on"))
    U.t("melding over de periode", "eindigt vóór" in s.pg.locator(".edwrap").inner_text())

    ok, fouten = s.geen_fouten()
    U.t("geen JavaScript-fouten of unhandled rejections", ok, fouten[:3] if fouten else "")
    na_flow(s, U, "aanbod")
    s.sluit()
U.einde()
