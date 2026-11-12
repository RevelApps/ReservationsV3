"""Echte browserflows voor de weergave Dag / Dienst (ronde 10, punt 3).

De vrijdagdienst wordt via Openingstijden 18:00–01:00. Boekingen via de
widget op vrijdagavond en zaterdag 00:30. In Reserveringen → Dienst staan ze
samen, met +1 en gepland vertrek; in Dag staan ze op hun eigen kalenderdag.
Filters, totalen en 'zonder tafel' volgen de dienst; niets telt dubbel;
dezelfde reservering opent uit beide weergaven. Desktop, tablet liggend
(touch, screenshot) en mobiel; plus de dagwissel.
"""
import re
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow, balie_zonder_tafel

U = Uitslag("e2e-dienst")
VR, ZA = "2026-09-25", "2026-09-26"

def vrijdag_tot_01(s):
    s.naar("Openingstijden")
    rij = s.pg.locator(".wk span.d", has_text=re.compile(r"^\s*Vrijdag\s*$")).locator("xpath=following-sibling::span[1]")
    rij.locator("button.svc").first.click(); s.rust(250)
    for label, w in (("Eerste aankomst", "18:00"), ("Laatste aankomst", "01:00")):
        v = s.pg.locator(".edwrap").get_by_label(label, exact=True); v.click(); v.fill(""); v.type(w, delay=10); v.press("Tab"); s.rust(200)

def boek(s, dag, tijd, naam):
    n0 = s.aantal_res()
    if not s.w_tot_tijd(2, dag, tijd): return None
    tel = "06" + str(abs(hash(naam)) % 10**8).zfill(8)          # eigen nummer: geen koppeling aan een ander profiel
    s.w_gegevens(naam, naam.lower().replace(" ", "") + "@test.nl", tel); s.w_cta(); s.rust(400)
    return s.lees("S.res[S.res.length-1].id") if s.aantal_res() == n0 + 1 else None

def weergave(s, datum, welke, tik=False):
    s.naar("Reserveringen")
    s.pg.locator(".datepick input[type=date]").first.fill(datum); s.rust(300)
    knop = s.pg.locator(".dagdienst button", has_text=welke)
    (knop.tap if tik else knop.click)(); s.rust(300)

def rijen(s):
    """zichtbare namen in de lijst (desktop) of de mobiele lijst, in volgorde"""
    return s.pg.evaluate("""[...document.querySelectorAll('.planbody .tbl tbody tr td:nth-child(2) b, .planbody .mob-res .mr-top b')].map(e=>e.textContent.trim())""")

def opzet(s):
    vrijdag_tot_01(s)
    ids = {"Vroeg Vrijdag": boek(s, "vr 25 sep", "19:00", "Vroeg Vrijdag"),
           "Laat Vrijdag": boek(s, "vr 25 sep", "23:30", "Laat Vrijdag"),
           "Na Middernacht": boek(s, "za 26 sep", "00:30", "Na Middernacht")}
    ids["Zonder Tafel Nacht"] = balie_zonder_tafel(s, "Zonder Tafel Nacht", 2, "00:45", "Terras", ZA)
    return ids

