"""Booking Experiences (FEAT-007) — uitsluitend via de zichtbare bediening.

De tien acceptatietests uit de opdracht, plus de randen: rechten, rapportage,
het aanbod dat verdwijnt terwijl de gast nog invult, en de telefoonbreedte.
De toestand wordt alleen gelezen om het resultaat te controleren (lees()).

Klok: donderdag 5 november 2026, 14:00 — 'morgen' in de widget is vrijdag.
"""
import re
from e2e_lib import Sessie, Uitslag, na_flow, sync_playwright

U = Uitslag("e2e_experiences")
KLOK = "2026-11-05T14:00:00"
VR, ZA = "2026-11-06", "2026-11-07"

def kaart(s): return s.pg.locator(".phone .g-bx")
def opties(s): return [re.sub(r"\s+", " ", x).strip() for x in s.pg.locator(".phone .g-bx [data-actie=bxKies]").all_inner_texts()]
def tijden(s): return s.w_tijden()
def toast(s): return s.lees("(document.getElementById('toast')||{}).textContent||''")

def widget_tot(s, pax, dag, tijd):
    s.widget_open(); s.w_klik(str(pax)); s.w_klik(dag); s.w_cta(); s.w_klik(tijd)

def kies_aanbod(s, tijd):
    s.pg.locator(f'.phone [data-actie=bxKies][data-tijd="{tijd}"]:not([data-bx=""])').first.click(); s.rust(250)

def boek(s, naam, mail, tel):
    s.w_gegevens(naam, mail, tel); s.w_cta(); s.rust(200)
    return s.lees("S.guest.done ? S.guest.resId : null")

def boek_met_bx(s, naam, mail, tel, dag="morgen", tijd="18:00", alt="17:00", pax=2):
    widget_tot(s, pax, dag, tijd); kies_aanbod(s, alt)
    return boek(s, naam, mail, tel)

def lijst_op(s, datum):
    s.naar("Reserveringen")
    knop = s.pg.locator('button[aria-label="Lijst"]').first
    if knop.count(): knop.click(); s.rust(250)
    s.pg.locator(".datepick input[type=date]").first.fill(datum); s.rust(350)

def rij(s, rid): return s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"]').first

def open_rij(s, rid):
    r = rij(s, rid); r.scroll_into_view_if_needed(); r.click(); s.rust(400)

def als(s, voornaam):
    s.pg.locator("button.who").click(); s.rust(200)
    s.pg.locator("#userMenu button", has_text=voornaam).click(); s.rust(300)

def bx_stepper(s, veld, knop, keer):
    for _ in range(keer):
        s.pg.locator(".edwrap .field", has_text=veld).locator(".stepper button", has_text=knop).first.click(); s.rust(70)

def exp(s, rid, veld="id"):
    return s.lees(f"(S.res.find(r=>r.id==='{rid}').exp||{{}}).{veld}")

