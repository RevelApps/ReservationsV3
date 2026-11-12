"""Google Reservations (FEAT-009) — browser, alleen via de interface.

De acceptatiescenario's van de opdracht die in het prototype te tonen zijn:
een unieke werkende reserveringslink per vestiging, kopiëren en openen,
instructies voor het Google-bedrijfsprofiel, een boeking via de Google-link
die in Reserveringen en in de kassa verschijnt met herkomst Google, een
status die pas 'Verbonden' zegt na een echte boeking, annuleren dat de
capaciteit vrijgeeft, de Booking Experience op de Google-pagina, rapportage,
pauzeren zonder de gewone widget te raken, partnerfuncties die eerlijk
'nog niet beschikbaar' zijn, en de testomgeving die zonder Google werkt.

De gastpagina draait in een tweede tabblad van dezelfde browser; de werkplek
in het eerste tabblad speelt de server.
Klok: zaterdag 19 september 2026, 11:00.
"""
import re
from e2e_lib import Sessie, Uitslag, sync_playwright, HTML, na_flow

KLOK = "2026-09-19T11:00:00"
U = Uitslag("e2e_google")

def naar_google(s):
    s.naar("Integraties")
    s.pg.locator("#intg-google button").first.click(); s.rust(350)

def gastpagina(s, achter, breed=None):
    pg = s.ctx.new_page()
    fouten = []
    pg.on("pageerror", lambda e: fouten.append(str(e)))
    if breed: pg.set_viewport_size({"width": breed, "height": 844})
    pg.goto(HTML + "#/boek/" + achter, wait_until="domcontentloaded")
    pg.wait_for_timeout(500)
    return pg, fouten

def w_klik(pg, tekst):
    pg.locator(".g-opt", has_text=re.compile(r"^\s*" + re.escape(tekst) + r"\s*$")).first.click(); pg.wait_for_timeout(150)
def w_cta(pg): pg.locator(".g-cta").first.click(); pg.wait_for_timeout(300)
def w_typ(pg, ph, tekst):
    veld = pg.locator(f'.g-in[placeholder^="{ph}"]').first
    veld.click(); veld.fill(""); veld.type(tekst, delay=5)
def w_tijden(pg):
    return pg.evaluate("[...document.querySelectorAll('.g-opts .g-opt')].map(e=>e.textContent.trim()).filter(x=>/^\\d\\d:\\d\\d$/.test(x))")
def gast_boekt(pg, naam, mail, tel, tijd=None, dag="vandaag"):
    w_klik(pg, "2"); w_klik(pg, dag); w_cta(pg)
    tijden = w_tijden(pg)
    keuze = tijd if tijd in tijden else tijden[-1]
    w_klik(pg, keuze); w_cta(pg)
    w_typ(pg, "Naam", naam); w_typ(pg, "E-mailadres", mail)
    if pg.locator('.g-in[placeholder^="Mobiel"]').count(): w_typ(pg, "Mobiel", tel)
    w_cta(pg); pg.wait_for_timeout(1500)
    return keuze