with sync_playwright() as p:
    print("— desktop 1440×900 —")
    s = Sessie(p)
    ids = opzet(s)
    U.t("vier testreserveringen aangemaakt via widget en balie", all(ids.values()), ids)
    weergave(s, VR, "Dienst")
    U.t("keuze Dag/Dienst aanwezig, Dienst actief", s.pg.locator(".dagdienst button[aria-pressed=true]", has_text="Dienst").count() == 1)
    U.t("vrijdagdienst standaard gekozen, met +1 in de naam", s.pg.locator(".dienstbar .chip.on", has_text="18:00–01:00 +1").count() == 1)
    zicht = rijen(s)
    U.t("dienst toont vrijdagavond én zaterdag 00:30 samen", all(n in zicht for n in ("Vroeg Vrijdag", "Laat Vrijdag", "Na Middernacht", "Zonder Tafel Nacht")), zicht)
    U.t("volgorde op werkelijke aankomst: 23:30 vóór 00:30 +1", zicht.index("Laat Vrijdag") < zicht.index("Na Middernacht"))
    rij = s.pg.locator(".planbody .tbl tbody tr", has_text="Na Middernacht").first.inner_text()
    U.t("00:30 gemarkeerd met +1", re.search(r"00:30\s*\+1", rij) is not None, rij[:60])
    laat = s.pg.locator(".planbody .tbl tbody tr", has_text="Laat Vrijdag").first.inner_text()
    eind = s.lees(f"hhmm(resEndPlan(S.res.find(r=>r.id==='{ids['Laat Vrijdag']}'))%1440)")
    U.t(f"gepland vertrek van 23:30 na middernacht: tot {eind} +1", re.search(rf"tot {eind}\s*\+1", laat) is not None, laat[:60])
    U.t("de echte aankomstdatum blijft zaterdag", s.lees(f"S.res.find(r=>r.id==='{ids['Na Middernacht']}').date") == ZA)
    # totalen tegen een onafhankelijke telling
    verwacht = s.lees("""(()=>{const d=dienstInterval('2026-09-25',S.week.Vrijdag.svc[0]);
      const L=[...resOn('2026-09-25'),...resOn('2026-09-26')].filter(r=>isLive(r)&&resStart(r)>=d.van&&resStart(r)<=d.tot);
      return [L.length, L.reduce((a,r)=>a+r.pax,0), L.filter(r=>!r.seatId).length]})()""")
    tel = s.pg.locator(".ph-tel").inner_text()
    U.t("totalen volgen de dienst", tel.replace("\n", " ").startswith(f"{verwacht[0]} res · {verwacht[1]} gasten"), (tel, verwacht))
    pill = s.pg.locator(".ph-left .pill.cau", has_text="zonder tafel")
    U.t("'zonder tafel' telt binnen de dienst", pill.count() == 1 and pill.inner_text().startswith(str(verwacht[2])), pill.inner_text() if pill.count() else "")
    pill.click(); s.rust(300)
    U.t("'zonder tafel' toont alleen de reservering zonder tafel uit deze dienst", rijen(s) == ["Zonder Tafel Nacht"], rijen(s))
    s.pg.locator(".filterwrap .icbtn").click(); s.rust(200)
    s.pg.locator('#filterPop .chip[onclick="S.needTable=false;render()"]').click(); s.rust(200)
    s.sluit_paneel()
    U.t("filter 'zonder tafel' weer uit via het filterpaneel", s.lees("S.needTable") is False)
    zoek = s.pg.locator("#resq"); zoek.fill("Laat"); zoek.dispatch_event("input"); s.pg.locator(".dagdienst button", has_text="Dienst").click(); s.rust(250)
    U.t("zoekfilter werkt binnen de dienst", rijen(s) == ["Laat Vrijdag"], rijen(s))
    zoek.fill(""); zoek.dispatch_event("input")

    print("— geen dubbele telling tussen dagen en diensten —")
    weergave(s, ZA, "Dienst")
    s.pg.locator(".dienstbar .chip", has_text="Diner").click(); s.rust(250)
    U.t("zaterdagdiner bevat 00:30 niet (hoort bij vrijdag)", "Na Middernacht" not in rijen(s))
    weergave(s, ZA, "Dag")
    U.t("dag zaterdag bevat 00:30 wel (kalenderdag)", "Na Middernacht" in s.lees("resOn('2026-09-26').map(r=>r.name)"))
    weergave(s, VR, "Dag")
    U.t("dag vrijdag bevat 00:30 niet", "Na Middernacht" not in s.lees("resOn('2026-09-25').map(r=>r.name)"))

    print("— dezelfde reservering uit beide weergaven —")
    weergave(s, VR, "Dienst")
    s.pg.locator(".planbody .tbl tbody tr", has_text="Na Middernacht").first.click(); s.rust(350)
    uit_dienst = s.lees("S.resSel"); titel1 = s.pg.locator(".slideover h2").first.inner_text()
    s.sluit_paneel()
    weergave(s, ZA, "Dag")
    s.pg.locator(".iconseg button[aria-label='Lijst']").click(); s.rust(250)
    s.pg.locator(".planbody .tbl tbody tr", has_text="Na Middernacht").first.click(); s.rust(350)
    U.t("dienst en dag openen dezelfde reservering", uit_dienst == ids["Na Middernacht"] == s.lees("S.resSel") and titel1 == s.pg.locator(".slideover h2").first.inner_text())
    s.sluit_paneel()
    na_flow(s, U, "dienst desktop")
    s.sluit()

    print("— tablet liggend 1024×768, touch —")
    t = Sessie(p, breed=1024, hoog=768, touch=True)
    tids = opzet(t)
    weergave(t, VR, "Dienst", tik=True)
    zicht = rijen(t)
    U.t("tablet: dienst toont vrijdag en zaterdag 00:30 samen", "Laat Vrijdag" in zicht and "Na Middernacht" in zicht, zicht)
    U.t("tablet: geen horizontale overloop van de pagina", t.pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
    t.pg.screenshot(path=t.screenshot_pad("dienstweergave-over-middernacht-tablet.png"))
    t.pg.locator(".planbody .tbl tbody tr", has_text="Na Middernacht").first.tap(); t.rust(350)
    U.t("tablet: tik opent de reservering", t.lees("S.resSel") == tids["Na Middernacht"])
    t.sluit_paneel()
    na_flow(t, U, "dienst tablet")
    t.sluit()

    print("— mobiel 390×844 —")
    m = Sessie(p, breed=390, hoog=844, touch=True)
    mids = opzet(m)
    weergave(m, VR, "Dienst", tik=True)
    kop = m.pg.evaluate("[...document.querySelectorAll('.mob-tijd')].map(e=>e.textContent.trim())")
    U.t("mobiel: tijdgroepen in volgorde, 00:30 +1 na 23:30", "23:30" in kop and "00:30 +1" in kop and kop.index("23:30") < kop.index("00:30 +1"), kop[-4:])
    U.t("mobiel: geen horizontale overloop", m.pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
    na_flow(m, U, "dienst mobiel")
    m.sluit()

    print("— dagwissel: de dienst blijft zichtbaar na middernacht —")
    d = Sessie(p, tijd="2026-09-18T23:20:00")
    vrijdag_tot_01(d)
    weergave(d, "2026-09-18", "Dienst")
    voor = rijen(d)
    d.pg.clock.run_for(45 * 60000); d.rust(200)          # 23:20 → 00:05
    U.t("na middernacht: 'vandaag' is zaterdag, het overzicht blijft op de vrijdagdienst",
        d.lees("S.today") == "2026-09-19" and d.lees("dateFor()") == "2026-09-18" and d.lees("S.resWeergave") == "dienst")
    U.t("zelfde reserveringen na de dagwissel", rijen(d) == voor)
    na_flow(d, U, "dagwissel")
    d.sluit()
U.einde()
