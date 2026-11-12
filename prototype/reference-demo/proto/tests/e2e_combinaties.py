"""Echte browserflows voor combinaties (fase 1).

Aanmaken, tafels toevoegen, zone wijzigen, gebruiken in een reservering,
hernoemen, wijzigen met toekomstige reserveringen, verwijderen wel/niet.
Alles via klikken en typen; het model wordt alleen gelezen.
"""
import re
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow

U = Uitslag("e2e-combinaties")
DAG = "2026-09-22"

def combos_tab(s, zonenaam=None):
    s.naar("Tafels & zones")
    s.pg.get_by_role("button", name="Combinaties", exact=True).click(); s.rust(250)
    if zonenaam:
        s.pg.locator(".chip", has_text=re.compile(r"^\s*" + re.escape(zonenaam))).first.click(); s.rust(250)

def canoniek(s, cid):
    return s.lees(f"(()=>{{const c=comboById('{cid}');return !!c && Object.keys(c).sort().join()==='id,min,name,online,prio,s,tableIds,zoneId'}})()")

with sync_playwright() as p:
    s = Sessie(p)
    zone = s.lees("S.zones.find(z=>z.tables.filter(t=>!t.gearchiveerd).length>=3)")
    zid, znaam = zone["id"], zone["name"]
    ander = s.lees(f"S.zones.find(z=>z.id!=='{zid}'&&z.tables.length>=2)")

    print("— aanmaken en tafels toevoegen —")
    combos_tab(s, znaam)
    n0 = s.lees("S.combos.length")
    s.pg.locator(".btn-primary", has_text="Combinatie").first.click(); s.rust(300)
    cid = s.lees("S.combos[S.combos.length-1].id")
    U.t("combinatie aangemaakt via de knop", s.lees("S.combos.length") == n0 + 1)
    U.t("nieuwe combinatie heeft direct het canonieke model", canoniek(s, cid), s.lees(f"Object.keys(comboById('{cid}')).sort().join()"))
    U.t("nieuwe combinatie hoort bij de gekozen zone", s.lees(f"comboById('{cid}').zoneId") == zid)
    naam = s.pg.locator(".edwrap").get_by_label("Naam van de combinatie", exact=True)
    naam.click(); naam.type("Proefcombi", delay=10); naam.press("Enter"); s.rust(250)
    plus = s.pg.locator('.edwrap [data-actie="comboPlus"]')
    for _ in range(2):
        plus.first.click(); s.rust(250)
    c = s.lees(f"JSON.parse(JSON.stringify(comboById('{cid}')))")
    U.t("twee tafels toegevoegd via de knoppen", len(c["tableIds"]) == 2 and c["name"] == "Proefcombi", c)
    U.t("tafels komen uit dezelfde zone", s.lees(f"comboById('{cid}').tableIds.every(id=>tableById(id).zoneId==='{zid}')"))
    U.t("lijst toont de tafelnamen uit tableIds", all(n in s.pg.locator(".tbl tbody tr", has_text="Proefcombi").first.inner_text()
        for n in s.lees(f"comboNamen(comboById('{cid}'))")))

    print("— zone wijzigen (nog geen reserveringen) —")
    if ander:
        s.pg.locator(".edwrap").get_by_label("Zone van de combinatie").select_option(ander["id"]); s.rust(300)
        c = s.lees(f"JSON.parse(JSON.stringify(comboById('{cid}')))")
        U.t("zone gewijzigd, samenstelling leeg (tafels horen bij de oude zone)", c["zoneId"] == ander["id"] and c["tableIds"] == [], c)
        U.t("na zonewissel nog steeds het canonieke model", canoniek(s, cid))
        combos_tab(s, znaam)
        U.t("combinatie niet meer in de lijst van de oude zone", s.pg.locator(".tbl tbody tr", has_text="Proefcombi").count() == 0)
        combos_tab(s, ander["name"])
        U.t("combinatie wel in de lijst van de nieuwe zone", s.pg.locator(".tbl tbody tr", has_text="Proefcombi").count() == 1)
        s.rij("Proefcombi")
        s.pg.locator(".edwrap").get_by_label("Zone van de combinatie").select_option(zid); s.rust(300)
        combos_tab(s, znaam); s.rij("Proefcombi")
        plus = s.pg.locator('.edwrap [data-actie="comboPlus"]')
        for _ in range(2): plus.first.click(); s.rust(250)
    else:
        U.t("tweede zone voor de zonewissel aanwezig", False)

    print("— online zetten en gebruiken in een reservering —")
    s.schakel("Combinatie Proefcombi online boekbaar", True)
    cap = s.lees(f"comboById('{cid}').s")
    U.t("combinatie online boekbaar via de schakelaar", s.lees(f"seatOnline('{cid}')"))
    s.naar("Reserveringen")
    s.pg.locator(".calbar button, .planhead button", has_text=re.compile(r"^\s*Reservering")).first.click(); s.rust(350)
    s.pg.locator("#draftName").type("Combigast", delay=5)
    s.pg.locator(".slideover input[type=date]").first.fill(DAG); s.rust(250)
    s.pg.locator(".slideover select").first.select_option("19:00"); s.rust(250)
    stap = cap - s.lees("S.draft.pax")
    for _ in range(abs(stap)):
        s.pg.locator(".slideover .field", has_text="Personen").locator("button", has_text="+" if stap > 0 else "−").click(); s.rust(50)
    # zonder tafel opslaan, daarna in "Nog toe te wijzen" de combinatie kiezen
    s.pg.locator('.slideover [data-actie="seatKies"]', has_text="Nog niet toewijzen").click(); s.rust(200)
    n0 = s.aantal_res()
    s.pg.get_by_role("button", name="Opslaan als reservering").click(); s.rust(400)
    if s.pg.locator(".ovbox .btn-primary", has_text="Toch plaatsen").count():
        s.pg.locator(".ovbox .btn-primary", has_text="Toch plaatsen").click(); s.rust(400)
    rid = s.lees("S.res[S.res.length-1].id") if s.aantal_res() == n0 + 1 else None
    s.sluit_paneel()
    s.naar("Nog toe te wijzen")
    s.pg.locator('[data-actie="twFilter"]', has_text="Komende 7 dagen").click(); s.rust(250)
    s.pg.locator(".tbl tbody tr", has_text="Combigast").first.click(); s.rust(300)
    chip = s.pg.locator(f'.edwrap [data-actie="twToewijs"][data-seat-id="{cid}"]')
    U.t("combinatie verschijnt als keuze in het toewijspaneel", chip.count() == 1)
    if chip.count(): chip.click(); s.rust(350)
    U.t("reservering op de combinatie opgeslagen", bool(rid) and s.lees(f"S.res.find(r=>r.id==='{rid}').seatId") == cid)
    if rid:
        U.t("onderliggende tafels zijn bezet", s.lees(f"comboById('{cid}').tableIds.every(t=>!seatFree('{DAG}',mins('19:00'),60,t,null))"))

    print("— hernoemen —")
    combos_tab(s, znaam); s.rij("Proefcombi")
    naam = s.pg.locator(".edwrap").get_by_label("Naam van de combinatie", exact=True)
    naam.click(); naam.press("Control+a"); naam.type('Proef "B" & co', delay=10); naam.press("Enter"); s.rust(250)
    U.t("combinatie hernoemd", s.lees(f"comboById('{cid}').name") == 'Proef "B" & co')
    if rid:
        U.t("reservering toont de nieuwe naam, koppeling ongewijzigd",
            s.lees(f"resTafel(S.res.find(r=>r.id==='{rid}'))") == 'Proef "B" & co' and s.lees(f"S.res.find(r=>r.id==='{rid}').seatId") == cid)

    print("— wijzigen met een toekomstige reservering —")
    voor = s.lees(f"JSON.stringify(comboById('{cid}'))")
    s.rij('Proef "B" & co')
    s.pg.locator('.edwrap [data-actie="comboMin"]').first.click(); s.rust(250)
    U.t("tafel eruit halen geweigerd", s.lees(f"JSON.stringify(comboById('{cid}'))") == voor)
    if s.pg.locator('.edwrap [data-actie="comboPlus"]').count():
        s.pg.locator('.edwrap [data-actie="comboPlus"]').first.click(); s.rust(250)
    U.t("tafel toevoegen geweigerd", s.lees(f"JSON.stringify(comboById('{cid}'))") == voor)
    if ander:
        s.pg.locator(".edwrap").get_by_label("Zone van de combinatie").select_option(ander["id"]); s.rust(300)
        U.t("zone wijzigen geweigerd", s.lees(f"JSON.stringify(comboById('{cid}'))") == voor)
        U.t("keuzelijst toont weer de echte zone", s.pg.locator(".edwrap").get_by_label("Zone van de combinatie").input_value() == zid)

    print("— verwijderen —")
    s.pg.locator(".edwrap .btn-danger", has_text="Verwijderen").click(); s.rust(250)
    U.t("verwijderen geweigerd zolang er reserveringen aan hangen", s.lees(f"!!comboById('{cid}')"))
    s.pg.locator(".btn-primary", has_text="Combinatie").first.click(); s.rust(300)
    leeg = s.lees("S.combos[S.combos.length-1].id")
    s.pg.locator(".edwrap .btn-danger", has_text="Verwijderen").click(); s.rust(250)
    U.t("combinatie zonder reserveringen wel verwijderd", not s.lees(f"!!comboById('{leeg}')"))

    na_flow(s, U, "combinaties")
    s.sluit()
U.einde()
