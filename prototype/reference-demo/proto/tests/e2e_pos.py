"""Guestit Kassa × Reserveringen (FEAT-008) — uitsluitend via de zichtbare bediening.

De twaalf acceptatietests uit de opdracht, plus rechten, de handheld op 390 px,
het instellen van de kassakoppeling bij een Booking Experience en het zelfstandig
gebruik zonder kassa. De toestand wordt alleen gelezen om het resultaat te
controleren (lees()). Netwerkuitval wordt via de simulatieknop in de kassa gezet.

Klok: zaterdag 7 november 2026, 16:50 — vlak voor de eerste ronde, met
reserveringen die een Booking Experience (welkomstdrankje) hebben.
"""
import re
from e2e_lib import Sessie, Uitslag, na_flow, sync_playwright

U = Uitslag("e2e_pos")
KLOK = "2026-11-07T16:50:00"

def toast(s): return s.lees("(document.getElementById('toast')||{}).textContent||''")

def naar_kassa(s):
    s._menu()
    terug = s.pg.locator(".gnav-back")
    if terug.count() and terug.first.is_visible(): terug.first.click(); s.rust(250); s._menu()
    s.pg.locator(".gnav .gnav-item", has_text=re.compile(r"^\s*Kassa")).first.click(); s.rust(400)

def kassa_aan(s):
    s.naar("Integraties")
    knop = s.pg.locator(".intg", has_text="Guestit Kassa").locator("button")
    if "Koppelen" in knop.inner_text(): knop.click(); s.rust(300)
    naar_kassa(s)

def tab(s, naam): s.pg.locator(".pos-kop .tab", has_text=naam).first.click(); s.rust(300)
def paneel(s, tekst): s.pg.locator(".pos-paneel button", has_text=tekst).first.click(); s.rust(300)
def kies_res(s, rid):
    tab(s, "Reserveringen")
    s.pg.locator(f'.pos-rij[data-res="{rid}"]').first.click(); s.rust(300)
def product(s, naam):
    g = s.lees(f"POS_PRODUCTEN.find(p=>p.n==='{naam}').g")
    s.pg.locator(f'.pos-cats [data-g="{g}"]').first.click(); s.rust(120)
    s.pg.locator(".pos-prod", has_text=naam).first.click(); s.rust(150)
def res_id(s, naam): return s.lees(f"S.res.find(r=>r.name==='{naam}' && r.exp && r.date===S.today).id")
def r_veld(s, rid, expr): return s.lees(f"(r=>{expr})(S.res.find(r=>r.id==='{rid}'))")

def widget_boek(s, naam, mail, tel, dag="vandaag", tijd=None):
    s.widget_open(); s.w_klik("2"); s.w_klik(dag); s.w_cta()
    tijden = s.w_tijden()
    keuze = tijd if tijd in tijden else tijden[-1]
    s.w_klik(keuze); s.w_gegevens(naam, mail, tel); s.w_cta(); s.rust(200)
    return s.lees("S.guest.done ? S.guest.resId : null")

def lijst_open(s, rid):
    s.naar("Reserveringen")
    knop = s.pg.locator('button[aria-label="Lijst"]').first
    if knop.count(): knop.click(); s.rust(250)
    datum = s.lees(f"S.res.find(r=>r.id==='{rid}').date")
    s.pg.locator(".datepick input[type=date]").first.fill(datum); s.rust(300)
    rij = s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"]').first
    rij.scroll_into_view_if_needed(); rij.click(); s.rust(400)

