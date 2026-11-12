"""Echte browserflows: iedere instelling via de zichtbare interface.

Per instelling: scherm openen, schakelaar klikken, de bijbehorende
gebruikersflow uitvoeren, het opgeslagen resultaat controleren, en
hetzelfde met de instelling uit. Tussen scenario's wordt herladen.
Er wordt geen enkele state rechtstreeks gezet.
"""
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow

U = Uitslag("e2e-instellingen")
DAG = "di 22 sep"          # een gewone open dag binnen de online horizon

def boek_via_widget(s, pax=2, dag=DAG, tijd=None, naam="Gast Test", mail="gast@test.nl"):
    n0 = s.aantal_res()
    if not s.w_tot_tijd(pax, dag, tijd): return None, "geen tijd beschikbaar"
    s.w_gegevens(naam, mail); s.w_cta(); s.rust(400)
    if s.aantal_res() != n0 + 1: return None, s.w_fout()
    return s.laatste(), ""

with sync_playwright() as p:
    s = Sessie(p)

    print("— 1. boekingsaanvragen —")
    for aan in (False, True):
        s.laad(); s.naar("Restaurantgegevens"); s.rij("Boekingen")
        U.t(f"schakelaar {'aan' if aan else 'uit'}", s.schakel("Boekingsaanvragen", aan) == aan)
        U.t("canoniek veld volgt de schakelaar", s.lees("S.rules.requests") == aan and s.lees("!('enquiries' in S.gen)"))
        s.widget_open()
        grote = s.lees("maxOnlinePax()") + 1
        knop = s.pg.locator(".g-opt", has_text=__import__('re').compile(rf"^\s*{grote}\s*$")).count() > 0
        if not aan:
            U.t(f"uit: geen knop voor {grote} gasten", not knop)
        else:
            U.t(f"aan: knop voor {grote} gasten", knop)
            r, why = boek_via_widget(s, pax=grote, naam="Groep Aanvraag", mail="groep@test.nl")
            U.t("aan: grote groep boekt als aanvraag", bool(r) and r["st"] == "aanv", why or (r and r["st"]))
            U.t("aanvraag heeft een zone en geen tafel", bool(r) and r["seatId"] is None and bool(r["zoneId"]))

    print("— 2. automatisch bevestigen —")
    for aan in (False, True):
        s.laad(); s.naar("Reserveringsregels"); s.rij("Online boeken")
        U.t(f"schakelaar {'aan' if aan else 'uit'}", s.schakel("Automatisch bevestigen", aan) == aan)
        r, why = boek_via_widget(s)
        U.t(f"{'aan' if aan else 'uit'}: status {'bev' if aan else 'aanv'}", bool(r) and r["st"] == ("bev" if aan else "aanv"), why or (r and r["st"]))

    print("— 3. automatische tafeltoewijzing —")
    for aan in (False, True):
        s.laad(); s.naar("Reserveringsregels"); s.rij("Online boeken")
        U.t(f"schakelaar {'aan' if aan else 'uit'}", s.schakel("Automatisch een tafel toewijzen", aan) == aan)
        r, why = boek_via_widget(s)
        if aan:
            U.t("aan: tafel direct toegewezen", bool(r) and bool(r["seatId"]) and s.lees(f"!!seatInfo('{r['seatId']}')"), why)
        else:
            U.t("uit: geen tafel, wel een geldige zone", bool(r) and r["seatId"] is None and s.lees(f"!!zoneById('{r['zoneId']}')"), why)
            U.t("uit: staat in 'nog toe te wijzen'", bool(r) and s.lees(f"nogToeTeWijzen('{r['date']}').some(x=>x.id==='{r['id']}')"))
            # de lijst toont de gekozen zone
            s.naar("Reserveringen")
            s.pg.locator(".datepick input[type=date]").first.fill(r["date"]); s.rust(300)
            s.pg.locator("button.pill.cau", has_text="zonder tafel").first.click(); s.rust(300)
            rij = s.pg.locator(".tbl tbody tr", has_text="Gast Test").first
            zone = s.lees(f"zoneById('{r['zoneId']}').name")
            U.t("lijst toont 'nog plaatsen' met de zone", rij.count() > 0 and "nog plaatsen" in rij.inner_text() and zone in rij.inner_text(),
                rij.inner_text()[:80] if rij.count() else "rij niet gevonden")

    print("— 4. walk-ins —")
    for aan in (False, True):
        s.laad(); s.naar("Reserveringsregels"); s.rij("Online boeken")
        U.t(f"schakelaar {'aan' if aan else 'uit'}", s.schakel("Walk-ins registreren", aan) == aan)
        if aan:
            # vol huis: de gastvrouw markeert een gast die niet kwam als no-show
            rid = s.lees("""(()=>{const m=roundOperator(nowMin()); const d=stayFor(2,S.today,m);
              const r=liveOn(S.today).find(r=>r.visit==='verwacht'&&r.seatId&&seatInfo(r.seatId).cap>=2&&seatFree(S.today,m,d,r.seatId,r.id));
              return r?r.id:null})()""")
            U.t("scenario: een gast die niet kwam gevonden", bool(rid))
            s.open_blok(rid); s.meer_actie("No-show")
            U.t("no-show via het menu vastgelegd", s.lees(f"S.res.find(r=>r.id==='{rid}').st")=='no')
            s.sluit_paneel()
        s.naar("Reserveringen"); n0 = s.aantal_res()
        s.pg.locator("button", has_text="Walk-in").first.click(); s.rust(350)
        paneel = s.pg.locator(".slideover", has_text="Walk-in plaatsen").count() > 0
        if not aan:
            U.t("uit: walk-in-paneel opent niet", not paneel)
            U.t("uit: geen reservering", s.aantal_res() == n0)
        else:
            U.t("aan: walk-in-paneel opent", paneel)
            knop = s.pg.locator('.slideover [data-actie="walkinHier"]')
            if knop.count():
                knop.first.click(); s.rust(400)
                if s.pg.locator(".ovbox .btn-primary").count(): s.pg.locator(".ovbox .btn-primary").click(); s.rust(300)
            r = s.laatste()
            U.t("aan: walk-in vastgelegd op een tafel", s.aantal_res() == n0 + 1 and r["src"] == "walkin" and bool(r["seatId"]),
                f"+{s.aantal_res()-n0}")

    print("— 5. wachtlijst —")
    for aan in (False, True):
        s.laad(); s.naar("Restaurantgegevens"); s.rij("Wachtlijst")
        U.t(f"schakelaar {'aan' if aan else 'uit'}", s.schakel("Wachtlijst", aan) == aan)
        s.naar("Wachtlijst"); n0 = s.lees("S.wait.length")
        knop = s.pg.locator("button", has_text="Gast toevoegen")
        if knop.count(): knop.first.click(); s.rust(300)
        U.t(f"{'aan' if aan else 'uit'}: toevoegen {'lukt' if aan else 'geweigerd'}",
            s.lees("S.wait.length") == n0 + (1 if aan else 0), f"knop={knop.count()}, {n0}→{s.lees('S.wait.length')}")

    print("— 6. aanbieding verplicht —")
    for aan in (False, True):
        s.laad(); s.naar("Restaurantgegevens"); s.rij("Boekingen")
        U.t(f"schakelaar {'aan' if aan else 'uit'}", s.schakel("Aanbieding verplicht", aan) == aan)
        n0 = s.aantal_res()
        s.w_tot_tijd(2, DAG, "19:00")
        s.w_gegevens(); s.w_cta(); s.rust(400)
        if aan:
            U.t("aan: bevestigen zonder keuze geblokkeerd", s.aantal_res() == n0 and "arrangement" in s.w_fout(), s.w_fout())
            s.pg.get_by_text("← Andere tijd").click(); s.rust(200)
            s.w_klik("Driegangenmenu · €39,50"); s.w_cta(); s.rust(200)
            s.w_cta(); s.rust(400)
            r = s.laatste()
            U.t("aan: met keuze geboekt, aanbieding-id opgeslagen", s.aantal_res() == n0 + 1 and r["arr"] == "o4", r["arr"])
        else:
            r = s.laatste()
            U.t("uit: zonder keuze geboekt", s.aantal_res() == n0 + 1 and r["arr"] == "geen", s.w_fout())

    print("— 7. extra opmerkingenveld —")
    for aan in (False, True):
        s.laad(); s.naar("Restaurantgegevens"); s.rij("Boekingen")
        U.t(f"schakelaar {'aan' if aan else 'uit'}", s.schakel("Extra opmerkingenveld", aan) == aan)
        n0 = s.aantal_res()
        s.w_tot_tijd(2, DAG); s.w_gegevens()
        veld = s.pg.locator('.g-in[placeholder^="Nog iets"]').count() > 0
        U.t(f"{'aan' if aan else 'uit'}: veld {'aanwezig' if aan else 'afwezig'}", veld == aan)
        if aan: s.w_typ("Nog iets", "Graag bij het raam")
        s.w_cta(); s.rust(400)
        r = s.laatste()
        U.t(f"{'aan' if aan else 'uit'}: notitie {'bevat' if aan else 'zonder'} de extra tekst",
            s.aantal_res() == n0 + 1 and (("Graag bij het raam" in r["note"]) == aan), r["note"])

    print("— 8. marketingtoestemming —")
    for aan in (False, True):
        s.laad(); s.naar("Boekingswidget")
        U.t(f"schakelaar {'aan' if aan else 'uit'}", s.schakel("Toestemming nieuwsbrief", aan) == aan)
        U.t("canoniek veld volgt de schakelaar", s.lees("S.rules.marketing") == aan and s.lees("!('askMarketing' in S.widget)"))
        n0 = s.aantal_res()
        s.w_tot_tijd(2, DAG); s.w_gegevens()
        vink = s.pg.locator(".g-check input[type=checkbox]")
        U.t(f"{'aan' if aan else 'uit'}: vinkje {'aanwezig' if aan else 'afwezig'}", (vink.count() > 0) == aan)
        if aan: vink.first.check(); s.rust(100)
        s.w_cta(); s.rust(400)
        r = s.laatste()
        U.t(f"{'aan' if aan else 'uit'}: marketing = {aan}", s.aantal_res() == n0 + 1 and r["marketing"] == aan, r["marketing"])


    print("— 9. tafelaanbevelingen —")
    for aan in (False, True):
        s.laad(); s.naar("Restaurantgegevens"); s.rij("Vloer & tijdmatrix")
        U.t(f"schakelaar {'aan' if aan else 'uit'}", s.schakel("Tafelaanbevelingen", aan) == aan)
        rid = s.lees("""(()=>{const r=liveOn(S.today).find(r=>r.seatId&&r.visit==='verwacht'&&
            suggestSeats(r.date,mins(r.t),r.dur,r.pax,r.id).length>=2); return r?r.id:null})()""")
        s.open_blok(rid)
        gemarkeerd = s.pg.locator('.slideover [data-aanbevolen="1"]').count()
        U.t(f"{'aan' if aan else 'uit'}: beste match {'gemarkeerd' if aan else 'niet gemarkeerd'}", (gemarkeerd == 1) == aan, gemarkeerd)
        s.sluit_paneel()

    print("— 10. standaard aantal personen —")
    for waarde, verwacht in (("4", 4), ("0", 0)):
        s.laad(); s.naar("Restaurantgegevens"); s.rij("Boekingen")
        s.kies("Standaard aantal personen", waarde)
        s.naar("Reserveringen"); s.pg.locator(".calbar button, .planhead button", has_text="Reservering").first.click(); s.rust(350)
        U.t(f"nieuwe reservering begint met {verwacht or 'leeg'}", s.lees("S.draft.pax") == verwacht)
        if not verwacht:
            U.t("leeg: het veld toont een streepje", "—" in s.pg.locator(".slideover .field", has_text="Personen").inner_text())
            s.pg.locator("#draftName").type("Leeg", delay=5)
            n0 = s.aantal_res(); s.pg.get_by_role("button", name="Opslaan als reservering").click(); s.rust(300)
            U.t("leeg: opslaan zonder aantal geweigerd", s.aantal_res() == n0)
        s.sluit_paneel()

    print("— 11. standaard wachttijd —")
    s.laad(); s.naar("Restaurantgegevens"); s.rij("Wachtlijst")
    s.kies("Standaard wachttijd", "15")
    s.naar("Wachtlijst"); nu = s.lees("nowMin()")
    s.pg.locator("button", has_text="Gast toevoegen").first.click(); s.rust(300)
    w = s.lees("JSON.parse(JSON.stringify(S.wait[S.wait.length-1]))")
    U.t("genoemde wachttijd vastgelegd en wenstijd = nu + 15", w.get("genoemd") == 15 and w["want"] == s.lees(f"hhmm({nu}+15)"), w.get("want"))

    print("— 12. herinnering vanaf dagen vooruit —")
    s.laad(); s.naar("Restaurantgegevens"); s.rij("Berichten aan gasten")
    s.kies("Vanaf hoeveel dagen vooruit geboekt", "7")
    r, why = boek_via_widget(s, dag="di 29 sep", naam="Ver Vooruit", mail="ver@test.nl")
    r2, why2 = boek_via_widget(s, dag="di 22 sep", naam="Kort Vooruit", mail="kort@test.nl")
    for res, verwacht in ((r, "ja"), (r2, "nee")):
        s.open_blok(res["id"])
        s.pg.locator(".slideover [role=tab], .slideover button", has_text="Historie").first.click(); s.rust(250)
        el = s.pg.locator(".slideover [data-herinnering]").first
        U.t(f"{res['name']}: herinnering {verwacht}", el.count() and el.get_attribute("data-herinnering") == verwacht, el.inner_text() if el.count() else "")
        s.sluit_paneel()

    print("— 13. periode in rapportage —")
    s.laad(); s.naar("Rapportage")
    s.pg.locator(".edwrap .statusrow button", has_text="30 dagen").first.click(); s.rust(300)
    U.t("periodeknop in het paneel wijzigt de rapportage", s.lees("S.repDagen") == 30 and "Laatste 30 dagen" in s.pg.locator(".screenhead").inner_text())

    ok, fouten = s.geen_fouten()
    U.t("geen JavaScript-fouten of unhandled rejections", ok, fouten[:3] if fouten else "")
    na_flow(s, U, "instellingen")
    s.sluit()
U.einde()
