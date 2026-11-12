"""Echte browserflows voor online annuleren door de gast (fase 6).

Klok: zaterdag 19 september 20:00, gratis annuleren tot 24 uur vooraf.
Vanuit de bevestiging in de widget: 'Reservering beheren'. Getest: ruim
vóór de termijn, exact op de termijn, één minuut binnen de geblokkeerde
periode, al geannuleerd, onbekende en gewijzigde code, no-show, dubbelklik,
en tafelcapaciteit vóór en na.
"""
import re, secrets
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow

U = Uitslag("e2e-annuleren")

def boek(s, dag, tijd, naam, mail):
    n0 = s.aantal_res()
    if not s.w_tot_tijd(2, dag, tijd): return None
    s.w_gegevens(naam, mail); s.w_cta(); s.rust(450)
    return s.laatste() if s.aantal_res() == n0 + 1 else None

def beheer(s):
    return s.pg.locator(".g-card, .guest, body").first.inner_text()

def open_code(s, code):
    s.widget_open()
    s.pg.get_by_role("button", name="Al gereserveerd? Reservering beheren").click(); s.rust(250)
    veld = s.pg.get_by_label("Beheercode"); veld.fill(""); veld.type(code, delay=2)
    s.pg.locator(".g-opt", has_text="Openen").click(); s.rust(300)

with sync_playwright() as p:
    s = Sessie(p)
    print("— ruim vóór de termijn —")
    r = boek(s, "di 22 sep", "19:00", "Annuleer Ruim", "ruim@test.nl")
    U.t("online reservering met een niet-raadbare token", bool(r) and re.fullmatch(r"[0-9a-f]{32}", r.get("token") or "") is not None)
    s.pg.get_by_role("button", name="Reservering beheren").click(); s.rust(300)
    tekst = s.pg.locator(".g-sim").first.inner_text()
    U.t("beheerscherm meldt eerlijk dat het een prototypesimulatie is", "Prototype" in tekst and "geen server" in tekst)
    U.t("gast ziet de eigen reservering", "Annuleer Ruim" in s.pg.locator("body").inner_text())
    bezet = not s.lees(f"seatFree('{r['date']}',mins('{r['t']}'),{r['dur']},'{r['seatId']}','__niets__')")
    U.t("vóór annuleren: tafel bezet", bezet)
    s.pg.get_by_role("button", name="Reservering annuleren").dblclick(); s.rust(400)
    na = s.lees(f"JSON.parse(JSON.stringify(S.res.find(x=>x.id==='{r['id']}')))")
    regels = [l for l in na["log"] if l["actie"] == "Geannuleerd door de gast (selfservice)"]
    U.t("geannuleerd", na["st"] == "gean")
    U.t("dubbelklik: precies één auditregel", len(regels) == 1, len(regels))
    U.t("auditregel: door de gast via selfservice", regels and regels[0]["wie"] == "Gast via selfservice" and regels[0]["soort"] == "selfservice")
    U.t("na annuleren: tafel direct vrij", s.lees(f"seatFree('{r['date']}',mins('{r['t']}'),{r['dur']},'{r['seatId']}',null)"))
    U.t("bevestiging voor de gast", "is geannuleerd" in s.pg.locator("body").inner_text())

    print("— al geannuleerd —")
    open_code(s, r["token"])
    U.t("zelfde link: 'al geannuleerd', geen annuleerknop",
        "al geannuleerd" in s.pg.locator("body").inner_text() and s.pg.get_by_role("button", name="Reservering annuleren").count() == 0)

    print("— onbekende en gewijzigde code —")
    for code, wat in ((secrets.token_hex(16), "onbekende code"), (r["token"][:-1] + ("0" if r["token"][-1] != "0" else "1"), "één teken gewijzigd"), ("", "lege code")):
        open_code(s, code)
        U.t(f"{wat}: ongeldige link, niets te annuleren",
            "ongeldig" in s.pg.locator("body").inner_text() and s.pg.get_by_role("button", name="Reservering annuleren").count() == 0)

    print("— exact op de termijn en één minuut erbinnen —")
    s.laad()
    r1 = boek(s, "morgen", "20:00", "Exact Een", "exact1@test.nl")
    r2 = boek(s, "morgen", "20:00", "Exact Twee", "exact2@test.nl")
    U.t("twee reserveringen precies 24 uur vooruit", bool(r1 and r2) and
        s.lees(f"resStart(S.res.find(x=>x.id==='{r1['id']}')) - nuAbs()") == 24 * 60)
    open_code(s, r1["token"])
    U.t("exact op de termijn: annuleerknop zichtbaar", s.pg.get_by_role("button", name="Reservering annuleren").count() == 1)
    s.pg.get_by_role("button", name="Reservering annuleren").click(); s.rust(350)
    U.t("exact op de termijn: kosteloos geannuleerd", s.lees(f"S.res.find(x=>x.id==='{r1['id']}').st") == "gean")
    open_code(s, r2["token"])
    U.t("vlak voor de grens nog annuleerbaar", s.pg.get_by_role("button", name="Reservering annuleren").count() == 1)
    s.pg.clock.run_for(60000); s.rust(150)
    s.pg.get_by_role("button", name="Reservering annuleren").click(); s.rust(350)
    body = s.pg.locator("body").inner_text()
    U.t("één minuut binnen de periode: niet geannuleerd", s.lees(f"S.res.find(x=>x.id==='{r2['id']}').st") == "bev")
    U.t("melding: termijn verstreken, contact met het restaurant", "termijn is verstreken" in body and "contact op met het restaurant" in body)
    U.t("geen boete of terugbetaling verzonnen", not re.search(r"boete|terugbetal|kosten in rekening", body, re.I))
    U.t("geen auditregel bij een geweigerde poging", not any(l["actie"].startswith("Geannuleerd door de gast") for l in s.lees(f"S.res.find(x=>x.id==='{r2['id']}').log")))

    print("— no-show kan niet online geannuleerd worden —")
    s.laad()
    r3 = boek(s, "di 22 sep", "19:30", "Niet Gekomen", "no@test.nl")
    s.open_blok(r3["id"]); s.meer_actie("No-show"); s.sluit_paneel()
    open_code(s, r3["token"])
    U.t("no-show: 'kan niet meer online worden geannuleerd'",
        "kan niet meer online" in s.pg.locator("body").inner_text() and s.pg.get_by_role("button", name="Reservering annuleren").count() == 0)
    U.t("no-show blijft no-show", s.lees(f"S.res.find(x=>x.id==='{r3['id']}').st") == "no")
    na_flow(s, U, "annuleren")
    s.sluit()
U.einde()