with sync_playwright() as p:
    s = Sessie(p, tijd=KLOK)
    s.ctx.grant_permissions(["clipboard-read", "clipboard-write"])

    # ============ 1. Integraties en de Google-pagina ============
    s.naar("Integraties")
    kaart = s.pg.locator("#intg-google")
    U.t("Integraties: de Google-kaart heet Google Reservations en zegt niet 'Verbonden'",
        "Google Reservations" in kaart.inner_text() and "Verbonden" not in kaart.inner_text() and "Reserveringslink beschikbaar" in kaart.inner_text())
    U.t("Integraties: geen verzonnen cijfers meer (bespaarde commissie)", s.pg.locator("text=Bespaarde commissie").count() == 0)
    naar_google(s)
    U.t("de Google-pagina opent onder Integraties, met de vaste ondertitel",
        s.pg.locator("h1", has_text="Google Reservations").count() == 1 and "Ontvang rechtstreeks reserveringen via Google Search en Google Maps." in s.pg.locator(".screenhead").inner_text()
        and s.pg.locator(".gnav-item.on", has_text="Integraties").count() == 1)
    U.t("status bij de start: 'Reserveringslink beschikbaar'", s.pg.locator("[data-g-status]").get_attribute("data-g-status") == "link")
    urls = s.pg.locator("#gLink .g-url-tx").all_inner_texts()
    U.t("acceptatie 1: een unieke link per vestiging, op de bestaande widgetroute", len(urls) == 2 and urls[0].endswith("/boek/tatsu-haarlem-1")
        and urls[1].endswith("/boek/tatsu-haarlem-1?ref=google"), urls)
    s.pg.locator("#gLink .g-url").nth(1).locator("button", has_text="Kopiëren").click(); s.rust(300)
    U.t("acceptatie 2: kopiëren zet de Google-link echt op het klembord", s.lees("navigator.clipboard.readText()") == urls[1])
    open_a = s.pg.locator("#gLink a", has_text="Openen").first
    U.t("acceptatie 2: openen gaat naar de reserveringspagina in een nieuw tabblad",
        open_a.get_attribute("href") == urls[0] and open_a.get_attribute("target") == "_blank")
    stappen = s.pg.locator("#gLink .g-stappen li").all_inner_texts()
    U.t("acceptatie 3: duidelijke stappen voor het Google-bedrijfsprofiel", len(stappen) >= 4
        and any("Profiel bewerken" in x for x in stappen) and any("Link toevoegen" in x for x in stappen))
    s.pg.locator("#gLink .g-bereik button", has_text="Controleren").click(); s.rust(300)
    U.t("bereikbaarheid gecontroleerd en zichtbaar", "Bereikbaar" in s.pg.locator("#gLink .g-bereik").inner_text())
    niveaus = s.pg.locator(".g-niveau").all_inner_texts()
    U.t("acceptatie 13: Business Link en end-to-end staan eerlijk op 'Nog niet beschikbaar'",
        len(niveaus) == 3 and "Beschikbaar" in niveaus[0] and all("Nog niet beschikbaar" in x for x in niveaus[1:]))
    U.t("partnerfuncties uitgeschakeld met uitleg", "beschikbaar zodra Guestit partnertoegang heeft" in s.pg.locator("#gPartner").inner_text())
    s.pg.locator("#gStatus button", has_text="Ik heb de link bij Google gezet").click(); s.rust(300)
    U.t("na 'link gezet': 'Wacht op handmatige instelling bij Google'", s.pg.locator("[data-g-status]").get_attribute("data-g-status") == "wacht")

    # ============ 2. een gast boekt via de Google-link ============
    pg2, f2 = gastpagina(s, "tatsu-haarlem-1?ref=google")
    U.t("de reserveringspagina toont alleen de widget van dit restaurant (geen werkplek)",
        pg2.locator(".g-publiek .g-brand", has_text="Tatsu Haarlem 1").count() == 1 and pg2.locator(".gnav").count() == 0)
    tijd = gast_boekt(pg2, "Google Gast", "google.gast@voorbeeld.nl", "0612349901")
    U.t("de gast krijgt de bevestiging", "Je tafel staat klaar" in pg2.locator(".g-publiek").inner_text() and pg2.evaluate("S.guest.done") is True)
    rid = s.lees("(S.res.find(r=>r.name==='Google Gast')||{}).id")
    U.t("acceptatie 4: de reservering staat meteen in Reserveringen", bool(rid))
    U.t("acceptatie 6: gemarkeerd als Google-boeking (reserveringslink)", s.lees(f"S.res.find(r=>r.id==='{rid}').src") == "google"
        and s.lees(f"S.res.find(r=>r.id==='{rid}').google.kanaal") == "link")
    U.t("acceptatie 9: Smart Seating gaf een tafel, zoals bij elke online boeking", bool(s.lees(f"S.res.find(r=>r.id==='{rid}').seatId")))
    U.t("de werkplek meldde de nieuwe Google-boeking", "via Google" in (s.lees("(document.getElementById('toast')||{}).textContent||''")))
    s.rust(200)
    U.t("acceptatie 13: nu pas 'Verbonden' — er is echt via Google geboekt", s.pg.locator("[data-g-status]").get_attribute("data-g-status") == "verbonden")
    s.naar("Reserveringen")
    knop = s.pg.locator('button[aria-label="Lijst"]').first
    if knop.count(): knop.click(); s.rust(250)
    rij = s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"]').first
    rij.scroll_into_view_if_needed(); rij.click(); s.rust(400)
    U.t("in de editor: 'Binnengekomen via Google · reserveringslink'", "Binnengekomen via Google · reserveringslink" in s.pg.locator(".slideover [data-g-herkomst]").inner_text())
    U.t("bron 'Google' staat aan", s.pg.locator(".slideover .statusrow .chip.on", has_text="Google").count() == 1)
    s.pg.locator('.slideover [aria-label="Sluiten"]').first.click(); s.rust(250)
    pg2.close()

    # ============ 3. kassa: herkomst Google bij de reservering ============
    s.naar("Integraties")
    k = s.pg.locator(".intg", has_text="Guestit Kassa").locator("button")
    if "Koppelen" in k.inner_text(): k.click(); s.rust(300)
    s._menu()
    terug = s.pg.locator(".gnav-back")
    if terug.count() and terug.first.is_visible(): terug.first.click(); s.rust(250); s._menu()
    s.pg.locator(".gnav .gnav-item", has_text=re.compile(r"^\s*Kassa")).first.click(); s.rust(400)
    s.pg.locator(".pos-kop .tab", has_text="Reserveringen").first.click(); s.rust(300)
    s.pg.locator(f'.pos-rij[data-res="{rid}"]').first.click(); s.rust(300)
    U.t("acceptatie 5: in de kassa staat de reservering met 'Herkomst: Google · reserveringslink'",
        "Herkomst: Google · reserveringslink" in s.pg.locator(".pos-herkomst").first.inner_text())
    s.pg.screenshot(path=s.screenshot_pad("google-kassa-herkomst.png"))

    # ============ 4. rapportage ============
    s.naar("Rapportage")
    rap = s.pg.locator("#gRapport")
    U.t("acceptatie 11: Rapportage toont Google als kanaal, met de boeking onder 'Reserveringslink in Google'",
        rap.count() == 1 and "Reserveringslink in Google" in rap.inner_text())
    U.t("omzet alleen uit de kassa: nu nog niets afgerekend, dus geen bedrag", "€" not in rap.locator("tbody").inner_text())

    # ============ 5. annuleren geeft de capaciteit vrij ============
    vrij_voor = s.lees(f"gTimes(S.today, 2).some(x=>x.t==='{tijd}')")
    s.naar("Reserveringen")
    knop = s.pg.locator('button[aria-label="Lijst"]').first
    if knop.count(): knop.click(); s.rust(250)
    s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"] button[aria-label="Annuleren"]').first.click(); s.rust(400)
    U.t("de Google-boeking is geannuleerd in Reserveringen", s.lees(f"S.res.find(r=>r.id==='{rid}').st") == "gean")
    U.t("acceptatie 8: de tijd is weer te boeken (ook voor Google)", s.lees(f"gTimes(S.today, 2).some(x=>x.t==='{tijd}')") is True, vrij_voor)

    # ============ 6. Booking Experience op de Google-pagina ============
    pg3, f3 = gastpagina(s, "tatsu-haarlem-1?ref=google")
    w_klik(pg3, "2"); pg3.locator(".g-opt").filter(has_text=re.compile(r"vr", re.I)).first.click(); pg3.wait_for_timeout(150); w_cta(pg3)
    t18 = "18:00" if "18:00" in w_tijden(pg3) else None
    if t18: w_klik(pg3, t18)
    U.t("acceptatie 10: de Booking Experience blijft op de Google-pagina zichtbaar", pg3.locator(".g-bx").count() == 1, t18)
    pg3.close()

    # ============ 7. pauzeren: Google uit, de gewone widget werkt door ============
    naar_google(s)
    s.pg.locator("#gBeheer button", has_text="Pauzeren").click(); s.rust(300)
    U.t("gepauzeerd: status 'Gedeactiveerd'", s.pg.locator("[data-g-status]").get_attribute("data-g-status") == "uit")
    pg4, f4 = gastpagina(s, "tatsu-haarlem-1?ref=google")
    U.t("acceptatie 12: wie via Google komt, ziet dat online reserveren nu niet kan, met het telefoonnummer",
        "niet mogelijk" in pg4.locator(".g-publiek").inner_text() and "023 531 7720" in pg4.locator(".g-publiek").inner_text())
    pg4.close()
    pg5, f5 = gastpagina(s, "tatsu-haarlem-1")
    U.t("…maar de gewone reserveringslink (website) werkt gewoon", pg5.locator(".g-publiek .g-brand").count() == 1)
    pg5.close()
    s.pg.locator("#gBeheer button", has_text="Weer inschakelen").click(); s.rust(300)
    U.t("weer ingeschakeld: terug op 'Verbonden'", s.pg.locator("[data-g-status]").get_attribute("data-g-status") == "verbonden")
    pg6, f6 = gastpagina(s, "onbekend-restaurant?ref=google")
    U.t("een onbekend adres geeft een nette melding, geen ander restaurant", "bestaat niet" in pg6.locator(".g-publiek").inner_text())
    pg6.close()

    # ============ 8. de gastpagina op een telefoon ============
    pg7, f7 = gastpagina(s, "tatsu-haarlem-1?ref=google", breed=390)
    U.t("390 px: de widget vult het scherm, zonder horizontaal scrollen",
        pg7.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1") and pg7.locator(".g-publiek-kaart").bounding_box()["width"] >= 380)
    pg7.screenshot(path=s.screenshot_pad("google-gastpagina-390.png"))
    pg7.close()

    # ============ 9. partnerkoppeling en testomgeving ============
    s.pg.locator("#gLocatie [data-veld='placeId']").fill("ChIJN1t_tDeuEmsRUsoyG83frY4"); s.pg.locator("#gLocatie [data-veld='placeId']").press("Tab"); s.rust(300)
    U.t("Google-locatie: de Place ID wordt herkend", "Place ID herkend" in s.pg.locator("#gLocatie").inner_text())
    s.pg.locator("#gPartner [role=switch]").click(); s.rust(300)
    U.t("aanmelden voor de partnerkoppeling: geen 'Verbonden' van de partner, er gaat niets naar Google",
        s.lees("S.google.partner.aangemeld") is True and "niets naar Google" in (s.lees("(document.getElementById('toast')||{}).textContent||''")))
    s.pg.screenshot(path=s.screenshot_pad("google-pagina.png"))
    s.pg.locator(".screenhead .seg button", has_text="Testomgeving").click(); s.rust(300)
    U.t("de testomgeving zegt bovenaan dat alles een simulatie is", "simulatie" in s.pg.locator(".g-testban").inner_text().lower())
    kaart = s.pg.locator(".card", has=s.pg.locator("h3", has_text="Merchant feed"))
    kaart.locator("button", has_text="Opbouwen en controleren").click(); s.rust(300)
    U.t("merchant feed opgebouwd en goedgekeurd door de controle", "Voldoet aan de regels" in kaart.inner_text() or "Geen fouten" in kaart.inner_text())
    U.t("de feed heeft de action_link voor reserveren", "ACTION_LINK_TYPE_MAKE_DINING_RESERVATION" in kaart.locator(".g-pre").inner_text())
    kaart = s.pg.locator(".card", has=s.pg.locator("h3", has_text="Merchant feed"))
    kaart.locator("button", has_text="Testupload (simulatie)").click(); s.rust(300)
    U.t("testupload vastgelegd als simulatie", "zou geaccepteerd worden" in s.pg.locator(".hmside").inner_text()
        and "simulatie" in (s.lees("(document.getElementById('toast')||{}).textContent||''")))
    con = s.pg.locator("#gConsole")
    con.locator("select[data-veld='date']").select_option(s.lees("isoAdd(S.today, 6)")); s.rust(250)
    con = s.pg.locator("#gConsole")
    opties = con.locator("select[data-veld='t'] option").all_inner_texts()
    con.locator("select[data-veld='t']").select_option(opties[2]); s.rust(250)
    con = s.pg.locator("#gConsole")
    con.locator("[data-veld='naam']").fill("Eva Janssen"); con.locator("[data-veld='tel']").fill("+31612345678"); con.locator("[data-veld='mail']").fill("eva@voorbeeld.nl")
    con.locator("button", has_text="CreateBooking").first.click(); s.rust(300)
    U.t("acceptatie 14: CreateBooking in de testconsole geeft CONFIRMED, zonder Google-credentials",
        '"status": "CONFIRMED"' in s.pg.locator("[data-g-antwoord]").inner_text())
    s.pg.locator("#gConsole button", has_text="Zelfde verzoek nog eens").click(); s.rust(300)
    U.t("zelfde verzoek nog eens: de bestaande boeking (idempotent), geen tweede",
        "idempotent" in s.pg.locator("#gConsole").inner_text() and s.lees("S.res.filter(r=>r.name==='Eva Janssen').length") == 1)
    U.t("de end-to-end-testboeking staat in Reserveringen als test", s.lees("S.res.find(r=>r.name==='Eva Janssen').google.test") is True
        and s.lees("S.res.find(r=>r.name==='Eva Janssen').google.kanaal") == "e2e")
    s.pg.screenshot(path=s.screenshot_pad("google-testomgeving.png"))
    s.pg.locator("#gConsole button", has_text="UpdateBooking").click(); s.rust(300)
    U.t("UpdateBooking annuleert via dezelfde engine", s.lees("S.res.find(r=>r.name==='Eva Janssen').st") == "gean")

    # ============ 10. rechten en geen fouten ============
    U.t("acceptatie 15: geen paginafouten in werkplek en gastpagina's", not s.fouten and not (f2 + f3 + f4 + f5 + f6 + f7), (s.fouten + f2)[:2])
    na_flow(s, U, "google")
    s.sluit()

    # bediening ziet de Google-instellingen niet
    s = Sessie(p, tijd=KLOK)
    s.lees("S.staff.find(e=>e.role==='bediening').id")
    U.t("alleen wie integraties mag beheren ziet Google Reservations", s.lees("NAVPERM.google") == "set.intg")
    s.sluit()
    U.einde()
