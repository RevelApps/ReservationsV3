"""Echte browserflows voor de datumkeuze van de gast (ronde 10, punt 2).

Kalender met maandnavigatie in de widget. Getest via zichtbare bediening:
een datum voorbij de twaalfde open dag, een datum meer dan zestig dagen
vooruit, de laatste toegestane en de eerste verboden datum, maand- en
jaarwisseling, een lange sluiting, 'vol voor deze groep', toetsenbord, touch,
behoud van groepsgrootte en het ongeldig worden van een gekozen tijd.
"""
import re
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow

U = Uitslag("e2e-kalender")

def kal(s): return s.pg.locator(".g-cal")
def kop(s): return s.pg.locator(".g-cal-kop").inner_text().strip().lower() if s.pg.locator(".g-cal-kop").count() else ""
def dag(s, iso): return s.pg.locator(f'.g-cal [data-dag="{iso}"]')
def status(s, iso):
    d = dag(s, iso)
    return (d.get_attribute("data-status"), d.get_attribute("aria-disabled")) if d.count() else (None, None)
def naar_maand(s, doel, max_klik=8):
    for _ in range(max_klik):
        if doel in kop(s): return True
        knop = s.pg.get_by_role("button", name="Volgende maand")
        if not knop.count() or knop.get_attribute("aria-disabled") == "true": return False
        knop.click(); s.rust(200)
    return doel in kop(s)
def klik_dag(s, iso):
    """echte muisklik op de dag, ook als die aria-disabled is (een gebruiker kan
    er gewoon op klikken; Playwright zou op 'enabled' blijven wachten)"""
    d = dag(s, iso); d.scroll_into_view_if_needed(); s.rust(100)
    bb = d.bounding_box(); s.pg.mouse.click(bb["x"] + bb["width"]/2, bb["y"] + bb["height"]/2); s.rust(250)
def kies(s, iso):
    klik_dag(s, iso)
    return s.lees("S.guest.date") == iso