with sync_playwright() as p:
    # ============ 1, 2 en 9: online boekingen komen binnen, aanmaken in de kassa, wijzigingen synchroniseren ============
    s = Sessie(p, tijd=KLOK)
    s.naar("Integraties")
    U.t("zonder koppeling staat Kassa niet in het menu (Reserveringen werkt zelfstandig)", s.lees("canNav('pos')") is False)
    kassa_aan(s)
    U.t("Guestit Kassa koppelen bij Integraties zet de kassa aan", s.lees("posAan()") is True and s.pg.locator(".pos-kop").count() == 1)
    U.t("de kassa heeft een herkenbare knop Reserveringen", s.pg.locator(".pos-kop .tab", has_text="Reserveringen").count() == 1)
    rw = widget_boek(s, "Online Eva", "eva.online@voorbeeld.nl", "0612341001")
    U.t("een gast boekt online via de widget", bool(rw))
    naar_kassa(s); tab(s, "Reserveringen")
    U.t("acceptatie 1: de online reservering staat vanzelf in de kassa", s.pg.locator(f'.pos-rij[data-res="{rw}"]').count() == 1)
    U.t("…en verschijnt bij de binnengekomen wijzigingen", "Nieuwe reservering: Online Eva" in s.pg.locator(".pos-feed").first.inner_text())
    s.pg.locator(".pos-zoekrij button", has_text="Nieuwe reservering").click(); s.rust(300)
    s.pg.locator("#posNNaam").type("Kassa Gast", delay=5)
    s.pg.locator(".pos-paneel [data-pos=npax][data-d='1']").click(); s.rust(200)
    tijden = s.pg.locator(".pos-paneel [data-pos=ntijd]")
    U.t("de kassa toont alleen tijden die de engine toestaat", tijden.count() > 0 and all(t in s.lees("posTijdenVoor(S.today,3)") for t in tijden.all_inner_texts()))
    tijden.first.click(); s.rust(150)
    n0 = s.aantal_res()
    paneel(s, "Reservering opslaan")
    nieuw = s.laatste()
    U.t("acceptatie 2: een reservering rechtstreeks vanuit de kassa", s.aantal_res() == n0 + 1 and nieuw["name"] == "Kassa Gast" and nieuw["pax"] == 3 and nieuw["src"] == "pos")
    U.t("…via dezelfde commandolaag, met een auditregel", any(l["actie"] == "Aangemaakt in de kassa" for l in nieuw["log"]))
    lijst_open(s, nieuw["id"])
    U.t("…en zichtbaar in het reserveringsdashboard", s.pg.locator(".slideover h2", has_text="Kassa Gast").count() == 1)
    s.pg.locator(".slideover .field", has_text="Personen").locator("button", has_text="+").click(); s.rust(300)
    s.sluit_paneel()
    naar_kassa(s); tab(s, "Reserveringen")
    rij = s.pg.locator(f'.pos-rij[data-res="{nieuw["id"]}"]')
    U.t("acceptatie 9: de wijziging in Reserveringen staat in de kassa (4 pers.)", "4 pers." in rij.inner_text(), rij.inner_text().replace("\n", " ")[:80])
    U.t("…als binnengekomen wijziging", "Gewijzigd: Kassa Gast" in s.pg.locator(".pos-feed").first.inner_text())
    s.pg.locator(".pos-sim button", has_text="Handheld").click(); s.rust(250); tab(s, "Reserveringen")
    U.t("…ook op de handheld (zelfde lokale kopie)", "4 pers." in s.pg.locator(f'.pos-rij[data-res="{nieuw["id"]}"]').inner_text())
    na_flow(s, U, "online, aanmaken en synchroniseren")
    s.sluit()

    # ============ 3 t/m 6: inchecken, tafel, de experience bij de tafel, één keer verstrekken ============
    s = Sessie(p, tijd=KLOK)
    kassa_aan(s)
    rb = res_id(s, "Bakker"); pax = r_veld(s, rb, "r.pax")
    kies_res(s, rb)
    U.t("de reservering toont de afspraak met cadeau-icoon voordat de gast er is", s.pg.locator(".pos-paneel .pos-vdr", has_text="Booking Experience").count() == 1)
    paneel(s, "Gast gearriveerd")
    U.t("acceptatie 3: inchecken in de kassa = gearriveerd in Reserveringen", r_veld(s, rb, "r.visit") == "aangekomen")
    paneel(s, "Andere tafel")
    chip = s.pg.locator(".pos-paneel [data-pos=zet]").first
    tafel = chip.get_attribute("data-seat-id"); tnaam = s.lees(f"seatNaam('{tafel}')")
    chip.click(); s.rust(300)
    U.t(f"acceptatie 3: …en gekoppeld aan tafel {tnaam} (gecontroleerd door de engine)", r_veld(s, rb, "r.seatId") == tafel)
    tab(s, "Tafels")
    zone = s.lees(f"allTables().find(t=>t.id==='{tafel}').zid")
    s.pg.locator(f'.pos-zones [data-zone="{zone}"]').click(); s.rust(200)
    tegel = s.pg.locator(f'.pos-tafel[data-seat-id="{tafel}"]')
    U.t("de tafel toont de gast en een cadeau-icoon (afspraak nog niet gebruikt)", "Bakker" in tegel.inner_text() and tegel.locator(".bx").count() == 1)
    tegel.click(); s.rust(250)
    paneel(s, "Tafel openen voor Bakker")
    banner = s.pg.locator(".pos-rek .pos-vdr").first
    U.t("acceptatie 4: bij het openen van de tafel staat de experience er meteen", s.lees("S.pos.scherm") == "tafel"
        and f"Booking Experience: {pax}× gratis welkomstdrankje" in banner.inner_text() and f"{pax} beschikbaar" in banner.inner_text(), banner.inner_text()[:90])
    notitie = r_veld(s, rb, "r.note || ''")
    U.t("een opmerking bij de reservering staat ook bij de tafel", (notitie in s.pg.locator(".pos-rek").inner_text()) if notitie else s.pg.locator(".pos-rek .pos-notitie").count() == 0, notitie)
    s.pg.screenshot(path=s.screenshot_pad("pos-tafel-experience.png"))
    product(s, "Cava"); product(s, "Cava")
    tip = s.pg.locator(".pos-regel button", has_text="Gratis via Booking Experience")
    U.t("bij een passend product stelt de kassa het voordeel voor (één tik, niets automatisch)", tip.count() == 1 and s.lees("posBereken(posOrder()).gratis") == 0)
    tip.click(); s.rust(300)
    U.t("acceptatie 5: de drankjes staan gratis op de rekening", s.lees("posBereken(posOrder()).gratis") == 1300 and "Gratis" in s.pg.locator(".pos-regel").first.inner_text())
    U.t("acceptatie 5: …en zijn in Reserveringen geregistreerd als gebruikt, in de kassa", r_veld(s, rb, "r.exp.gebruik.map(g=>[g.aantal,g.apparaat])") == [[2, "kassa"]])
    U.t("de afspraak toont '2 van N gebruikt'", f"2 van {pax} gebruikt" in s.pg.locator(".pos-rek .pos-vdr").first.inner_text())
    for _ in range(pax - 2): product(s, "Alcoholvrije bubbels")
    s.pg.locator(".pos-regel button", has_text="Gratis via Booking Experience").first.click(); s.rust(300)
    U.t("alles gebruikt: Reserveringen markeert de beloning als verstrekt", r_veld(s, rb, "!!r.exp.verstrekt && r.exp.verstrekt.aantal") == pax)
    product(s, "Cava")
    U.t("acceptatie 6: een extra drankje krijgt het voordeel niet nog eens", s.pg.locator(".pos-regel button", has_text="Gratis via").count() == 0
        and "Gebruikt" in s.pg.locator(".pos-rek .pos-vdr").first.inner_text())
    tab(s, "Tafels"); s.pg.locator(f'.pos-tafel[data-seat-id="{tafel}"]').click(); s.rust(250)
    paneel(s, "Rekening openen")
    U.t("acceptatie 6: later opnieuw openen past het niet opnieuw toe", s.pg.locator(".pos-regel button", has_text="Gratis via").count() == 0
        and s.lees("posBereken(posOrder()).gratis") == pax * 0 + 1300 + (pax - 2) * 550)
    lijst_open(s, rb)
    blok = s.pg.locator(".slideover #edBx").inner_text()
    U.t("het reserveringsdashboard toont 'verstrekt in de kassa', zonder knop om het nog eens te doen",
        "in de kassa" in blok and s.pg.locator(".slideover #edBx button", has_text="Beloning verstrekt").count() == 0, blok[:120])
    s.sluit_paneel()
    na_flow(s, U, "inchecken en verstrekken")
    s.sluit()

    # ============ 7 en 8: afgesproken korting, tafel verplaatsen, rekening splitsen ============
    s = Sessie(p, tijd=KLOK)
    s.naar("Integraties"); s.pg.locator(".intg", has_text="Guestit Kassa").locator("button").click(); s.rust(300)
    rk = res_id(s, "Kok")
    lijst_open(s, rk)
    s.pg.locator(".slideover button", has_text="Afspraak toevoegen").click(); s.rust(250)
    s.pg.locator('.slideover [data-vd="zet"][data-veld="soort"][data-waarde="korting"]').click(); s.rust(200)
    s.pg.locator(".slideover button", has_text="Afspraak vastleggen").click(); s.rust(300)
    U.t("een afgesproken korting vastleggen bij de reservering", r_veld(s, rk, "(r.voordelen||[]).map(v=>v.label)") == ["10% korting op de rekening"])
    s.sluit_paneel()
    naar_kassa(s); kies_res(s, rk)
    U.t("de kassa onderscheidt de korting van het gratis product (eigen icoon en tekst)",
        s.pg.locator(".pos-paneel .pos-vdr", has_text="10% korting op de rekening").count() == 1 and s.pg.locator(".pos-paneel .pos-vdr", has_text="Booking Experience").count() == 1)
    paneel(s, "Gast gearriveerd"); paneel(s, "openen")
    for naam in ("Gyoza", "Ramen tonkotsu", "Ramen tonkotsu"): product(s, naam)
    s.pg.locator(".pos-rek .pos-vdr", has_text="10% korting").locator("button", has_text="Toepassen").click(); s.rust(300)
    korting = s.lees("posBereken(posOrder()).korting")
    U.t("de korting staat op de rekening: 10% van €48,50", korting == 485, korting)
    s.pg.locator(".pos-rek button", has_text="Tafel verplaatsen").click(); s.rust(250)
    chip = s.pg.locator(".pos-rek .pos-tijden .chip").first
    naar = chip.inner_text().split(" ·")[0]; chip.click(); s.rust(300)
    U.t(f"acceptatie 7: tafel verplaatst naar {naar}: rekening en reservering verhuizen mee",
        s.lees("seatNaam(posOrder().seatId)") == naar and r_veld(s, rk, "seatNaam(r.seatId)") == naar)
    U.t("acceptatie 7: de korting blijft gekoppeld", s.lees("posOrder().kortingen.length") == 1 and s.lees("posBereken(posOrder()).korting") == 485)
    s.pg.locator(".pos-rek button", has_text="Rekening splitsen").click(); s.rust(250)
    s.pg.locator(".pos-deel button.rg").first.click(); s.rust(250)
    check = s.pg.locator(".pos-check").first.inner_text()
    U.t("acceptatie 8: gesplitst — de delen tellen op tot de rekening, korting één keer", "= de rekening" in check and "één keer" in check, check)
    s.pg.screenshot(path=s.screenshot_pad("pos-splitsen.png"))
    s.pg.locator(".pos-deel button", has_text="Deel 1 afrekenen").click(); s.rust(250)
    s.pg.locator(".pos-deel button", has_text="Deel 2 afrekenen").click(); s.rust(300)
    gebruik = r_veld(s, rk, "r.voordelen[0].gebruik.map(g=>[g.aantal,g.bedrag,g.apparaat])")
    U.t("acceptatie 8: na het afrekenen van beide delen één keer korting geregistreerd (€4,85)", gebruik == [[1, 485, "kassa"]], gebruik)
    U.t("afrekenen sluit de tafel en zet het bezoek op vertrokken", r_veld(s, rk, "r.visit") == "klaar" and s.lees("S.pos.scherm") == "tafels")
    na_flow(s, U, "korting, verplaatsen en splitsen")
    s.sluit()

    # ============ 10 en 11: netwerkuitval, lokale kopie, synchroniseren zonder dubbelingen ============
    s = Sessie(p, tijd=KLOK)
    kassa_aan(s)
    rb, rj = res_id(s, "Bakker"), res_id(s, "Jonker")
    s.pg.locator(".pos-sim button", has_text="Verbinding verbreken").click(); s.rust(300)
    U.t("acceptatie 10: de kassa zegt dat er geen verbinding is en hoe oud de gegevens zijn",
        s.pg.locator(".pos-stale").count() == 1 and "Geen verbinding" in s.pg.locator(".pos-net").inner_text() and "waren" in s.pg.locator(".pos-stale").inner_text())
    U.t("acceptatie 10: …en dat beschikbaarheid en voordelen dan niet gegarandeerd zijn", "niet gegarandeerd" in s.pg.locator(".pos-stale").inner_text())
    rw = widget_boek(s, "Tijdens Storing", "storing@voorbeeld.nl", "0612341002")
    naar_kassa(s); tab(s, "Reserveringen")
    U.t("acceptatie 10: een online boeking tijdens de storing staat nog niet in de lokale kopie", bool(rw) and s.pg.locator(f'.pos-rij[data-res="{rw}"]').count() == 0)
    kies_res(s, rb); paneel(s, "Gast gearriveerd")
    U.t("offline inchecken: bewaard en zichtbaar als 'wacht op synchronisatie'", "wacht op synchronisatie" in s.pg.locator(".pos-paneel").inner_text()
        and r_veld(s, rb, "r.visit") == "verwacht")
    paneel(s, "openen"); product(s, "Cava"); product(s, "Cava")
    s.pg.locator(".pos-regel button", has_text="Gratis via Booking Experience").click(); s.rust(300)
    U.t("offline voordeel toepassen kan (de lokale server bewaakt het aantal)", s.lees("posBereken(posOrder()).gratis") == 1300 and r_veld(s, rb, "(r.exp.gebruik||[]).length") == 0)
    lijst_open(s, rj)
    s.meer_actie("Annuleren"); s.sluit_paneel()
    U.t("intussen annuleert de gastvrouw in Reserveringen een andere gast", r_veld(s, rj, "r.st") == "gean")
    naar_kassa(s); kies_res(s, rj); paneel(s, "Gast gearriveerd")
    tab(s, "Sync")
    U.t("de wachtrij toont wat er nog verwerkt moet worden", s.lees("S.pos.outbox.length") >= 4 and s.pg.locator(".pos-sync .rij").count() >= 4)
    n0 = s.aantal_res()
    s.pg.locator(".pos-sim button", has_text="Verbinding herstellen").click(); s.rust(400)
    U.t("acceptatie 11: na herstel is alles verwerkt", s.lees("S.pos.outbox.length") == 0 and r_veld(s, rb, "r.visit") == "gezeten"
        and r_veld(s, rb, "r.exp.gebruik.map(g=>[g.aantal,g.apparaat,g.offline])") == [[2, "kassa", True]])
    U.t("acceptatie 11: de online boeking van tijdens de storing is nu in de kassa", s.lees(f"!!posRes('{rw}')"))
    U.t("acceptatie 11: geen dubbele reserveringen", s.aantal_res() == n0)
    conflict = s.pg.locator(".pos-paneel .pos-notitie", has_text="Jonker")
    U.t("tegenstrijdigheid wordt gemeld, niet stil overschreven (geannuleerd maar binnen)", conflict.count() == 1 and r_veld(s, rj, "r.st") == "gean")
    s.pg.locator(".pos-sim button", has_text="Opnieuw verzenden").click(); s.rust(300)
    U.t("acceptatie 11: opnieuw verzenden verwerkt niets twee keer", "niets dubbel" in toast(s) and s.aantal_res() == n0
        and r_veld(s, rb, "r.exp.gebruik.length") == 1)
    conflict.locator("button", has_text="Reservering herstellen").click(); s.rust(300)
    U.t("de manager lost het conflict op: reservering hersteld", r_veld(s, rj, "r.st") == "bev")
    s.pg.screenshot(path=s.screenshot_pad("pos-synchronisatie.png"))
    na_flow(s, U, "netwerkuitval")
    s.sluit()

    # ============ rechten in de kassa ============
    s = Sessie(p, tijd=KLOK)
    s.naar("Integraties"); s.pg.locator(".intg", has_text="Guestit Kassa").locator("button").click(); s.rust(300)
    s.pg.locator("button.who").click(); s.rust(200); s.pg.locator("#userMenu button", has_text="Ming").click(); s.rust(300)
    naar_kassa(s)
    rb = res_id(s, "Bakker"); kies_res(s, rb)
    U.t("rechten: bediening kan niet annuleren (knop uit, met reden)", s.pg.locator(".pos-paneel button[disabled]", has_text="Annuleren").count() == 1
        and "mag niet annuleren" in s.pg.locator(".pos-paneel").inner_text())
    paneel(s, "Gast gearriveerd"); paneel(s, "openen")
    product(s, "Cava"); s.pg.locator(".pos-regel button", has_text="Gratis via").click(); s.rust(300)
    U.t("rechten: bediening kan inchecken en het voordeel toepassen", r_veld(s, rb, "r.visit") == "gezeten" and r_veld(s, rb, "r.exp.gebruik.length") == 1)
    s.pg.locator(".pos-regel button", has_text="Terugdraaien").click(); s.rust(300)
    U.t("rechten: terugdraaien is voorbehouden aan wie mag corrigeren", r_veld(s, rb, "r.exp.gebruik.filter(g=>g.status!=='teruggedraaid').length") == 1)
    na_flow(s, U, "rechten")
    s.sluit()

    # ============ 12: zelfstandig, en de kassakoppeling bij een experience ============
    s = Sessie(p, tijd=KLOK)
    s.naar("Booking Experiences"); s.rij("Vroeg aan tafel")
    U.t("acceptatie 12: zonder kassa zegt de editor hoe het verstrekken gaat", "registreert de bediening het verstrekken" in s.pg.locator(".edwrap").inner_text())
    rb = res_id(s, "Bakker")
    lijst_open(s, rb)
    U.t("zelfstandig: zonder afspraken één rustige regel met 'Afspraak toevoegen'",
        s.pg.locator(".slideover .vd-leeg").count() == 1
        and s.lees("document.querySelector('.slideover .vd-leeg').getBoundingClientRect().height") <= 96
        and s.pg.locator(".slideover .vd-leeg button", has_text="Afspraak toevoegen").count() == 1)
    bron = s.pg.locator(".slideover .field", has=s.pg.locator("label", has_text="Bron")).first.inner_text()
    U.t("zelfstandig: 'Kassa' staat niet tussen de bronnen om te kiezen", "Kassa" not in bron, bron[:80])
    s.pg.locator(".slideover #edBx button", has_text="Beloning verstrekt").click(); s.rust(300)
    U.t("acceptatie 12: zelfstandig registreert de bediening het verstrekken in Reserveringen", r_veld(s, rb, "!!r.exp.verstrekt") is True)
    s.sluit_paneel()
    U.t("acceptatie 12: geen Kassa in het menu en de reserveringsflow werkt", s.lees("canNav('pos')") is False and bool(widget_boek(s, "Zelfstandig", "z@voorbeeld.nl", "0612341003")))
    s.naar("Integraties"); s.pg.locator(".intg", has_text="Guestit Kassa").locator("button").click(); s.rust(300)
    s.naar("Booking Experiences"); s.rij("Vroeg aan tafel")
    U.t("gekoppeld: de editor vraagt welke kassaproducten gratis zijn", s.pg.locator(".edwrap .field", has_text="In de kassa").count() == 1)
    s.pg.locator('.edwrap [data-actie=bxZet][data-veld=pgroep][data-waarde=fris]').click(); s.rust(200)
    U.t("de kassagroep van de beloning is in te stellen (frisdrank)", s.lees("bxVan('bx1').beloning.pos.groep") == "fris")
    s.pg.locator('.edwrap [data-actie=bxZet][data-veld=soort][data-waarde=korting]').click(); s.rust(200)
    U.t("een korting als beloning: 10% op de rekening", s.lees("[bxVan('bx1').beloning.soort, bxVan('bx1').beloning.label]") == ["korting", "10% korting op de rekening"])
    na_flow(s, U, "zelfstandig en koppeling")
    s.sluit()

    # ============ handheld 390 px ============
    s = Sessie(p, breed=390, hoog=844, touch=True, tijd=KLOK)
    s.naar("Integraties"); s.pg.locator(".intg", has_text="Guestit Kassa").locator("button").tap(); s.rust(300)
    naar_kassa(s)
    rb = res_id(s, "Bakker")
    tafel = r_veld(s, rb, "r.seatId"); zone = s.lees(f"allTables().find(t=>t.id==='{tafel}').zid")
    s.pg.locator(f'.pos-zones [data-zone="{zone}"]').tap(); s.rust(200)
    s.pg.locator(f'.pos-tafel[data-seat-id="{tafel}"]').tap(); s.rust(300)
    s.pg.locator(".pos-paneel button", has_text="Tafel openen voor Bakker").tap(); s.rust(400)
    U.t("390 px: tik op de tafel opent de werkplek met de afspraak bovenaan", s.lees("S.pos.scherm") == "tafel" and s.pg.locator(".pos-rek .pos-vdr", has_text="Booking Experience").count() == 1)
    s.pg.locator(".pos-hhseg button", has_text="Bestellen").tap(); s.rust(250)
    U.t("390 px: ook tijdens het bestellen blijft de afspraak in beeld", s.pg.locator(".pos-vdr", has_text="Booking Experience").count() == 1)
    s.pg.locator('.pos-cats [data-g="welkom"]').tap(); s.rust(150); s.pg.locator(".pos-prod", has_text="Cava").tap(); s.rust(200)
    s.pg.locator(".pos-vdr button", has_text="Toepassen op Cava").tap(); s.rust(300)
    U.t("390 px: toepassen met één tik vanaf de afspraak", r_veld(s, rb, "r.exp.gebruik.length") == 1)
    s.pg.locator(".pos-hhseg button", has_text="Rekening").tap(); s.rust(250)
    klein = s.lees("[...document.querySelectorAll('.kassa button')].filter(b=>{const r=b.getBoundingClientRect(); return r.width>0 && r.height>0 && r.height<40;}).length")
    U.t("390 px: knoppen in de kassa zijn ruim genoeg om te tikken (≥ 40 px, meeste ≥ 48 px)", klein == 0, klein)
    U.t("390 px: geen horizontale scroll van de pagina", s.lees("document.documentElement.scrollWidth <= window.innerWidth + 1"))
    s.pg.screenshot(path=s.screenshot_pad("pos-handheld.png"))
    na_flow(s, U, "handheld")
    s.sluit()

U.einde()