with sync_playwright() as p:
    # ============ 1-4. inrichten, aanbieden, bevestigen, verwerken ============
    s = Sessie(p, tijd=KLOK)
    s.naar("Booking Experiences")
    U.t("beheer: Instellingen → Booking Experiences toont het demo-aanbod", s.pg.locator(".tbl tbody tr", has_text="Vroeg aan tafel").count() == 1)
    s.schakel("Experience Vroeg aan tafel actief", False)
    U.t("beheer: het demo-aanbod pauzeren", s.lees("bxVan('bx1').status") == "gepauzeerd")
    s.pg.locator(".screenhead .btn-primary", has_text="Experience").click(); s.rust(300)
    nid = s.lees("S.bxSel")
    U.t("beheer: een nieuwe experience begint gepauzeerd", nid and s.lees(f"bxVan('{nid}').status") == "gepauzeerd")
    s.schakel("Experience naamloos actief", True)
    U.t("beheer: zonder naam weigert activeren, met uitleg", s.lees(f"bxVan('{nid}').status") == "gepauzeerd" and "naam" in toast(s))
    s.pg.locator("#bxNaam").type("Welkom om vijf", delay=8); s.rust(150)
    for d in ("5", "6"):
        s.pg.locator(f'.edwrap [data-actie=bxZet][data-veld=dag][data-waarde="{d}"]').click(); s.rust(120)
    s.pg.locator('.edwrap [data-actie=bxZet][data-veld=eerder][data-waarde="30"]').click(); s.rust(120)    # standaardverschuiving uit
    s.schakel("Experience Welkom om vijf actief", True)
    U.t("beheer: zonder alternatieve tijd weigert activeren", s.lees(f"bxVan('{nid}').status") == "gepauzeerd" and "alternatieve tijd" in toast(s))
    s.pg.locator('.edwrap [data-actie=bxZet][data-veld=alt][data-waarde="17:00"]').click(); s.rust(120)
    s.pg.locator('.edwrap [data-actie=bxZet][data-veld=soort][data-waarde=welkom]').click(); s.rust(120)
    vw = s.pg.locator("#bxVw"); vw.click(); vw.type("Eén drankje per persoon bij aankomst.", delay=4); s.rust(100)
    s.schakel("Experience Welkom om vijf actief", True)
    x = s.lees(f"JSON.parse(JSON.stringify(bxVan('{nid}')))")
    U.t("acceptatie 1: vrijdag en zaterdag, 17:00, gratis welkomstdrankje, actief",
        x["status"] == "actief" and sorted(x["dagen"]) == [5, 6] and x["alternatieven"] == ["17:00"] and x["eerder"] == []
        and x["beloning"]["label"] == "een gratis welkomstdrankje" and x["beloning"]["per"] == "persoon", x)
    voorbeeld = s.pg.locator(".edwrap .g-bx.voorbeeld")
    U.t("beheer: het voorbeeld toont wat de gast ziet", voorbeeld.count() == 1 and "17:00" in voorbeeld.inner_text() and "welkomstdrankje" in voorbeeld.inner_text())
    s.pg.screenshot(path=s.screenshot_pad("bx-beheer-editor.png"))

    widget_tot(s, 2, "morgen", "18:00")
    U.t("acceptatie 2: gast kiest vrijdag 18:00 → een aanbod verschijnt", kaart(s).count() == 1)
    U.t("acceptatie 2: de tekst noemt 17:00 in plaats van 18:00 en het drankje",
        "Kom om 17:00 in plaats van 18:00 en ontvang een gratis welkomstdrankje per persoon." in kaart(s).inner_text(), kaart(s).inner_text()[:140])
    U.t("acceptatie 2: twee keuzes — met voordeel en de gewone reservering",
        opties(s) == ["17:00 – Inclusief een gratis welkomstdrankje per persoon", "18:00 – Gewone reservering"], opties(s))
    U.t("widget: de gewone reservering staat vooraf gekozen (geen druk)", s.pg.locator('.phone .g-bx [data-bx=""]').get_attribute("aria-pressed") == "true")
    kaart(s).scroll_into_view_if_needed(); s.pg.screenshot(path=s.screenshot_pad("bx-widget-aanbod.png"))
    kies_aanbod(s, "17:00")
    U.t("widget: kiezen zet de tijd op 17:00 en houdt 18:00 als eigen keuze", s.lees("[S.guest.time, S.guest.bx, S.guest.bxVan]") == ["17:00", nid, "18:00"])
    U.t("widget: in de tijdenlijst staat nu 17:00 aan", s.pg.locator(".phone .g-opts .g-opt.on", has_text=re.compile(r"^\s*17:00\s*$")).count() == 1)
    s.w_cta()
    U.t("widget: stap 3 noemt de tijd en het voordeel", "om 17:00" in s.pg.locator(".phone .g-p").first.inner_text()
        and "inclusief een gratis welkomstdrankje per persoon" in s.pg.locator(".phone .g-p").first.inner_text())
    s.w_typ("Naam", "Eva de Wit"); s.w_typ("E-mailadres", "eva@voorbeeld.nl")
    if s.pg.locator('.phone .g-in[placeholder^="Mobiel"]').count(): s.w_typ("Mobiel", "0612340001")
    s.w_cta(); s.rust(200)
    rid = s.lees("S.guest.resId")
    som = s.pg.locator(".phone .g-sum").inner_text()
    U.t("acceptatie 3: de bevestiging toont de Booking Experience", "Booking Experience" in som and "2× gratis welkomstdrankje" in som and "17:00" in som, som.replace("\n", " | "))
    U.t("acceptatie 3: de voorwaarden staan onder de bevestiging", "Eén drankje per persoon bij aankomst." in s.pg.locator(".phone").inner_text())
    s.pg.screenshot(path=s.screenshot_pad("bx-widget-bevestiging.png"))
    U.t("verwerking: de reservering staat op 17:00 met de bevroren afspraak",
        s.lees(f"S.res.find(r=>r.id==='{rid}').t") == "17:00" and exp(s, rid) == nid and exp(s, rid, "van") == "18:00" and exp(s, rid, "verstrekt") is None)
    s.pg.locator(".phone button", has_text="Reservering beheren").click(); s.rust(250)
    U.t("acceptatie 3: ook de beheerpagina van de gast noemt het voordeel", "2× gratis welkomstdrankje" in s.pg.locator(".phone .g-sum").inner_text())

    lijst_op(s, VR)
    ic = rij(s, rid).locator(".bxic")
    U.t("acceptatie 4: de lijst toont het cadeau-icoon bij de reservering", ic.count() == 1 and "Welkom om vijf" in (ic.get_attribute("aria-label") or ""))
    open_rij(s, rid)
    blok = s.pg.locator(".slideover #edBx")
    U.t("acceptatie 4: de editor toont welke experience en welke beloning", blok.count() == 1 and "2× gratis welkomstdrankje" in blok.inner_text()
        and "geboekt om 17:00 in plaats van 18:00" in blok.inner_text() and "Nog te verstrekken" in blok.inner_text(), blok.inner_text()[:160] if blok.count() else "")
    U.t("acceptatie 4: de experience staat ook als label bovenaan", s.pg.locator(".slideover .bxpill", has_text="Welkom om vijf").count() == 1)
    s.pg.screenshot(path=s.screenshot_pad("bx-editor-reservering.png"))
    blok.locator("button", has_text="Beloning verstrekt").click(); s.rust(300)
    blok = s.pg.locator(".slideover #edBx")
    U.t("verwerking: 'Beloning verstrekt' registreert het aantal, wie en wanneer",
        s.lees(f"S.res.find(r=>r.id==='{rid}').exp.verstrekt.aantal") == 2 and "Verstrekt" in blok.inner_text())
    U.t("verwerking: daarna geen knop meer — dubbel verstrekken kan niet", blok.locator("button", has_text="Beloning verstrekt").count() == 0)
    U.t("verwerking: het verstrekken staat in de historie", s.lees(f"S.res.find(r=>r.id==='{rid}').log.filter(l=>l.actie==='Beloning verstrekt').length") == 1)
    s.sluit_paneel()
    U.t("verwerking: het icoon in de lijst toont dat het verstrekt is", "klaar" in (rij(s, rid).locator(".bxic").get_attribute("class") or ""))
    s.pg.locator('button[onclick*="resView=\'matrix\'"]').first.click(); s.rust(300)
    U.t("tijdmatrix: het blok draagt het cadeau-icoon", s.pg.locator(f'.mx-blk[data-res="{rid}"] .mx-bx').count() == 1)
    na_flow(s, U, "inrichten en boeken")
    s.sluit()

    # ============ 5 + 6. ongeldige dag, uitgesloten datum en volle tijd ============
    s = Sessie(p, tijd=KLOK)
    widget_tot(s, 2, "zo 8 nov", "18:00")
    U.t("acceptatie 5: zondag 18:00 — geen aanbod", kaart(s).count() == 0)
    widget_tot(s, 9, "morgen", "18:00")
    U.t("acceptatie 5: 9 personen bij een maximum van 8 — geen aanbod", kaart(s).count() == 0)
    widget_tot(s, 2, "morgen", "18:00")
    U.t("controle: vrijdag 18:00 voor 2 — wel een aanbod (17:00 en 17:30)", [o[:5] for o in opties(s)] == ["17:00", "17:30", "18:00"], opties(s))
    s.naar("Booking Experiences"); s.rij("Vroeg aan tafel")
    s.pg.locator("#bxUitIn").fill(ZA); s.pg.locator(".edwrap button", has_text="Datum uitsluiten").click(); s.rust(250)
    U.t("beheer: zaterdag uitgesloten", s.lees("bxVan('bx1').uitgesloten") == [ZA])
    widget_tot(s, 2, "za 7 nov", "18:00")
    U.t("acceptatie 5: op de uitgesloten zaterdag — geen aanbod", kaart(s).count() == 0)
    # 17:00 vol maken: één gewone boeking om 17:00 en de spreiding op 2 gasten per kwartier
    widget_tot(s, 2, "morgen", "17:00")
    U.t("17:00 zelf kiezen geeft geen aanbod (niets eerder in het venster)", kaart(s).count() == 0)
    r17 = boek(s, "Om vijf", "vijf@voorbeeld.nl", "0612340002")
    U.t("een gewone boeking om 17:00", bool(r17) and not exp(s, r17))
    s.naar("Reserveringsregels"); s.rij("Spreiding"); s.stepper("Maximaal aantal gasten", "−", 6)
    U.t("spreiding via de regels op 2 gasten per kwartier", s.lees("S.rules.maxPer15") == 2)
    widget_tot(s, 2, "morgen", "18:00")
    U.t("acceptatie 6: 17:00 is vol — staat niet in de tijden", "17:00" not in tijden(s) and "18:00" in tijden(s), tijden(s)[:6])
    U.t("acceptatie 6: …en wordt dus niet aangeboden; 17:30 heeft nog plaats", [o[:5] for o in opties(s)] == ["17:30", "18:00"], opties(s))
    na_flow(s, U, "ongeldig en vol")
    s.sluit()

    # ============ 7. quotum, en het aanbod dat verdwijnt tijdens het invullen ============
    s = Sessie(p, tijd=KLOK)
    s.naar("Booking Experiences"); s.rij("Vroeg aan tafel")
    bx_stepper(s, "Maximaal per dag", "−", 11)
    U.t("beheer: quotum op 1 per dag", s.lees("bxVan('bx1').quotum") == 1)
    r1 = boek_met_bx(s, "Eerste", "eerste@voorbeeld.nl", "0612340003")
    U.t("de eerste gast boekt met het welkomstdrankje", bool(r1) and exp(s, r1) == "bx1")
    widget_tot(s, 2, "morgen", "18:00")
    U.t("acceptatie 7: quotum bereikt — de volgende gast krijgt geen aanbod", kaart(s).count() == 0)
    widget_tot(s, 2, "za 7 nov", "18:00")
    U.t("acceptatie 7: het quotum geldt per dag — zaterdag wel", kaart(s).count() == 1)
    lijst_op(s, VR)
    rij(s, r1).locator('button[aria-label="Annuleren"]').click(); s.rust(300)
    U.t("annuleren in de lijst", s.lees(f"S.res.find(r=>r.id==='{r1}').st") == "gean")
    widget_tot(s, 2, "morgen", "18:00")
    U.t("acceptatie 7: na annuleren is de plek in het quotum terug", kaart(s).count() == 1)
    kies_aanbod(s, "17:00"); s.w_gegevens("Laatste", "laatste@voorbeeld.nl", "0612340004")
    # terwijl de gast invult, pauzeert de manager het aanbod
    s.naar("Booking Experiences"); s.schakel("Experience Vroeg aan tafel actief", False)
    s.naar("Boekingswidget")
    U.t("de gast staat nog op stap 3 met zijn gegevens", s.lees("[S.guest.step, S.guest.naam]") == [2, "Laatste"])
    n0 = s.aantal_res()
    s.w_cta(); s.rust(200)
    fout = s.pg.locator(".phone .g-err").inner_text() if s.pg.locator(".phone .g-err").count() else ""
    U.t("acceptatie 7: bevestigen controleert opnieuw — geen boeking met een vervallen aanbod",
        s.aantal_res() == n0 and "net niet meer beschikbaar" in fout, fout)
    U.t("de gast staat weer op zijn eigen tijd 18:00, gegevens behouden",
        s.lees("[S.guest.step, S.guest.time, S.guest.bx, S.guest.naam]") == [1, "18:00", None, "Laatste"] and "18:00 staat weer klaar" in fout)
    s.w_cta(); s.w_cta(); s.rust(200)
    rg = s.lees("S.guest.done ? S.guest.resId : null")
    U.t("daarna boekt de gast gewoon 18:00, zonder experience", bool(rg) and s.lees(f"S.res.find(r=>r.id==='{rg}').t") == "18:00" and not exp(s, rg))
    na_flow(s, U, "quotum")
    s.sluit()

    # ============ 8 + 9. aanbod wijzigen, en uitzetten ============
    s = Sessie(p, tijd=KLOK)
    r8 = boek_met_bx(s, "Bestaand", "bestaand@voorbeeld.nl", "0612340005")
    U.t("een reservering met het welkomstdrankje", bool(r8) and exp(s, r8) == "bx1")
    s.naar("Booking Experiences"); s.rij("Vroeg aan tafel")
    s.pg.locator('.edwrap [data-actie=bxZet][data-veld=soort][data-waarde=dessert]').click(); s.rust(150)
    s.pg.locator(".edwrap .field", has_text="Aantal").locator(".stepper button", has_text="+").first.click(); s.rust(150)
    titel = s.pg.locator("#bxTitel"); titel.fill(""); titel.type("Vroeg is lekker", delay=4); s.rust(100)
    U.t("beheer: beloning gewijzigd naar 2× een gratis dessert", s.lees("[bxVan('bx1').beloning.label, bxVan('bx1').beloning.aantal]") == ["een gratis dessert", 2])
    lijst_op(s, VR); open_rij(s, r8)
    blok = s.pg.locator(".slideover #edBx").inner_text()
    U.t("acceptatie 8: de bestaande reservering houdt het welkomstdrankje", "2× gratis welkomstdrankje" in blok and "dessert" not in blok, blok[:120])
    s.sluit_paneel()
    widget_tot(s, 2, "morgen", "18:00")
    U.t("acceptatie 8: nieuwe gasten zien het gewijzigde aanbod", "Vroeg is lekker" in kaart(s).inner_text() and "dessert" in kaart(s).inner_text())
    s.naar("Boekingswidget")
    s.schakel("Booking Experiences", False)
    U.t("acceptatie 9: uitzetten via de widgetinstellingen", s.lees("S.widget.experiences") is False)
    widget_tot(s, 2, "morgen", "18:00")
    U.t("acceptatie 9: uit — geen aanbod, de tijden staan er gewoon", kaart(s).count() == 0 and "18:00" in tijden(s))
    r9 = boek(s, "Zonder", "zonder@voorbeeld.nl", "0612340006")
    U.t("acceptatie 9: de gewone boeking werkt zoals altijd", bool(r9) and not exp(s, r9) and s.lees(f"S.res.find(r=>r.id==='{r9}').t") == "18:00")
    lijst_op(s, VR); open_rij(s, r8)
    U.t("acceptatie 9: bestaande afspraken blijven zichtbaar bij hun reservering", s.pg.locator(".slideover #edBx").count() == 1)
    s.sluit_paneel()
    s.naar("Booking Experiences")
    U.t("beheer: het scherm zegt dat ze uit staan", "staan uit" in s.pg.locator(".vmsg").first.inner_text())
    s.schakel("Booking Experiences in de widget", True)
    widget_tot(s, 2, "morgen", "18:00")
    U.t("weer aan: het aanbod is terug", kaart(s).count() == 1)
    na_flow(s, U, "wijzigen en uitzetten")
    s.sluit()

    # ============ 10. reserveringstype én experience ============
    s = Sessie(p, tijd=KLOK)
    s.naar("Boekingswidget"); s.schakel("Reserveringstype selecteren", True)
    s.widget_open(); s.w_klik("2"); s.w_klik("morgen"); s.w_cta()
    s.w_klik("Borrel"); s.w_klik("18:00"); kies_aanbod(s, "17:00")
    r10 = boek(s, "Beide", "beide@voorbeeld.nl", "0612340007")
    som = s.pg.locator(".phone .g-sum").inner_text()
    U.t("acceptatie 10: de bevestiging noemt het type én de experience", "Borrel" in som and "Booking Experience" in som, som.replace("\n", " | "))
    U.t("acceptatie 10: de reservering heeft beide", bool(r10) and s.lees(f"S.res.find(r=>r.id==='{r10}').typeId") == "ty2" and exp(s, r10) == "bx1")
    lijst_op(s, VR)
    U.t("acceptatie 10: de rij toont de typekleur en het cadeau-icoon",
        "typed" in (rij(s, r10).get_attribute("class") or "") and rij(s, r10).locator(".bxic").count() == 1)
    na_flow(s, U, "type en experience")
    s.sluit()

    # ============ rechten en rapportage ============
    s = Sessie(p, tijd=KLOK)
    rr = boek_met_bx(s, "Rechten", "rechten@voorbeeld.nl", "0612340008")
    als(s, "Youssef")
    s._menu()
    U.t("rechten: gastvrouw ziet Booking Experiences niet in Instellingen", s.lees("canNav('bx')") is False)
    als(s, "Ming")
    lijst_op(s, VR); open_rij(s, rr)
    knop = s.pg.locator(".slideover #edBx button", has_text="Beloning verstrekt")
    U.t("rechten: bediening kan het verstrekken registreren", knop.count() == 1)
    knop.click(); s.rust(300)
    U.t("rechten: …en het is geregistreerd", s.lees(f"!!S.res.find(r=>r.id==='{rr}').exp.verstrekt"))
    U.t("rechten: bediening kan niet corrigeren", s.pg.locator(".slideover #edBx button", has_text="Corrigeren").count() == 0)
    s.sluit_paneel()
    als(s, "Marco")
    s.naar("Rapportage")
    rap = s.pg.locator(".bxrapport")
    rijtekst = rap.locator("tbody tr", has_text="Vroeg aan tafel").inner_text().split()
    verwacht = s.lees("""(()=>{ const v=S.repDagen||7; const m=periodeRes(v).filter(r=>r.exp && r.exp.id==='bx1'); const l=m.filter(isLive);
      const vs=m.filter(r=>r.exp.verstrekt);
      return [S.bxStats.bx1.getoond, S.bxStats.bx1.gekozen, l.length, l.filter(r=>r.exp.van!==r.exp.tijd).length, vs.reduce((a,r)=>a+r.exp.verstrekt.aantal,0)].map(String); })()""")
    U.t("rapportage: getoond, gekozen, geboekt, andere tijd en verstrekt kloppen met de opgeslagen gegevens", rijtekst[4:9] == verwacht, [rijtekst, verwacht])
    U.t("rapportage: geen omzetvoorspelling — het zegt waarom", "daarvoor is kassadata nodig" in rap.inner_text())
    avond = rap.locator("table.bxavond tbody tr")
    U.t("rapportage: per avond de eerste ronde, met experience en tafelrondes", avond.count() >= 1 and "17:00–17:30" in avond.first.inner_text(), avond.count())
    U.t("rapportage: de samenhang wordt niet als bewijs gepresenteerd", "geen bewijs dat de experience het veroorzaakte" in rap.inner_text())
    rap.scroll_into_view_if_needed(); s.pg.screenshot(path=s.screenshot_pad("bx-rapportage.png"))
    na_flow(s, U, "rechten en rapportage")
    s.sluit()

    # ============ totaalgrens en het veld in de bevestigingsmail ============
    s = Sessie(p, tijd=KLOK)
    s.naar("Booking Experiences"); s.rij("Vroeg aan tafel")
    tot = s.lees("bxGebruikTotaal('bx1')")
    veld = s.pg.locator("#bxTotaal"); veld.fill(str(tot + 1)); veld.press("Tab"); s.rust(250)
    U.t("beheer: 'Maximaal in totaal' ingesteld op één meer dan nu geboekt", s.lees("bxVan('bx1').totaal") == tot + 1, tot)
    rt = boek_met_bx(s, "Totaal", "totaal@voorbeeld.nl", "0612340009", dag="za 7 nov")
    U.t("de laatste plek binnen de totaalgrens wordt geboekt", bool(rt) and exp(s, rt) == "bx1")
    widget_tot(s, 2, "morgen", "18:00")
    U.t("totaalgrens bereikt: ook op een andere dag geen aanbod meer", kaart(s).count() == 0)
    s.naar("E-mails"); s.rij("Bevestiging")
    s.pg.locator("#rteBox").click(); s.pg.keyboard.press("Control+End"); s.rust(100)
    s.pg.locator("button.token", has_text="{experience}").click(); s.rust(250)
    U.t("bevestigingsmail: het veld {experience} is in te voegen in het sjabloon",
        "{experience}" in s.lees("S.templates.find(t=>t.name==='Bevestiging').body"))
    na_flow(s, U, "totaalgrens en e-mail")
    s.sluit()

    # ============ telefoon 390 px ============
    s = Sessie(p, breed=390, hoog=844, touch=True, tijd=KLOK)
    widget_tot(s, 2, "morgen", "18:00")
    U.t("390 px: het aanbod staat in de widget (17:00, 17:30 en de gewone reservering)", kaart(s).count() == 1 and [o[:5] for o in opties(s)] == ["17:00", "17:30", "18:00"], opties(s))
    breed = s.lees("(()=>{const k=document.querySelector('.phone .g-bx').getBoundingClientRect(); const f=document.querySelector('.phone').getBoundingClientRect(); return k.left>=f.left-1 && k.right<=f.right+1;})()")
    U.t("390 px: de kaart past binnen de widget", breed)
    hoog = s.lees("Math.min(...[...document.querySelectorAll('.phone .g-bx-opt')].map(b=>b.getBoundingClientRect().height))")
    U.t("390 px: de keuzes zijn ruim genoeg om te tikken (≥ 44 px)", hoog >= 44, hoog)
    kaart(s).scroll_into_view_if_needed(); s.pg.screenshot(path=s.screenshot_pad("bx-telefoon-widget.png"))
    kies_aanbod(s, "17:00")
    U.t("390 px: kiezen werkt met tikken", s.lees("S.guest.bx") == "bx1")
    s.naar("Booking Experiences")
    s.pg.locator(".tbl tbody tr", has_text="Vroeg aan tafel").first.tap(); s.rust(350)
    U.t("390 px: de editor van het aanbod opent", s.pg.locator("#bxNaam").count() == 1)
    U.t("390 px: geen horizontale scroll van de pagina", s.lees("document.documentElement.scrollWidth <= window.innerWidth + 1"))
    na_flow(s, U, "telefoon")
    s.sluit()

U.einde()