with sync_playwright() as p:
    s = Sessie(p)
    s.widget_open()
    U.t("kalender aanwezig in de widget", kal(s).count() == 1)
    U.t("kalender begint bij de huidige maand", "september 2026" in kop(s), kop(s))
    U.t("snelknoppen blijven bestaan", s.pg.locator(".g-opt", has_text=re.compile(r"^\s*morgen\s*$")).count() == 1)

    print("— voorbij de twaalfde open dag —")
    twaalf = s.lees("Array.from({length:60},(_,i)=>isoAdd(S.today,i)).filter(d=>isOpenOn(d,'online'))[12]")
    naar_maand(s, "oktober 2026" if twaalf >= "2026-10-01" else "september 2026")
    U.t(f"dertiende open dag ({twaalf}) kiesbaar via de kalender", status(s, twaalf) == ("boekbaar", "false") and kies(s, twaalf), status(s, twaalf))
    s.w_cta()
    U.t("tijden beschikbaar op die datum", len(s.w_tijden()) > 0)

    print("— meer dan zestig dagen vooruit (horizon 90) —")
    s.widget_open()
    U.t("horizon staat op 90 dagen", s.lees("S.rules.horizon") == 90)
    ver = "2026-11-24"      # dinsdag, 66 dagen vooruit
    U.t("naar november via 'Volgende maand'", naar_maand(s, "november 2026"), kop(s))
    U.t(f"{ver} (66 dagen) is boekbaar en kiesbaar", status(s, ver) == ("boekbaar", "false") and kies(s, ver), status(s, ver))
    U.t("gekozen dag is gemarkeerd", dag(s, ver).get_attribute("aria-pressed") == "true")
    dag(s, ver).scroll_into_view_if_needed(); s.pg.evaluate("document.querySelector('.g-cal').scrollIntoView({block:'center'})"); s.rust(200)
    s.pg.screenshot(path=s.screenshot_pad("datum-66-dagen-vooruit.png"))
    s.w_cta()
    t66 = s.w_tijden()
    U.t("tijden op die datum", len(t66) > 0, t66[:3])

    print("— laatste toegestane en eerste verboden datum —")
    s.widget_open()
    laatste = s.lees("isoAdd(S.today,S.rules.horizon)"); verboden = s.lees("isoAdd(S.today,S.rules.horizon+1)")
    naar_maand(s, "december 2026")
    U.t(f"laatste datum {laatste} boekbaar", status(s, laatste) == ("boekbaar", "false") and kies(s, laatste), status(s, laatste))
    U.t(f"eerstvolgende datum {verboden} buiten de boekingsperiode", status(s, verboden) == ("buiten", "true"), status(s, verboden))
    klik_dag(s, verboden)
    U.t("klik op een verboden datum verandert niets", s.lees("S.guest.date") == laatste)
    U.t("'Volgende maand' uitgeschakeld na de laatste boekbare maand", s.pg.get_by_role("button", name="Volgende maand").get_attribute("aria-disabled") == "true")

    print("— jaarwisseling (horizon 120 via Reserveringsregels) —")
    s.naar("Reserveringsregels"); s.rij("Online boeken")
    s.stepper("Hoe ver vooruit", "+", 1)
    U.t("horizon via de stepper naar 120", s.lees("S.rules.horizon") == 120)
    s.widget_open()
    U.t("naar januari 2027", naar_maand(s, "januari 2027"), kop(s))
    U.t("2027-01-12 boekbaar en kiesbaar", kies(s, "2027-01-12"))
    s.pg.get_by_role("button", name="Vorige maand").click(); s.rust(200)
    U.t("terug naar december 2026", "december 2026" in kop(s))

    print("— lange sluiting —")
    s.laad(); s.naar("Boekbaarheid")
    s.pg.locator(".screenhead .btn-primary", has_text="Uitzondering").click(); s.rust(300)
    ed = s.pg.locator(".edwrap")
    ed.locator(".field", has_text="Van").locator("input[type=date]").fill("2026-10-01"); s.rust(150)
    ed.locator(".field", has_text="Tot").locator("input[type=date]").fill("2026-11-15"); s.rust(200)
    s.widget_open(); naar_maand(s, "oktober 2026")
    okt = s.pg.evaluate("[...document.querySelectorAll('.g-cal [data-dag^=\"2026-10\"]')].map(e=>e.dataset.status)")
    U.t("heel oktober 'gesloten'", len(okt) == 31 and set(okt) == {"gesloten"}, set(okt))
    naar_maand(s, "november 2026")
    U.t("17 november na de sluiting boekbaar", status(s, "2026-11-17")[0] == "boekbaar" and kies(s, "2026-11-17"))

    print("— vol voor deze groep, lege toestand —")
    s.laad(); s.widget_open()
    s.w_klik("16")
    st = s.pg.evaluate("[...document.querySelectorAll('.g-cal [data-status]')].map(e=>e.dataset.status)")
    U.t("16 gasten: open dagen tonen 'vol', niet 'gesloten'", "vol" in st and "boekbaar" not in st, sorted(set(st)))
    U.t("groepsgrootte blijft bij maandnavigatie", naar_maand(s, "oktober 2026") and s.lees("S.guest.pax") == 16)
    body = s.pg.locator(".g-card, body").first.inner_text()
    U.t("lege toestand legt uit en wijst een uitweg", "16 gasten" in body and ("aanvraag" in body or "bel" in body.lower() or "kleiner" in body))
    U.t("geen doodlopende knop: 'Kies een tijd' niet actief zonder boekbare datum",
        s.pg.locator(".g-cta", has_text="Kies een tijd").get_attribute("aria-disabled") == "true")

    print("— tijd ongeldig na wijziging van groep —")
    s.laad(); s.widget_open(); s.w_klik("2"); klik_dag(s, "2026-09-22"); s.w_cta()
    s.w_klik(s.w_tijden()[0]); gekozen = s.lees("S.guest.time")
    s.pg.get_by_text("← Andere datum").click(); s.rust(200)
    s.w_klik("16")
    U.t("gekozen tijd vervalt als die voor de nieuwe groep niet past", gekozen and s.lees("S.guest.time") is None)

    print("— toetsenbord en touch —")
    s.laad(); s.widget_open()
    dag(s, "2026-09-22").focus(); s.pg.keyboard.press("ArrowRight"); s.rust(150)
    U.t("pijl rechts: focus naar de volgende dag", s.pg.evaluate("document.activeElement.dataset.dag") == "2026-09-23")
    s.pg.keyboard.press("ArrowDown"); s.rust(150)
    U.t("pijl omlaag: focus een week verder", s.pg.evaluate("document.activeElement.dataset.dag") == "2026-09-30")
    s.pg.keyboard.press("ArrowDown"); s.rust(250)
    U.t("pijl omlaag over de maandgrens: kalender bladert mee", s.pg.evaluate("document.activeElement.dataset.dag") == "2026-10-07" and "oktober 2026" in kop(s))
    s.pg.keyboard.press("Enter"); s.rust(200)
    U.t("Enter kiest de datum", s.lees("S.guest.date") == "2026-10-07")
    na_flow(s, U, "kalender desktop")
    s.sluit()

    t = Sessie(p, breed=390, hoog=844, touch=True)
    t.widget_open()
    t.pg.get_by_role("button", name="Volgende maand").tap(); t.rust(250)
    t.pg.locator('.g-cal [data-dag="2026-10-13"]').tap(); t.rust(250)
    U.t("mobiel: maand bladeren en dag kiezen met tikken", t.lees("S.guest.date") == "2026-10-13")
    box = t.pg.locator('.g-cal [data-dag="2026-10-13"]').bounding_box()
    U.t("mobiel: dagknop groot genoeg om te tikken (≥ 32 px)", box and box["width"] >= 32 and box["height"] >= 32, box)
    U.t("mobiel: geen horizontale overloop", t.pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
    na_flow(t, U, "kalender mobiel")
    t.sluit()
U.einde()
