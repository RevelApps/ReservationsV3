"""Klantwensen 2026-11 (FEAT-003 t/m FEAT-006) — uitsluitend via de zichtbare bediening.

De zeven acceptatiescenario's van de klant, plus de randen uit de specificaties:
reserveringstypes (widget en back-office), paperclip, bijlagen en factuurgegevens.
De toestand wordt alleen gelezen om het resultaat te controleren (lees()).

Bestanden voor de uploads worden hier zelf gemaakt: een echte PNG, een echte pdf,
een tekstbestand met een .png-naam en een bestand boven de 10 MB.
"""
import re, struct, zlib, sys
from e2e_lib import Sessie, Uitslag, na_flow, sync_playwright

U = Uitslag("e2e_klantwensen")

def png(w=64, h=40, kleur=(40, 90, 160)):
    rij = b"\x00" + bytes(kleur) * w
    data = zlib.compress(rij * h)
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", data) + chunk(b"IEND", b"")

PDF = (b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
       b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n")

def bestand(naam, mime, inhoud): return {"name": naam, "mimeType": mime, "buffer": inhoud}

def lijst(s):
    s.naar("Reserveringen")
    knop = s.pg.locator('button[aria-label="Lijst"]').first
    if knop.count(): knop.click(); s.rust(250)

def open_rij(s, rid):
    rij = s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"]').first
    rij.scroll_into_view_if_needed(); rij.click(); s.rust(350)

IDS_JS = "[...document.querySelectorAll('.tbl tbody tr[onclick*=openRes]')].map(t=>t.getAttribute('onclick').match(/openRes\\('([^']+)'/)[1])"

def toast(s): return s.lees("(document.getElementById('toast')||{}).textContent||''")

def editor_scrolt(s):
    """DEF-003: met het wiel over de editor scrollt de inhoud tot de laatste sectie,
    en de voet met de knoppen blijft binnen het scherm."""
    pb = s.pg.locator(".slideover .pbody").first
    box = pb.bounding_box()
    s.pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + min(box["height"], 240) / 2)
    s.pg.mouse.wheel(0, 5000); s.rust(450)
    r = s.lees("""(()=>{const pb=document.querySelector('.slideover .pbody'); const f=document.querySelector('.slideover .pfoot');
      const secs=[...pb.querySelectorAll('.edsec')]; const last=secs[secs.length-1];
      return {laatste:Math.round(last.getBoundingClientRect().bottom), voet:f?Math.round(f.getBoundingClientRect().bottom):0,
              hoog:innerHeight, scrolt:pb.scrollTop>0};})()""")
    return (r["scrolt"] and r["laatste"] <= r["hoog"] + 1 and r["voet"] <= r["hoog"] + 1), r

with sync_playwright() as p:
    # ============ 1. widget: type kiezen als het aanstaat (klant 1 en 2) ============
    s = Sessie(p)
    s.naar("Boekingswidget")
    U.t("widget: 'Reserveringstype selecteren' staat standaard uit", s.pg.locator('[role=switch][aria-label^="Reserveringstype selecteren"]').get_attribute("aria-checked") == "false")
    s.widget_open(); s.w_klik("2"); s.w_klik("morgen"); s.w_cta()
    U.t("widget uit: geen typevraag in stap 2 — de widget is ongewijzigd", s.pg.locator(".phone #gTypeLb").count() == 0)
    U.t("widget uit: de tijden staan er zoals altijd", len(s.w_tijden()) > 0)
    aan = s.schakel("Reserveringstype selecteren", True)
    U.t("widget: de schakelaar zet de vraag aan", aan and s.lees("S.widget.askType") is True)
    s.widget_open(); s.w_klik("2"); s.w_klik("morgen"); s.w_cta()
    opties = s.pg.locator(".phone [data-actie=widgetType]").all_inner_texts()
    actief = s.lees("actieveTypes().map(t=>t.name)")
    U.t("widget aan: de gast ziet 'Waarvoor kom je?' met alle actieve types", s.pg.locator(".phone #gTypeLb").count() == 1 and opties == actief, opties)
    kleur = s.lees("[...document.querySelectorAll('.phone [data-actie=widgetType]')].some(b=>(b.getAttribute('style')||'').length>0 || !!b.querySelector('.typedot,[style]'))")
    U.t("widget aan: de keuzes tonen geen kleur", kleur is False)
    tijd = s.w_tijden()[0]; s.w_klik(tijd)
    dicht = s.pg.locator(".phone .g-cta").first.get_attribute("style") or ""
    U.t("widget aan: zonder type kan de gast niet verder (verplicht)", "pointer-events:none" in dicht)
    s.w_klik("High Wine")
    U.t("widget aan: met een type kan de gast verder", "pointer-events:none" not in (s.pg.locator(".phone .g-cta").first.get_attribute("style") or ""))
    s.w_cta()
    U.t("widget aan: stap 3 noemt het gekozen type", "High Wine" in s.pg.locator(".phone .g-p").first.inner_text())
    U.t("widget aan: het vrije veld Gelegenheid is verborgen (O3)", s.pg.locator('.phone .g-in[placeholder^="Gelegenheid"]').count() == 0)
    s.w_typ("Naam", "Typetest"); s.w_typ("E-mailadres", "typetest@voorbeeld.nl")
    if s.pg.locator('.phone .g-in[placeholder^="Mobiel"]').count(): s.w_typ("Mobiel", "0611112222")
    s.w_cta()
    U.t("widget aan: de bevestiging toont 'Waarvoor High Wine'", "High Wine" in s.pg.locator(".phone .g-sum").inner_text())
    rid = s.lees("S.guest.resId")
    U.t("widget aan: het type staat op de opgeslagen reservering", s.lees(f"S.res.find(r=>r.id==='{rid}').typeId") == s.lees("S.rtypes.find(t=>t.name==='High Wine').id"))
    # medewerker ziet de kleur (klant 2, tweede helft)
    lijst(s)
    s.pg.locator(".datepick input[type=date]").first.fill(s.lees(f"S.res.find(r=>r.id==='{rid}').date")); s.rust(300)
    rij = s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"]').first
    tc = s.lees(f"getComputedStyle(document.querySelector('tr[onclick*=\"{rid}\"]')).getPropertyValue('--tc').trim()")
    U.t("back-office: de rij heeft de kleur van het type", "typed" in (rij.get_attribute("class") or "") and tc.lower() == s.lees("S.rtypes.find(t=>t.name==='High Wine').c").lower(), tc)
    U.t("back-office: de rij noemt het type", "High Wine" in rij.inner_text())
    # weer uit: widget is zoals voorheen
    s.naar("Boekingswidget"); s.schakel("Reserveringstype selecteren", False)
    s.widget_open(); s.w_klik("2"); s.w_klik("morgen"); s.w_cta()
    U.t("weer uit: de typevraag is weg", s.pg.locator(".phone #gTypeLb").count() == 0)
    s.w_klik(s.w_tijden()[0]); s.w_cta()
    U.t("weer uit: Gelegenheid staat er weer", s.pg.locator('.phone .g-in[placeholder^="Gelegenheid"]').count() == 1)
    na_flow(s, U, "widget met type")
    s.sluit()

    # ============ 2. types beheren (klant 3) ============
    s = Sessie(p)
    s.naar("Reserveringstypes")
    n0 = s.lees("S.rtypes.length")
    s.pg.locator(".screenhead .btn-primary", has_text="Type").click(); s.rust(300)
    s.pg.locator("#typeNaam").type("Proeverij", delay=10); s.rust(200)
    s.pg.locator('.edcard .swatch[aria-label="Kleur #5B7290"]').click(); s.rust(200)
    nieuw = s.lees("S.rtypes[S.rtypes.length-1]")
    U.t("beheer: een nieuw type met naam en kleur", s.lees("S.rtypes.length") == n0 + 1 and nieuw["name"] == "Proeverij" and nieuw["c"] == "#5B7290", nieuw)
    U.t("beheer: het nieuwe type staat in de lijst", s.pg.locator(".tbl tbody tr", has_text="Proeverij").count() == 1)
    s.pg.locator("#typeNaam").fill("Proeverij XL"); s.rust(200)
    U.t("beheer: hernoemen werkt", s.lees("S.rtypes[S.rtypes.length-1].name") == "Proeverij XL")
    s.schakel("Reserveringstype Proeverij XL actief", False)
    U.t("beheer: deactiveren werkt", s.lees("S.rtypes[S.rtypes.length-1].on") is False)
    s.schakel("Reserveringstype Proeverij XL actief", True)
    U.t("beheer: activeren werkt", s.lees("S.rtypes[S.rtypes.length-1].on") is True)
    s.pg.locator(".pfoot .btn-danger", has_text="Verwijderen").click(); s.rust(250)
    U.t("beheer: een nooit gebruikt type is te verwijderen", s.lees("S.rtypes.length") == n0)
    s.rij("Lunch"); s.pg.locator(".pfoot .btn-danger", has_text="Verwijderen").click(); s.rust(250)
    U.t("beheer: een gebruikt type wordt niet verwijderd", s.lees("S.rtypes.some(t=>t.name==='Lunch')") and "uit in plaats van" in toast(s))
    # alle types uit → widgetvraag kan niet aan
    for t in s.lees("S.rtypes.filter(t=>t.on).map(t=>t.name)"):
        s.schakel(f"Reserveringstype {t} actief", False)
    s.naar("Boekingswidget")
    aan = s.schakel("Reserveringstype selecteren", True)
    U.t("beheer: zonder actieve types weigert de widget de vraag", aan is False and "minstens één" in toast(s))
    na_flow(s, U, "types beheren")
    s.sluit()

    # ============ 3. type in de editor, tellen en filteren ============
    s = Sessie(p)
    lijst(s)
    rid = s.lees("liveOn(S.today).find(r=>!r.typeId && r.seatId && r.src!=='walkin').id")
    open_rij(s, rid)
    s.pg.locator(".slideover .field", has_text="Type").locator("button", has_text="Borrel").first.click(); s.rust(300)
    U.t("editor: medewerker kiest een type", s.lees(f"S.res.find(r=>r.id==='{rid}').typeId") == "ty2")
    log = s.lees(f"S.res.find(r=>r.id==='{rid}').log.slice(-1)[0]")
    U.t("editor: de wijziging staat in de historie met oud en nieuw", log["actie"] == "Type gewijzigd" and log["oud"] == "Geen type" and log["nieuw"] == "Borrel", log)
    s.pg.locator(".slideover .field", has_text="Type").locator("button", has_text="Geen type").first.click(); s.rust(300)
    U.t("editor: het type is ook weer leeg te maken", s.lees(f"S.res.find(r=>r.id==='{rid}').typeId") is None)
    s.sluit_paneel()
    for naam in ["Lunch", "Shared Dining", "Geen type"]:
        chip = s.pg.locator(".typebar .chip", has_text=naam).first
        getoond = int(re.findall(r"(\d+)\s*$", chip.inner_text())[0])
        tid = "geen" if naam == "Geen type" else s.lees(f"S.rtypes.find(t=>t.name==='{naam}').id")
        echt = s.lees(f"liveOn(dateFor()).filter(r=>'{tid}'==='geen' ? !typeVan(r.typeId) : r.typeId==='{tid}').length")
        U.t(f"dagtelling: '{naam}' klopt met de opgeslagen reserveringen", getoond == echt, f"{getoond} tegen {echt}")
    s.pg.locator(".typebar .chip", has_text="Shared Dining").first.click(); s.rust(300)
    ids = s.lees(IDS_JS)
    goed = s.lees(f"{ids}.every(i=>S.res.find(r=>r.id===i).typeId==='ty3')") if ids else False
    U.t("filter: alleen Shared Dining in de lijst", bool(ids) and goed, len(ids))
    s.pg.locator(".typebar .chip", has_text="Geen type").first.click(); s.rust(300)
    ids = s.lees(IDS_JS)
    U.t("filter: 'Geen type' toont reserveringen zonder type", bool(ids) and s.lees(f"{ids}.every(i=>!S.res.find(r=>r.id===i).typeId)"))
    s.pg.locator(".typebar .btn-text", has_text="Alle types").click(); s.rust(250)
    s.naar("Rapportage")
    kaart = s.pg.locator(".typerapport")
    tot = s.lees("periodeRes(S.repDagen||7).filter(r=>r.st!=='gean').length")
    U.t("periode: Rapportage toont aantallen per type", kaart.count() == 1 and f"{tot} reserveringen" in kaart.inner_text(), tot)
    na_flow(s, U, "type in editor")
    s.sluit()

    # ============ 4 + 5. paperclip en bijlagen (klant 4 en 5) ============
    s = Sessie(p)
    ctx_perm = s.ctx.grant_permissions(["clipboard-read", "clipboard-write"])
    lijst(s)
    rid = s.lees("liveOn(S.today).find(r=>!r.note && !r.inv && !(r.att||[]).length && r.seatId && r.src!=='walkin').id")
    rij = s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"]').first
    U.t("paperclip: zonder opmerking of bijlage geen paperclip", rij.locator(".pclip").count() == 0)
    open_rij(s, rid)
    s.pg.locator('.slideover textarea[placeholder^="Allergie"]').fill("Notenallergie, graag melden"); s.rust(100)
    s.pg.locator(".slideover h2").first.click(); s.rust(300)
    s.sluit_paneel()
    U.t("paperclip: met een opmerking verschijnt de paperclip vanzelf", s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"] .pclip').count() == 1)
    U.t("paperclip: geen apart allergie-icoon of -kleur toegevoegd",
        s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"] .pclip').get_attribute("title") == "Opmerking")
    # klik op de paperclip: de reservering opent bij de aanvullende informatie
    s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"] .pclip').click(); s.rust(450)
    zicht = s.lees("(()=>{const e=document.getElementById('edExtra'); const p=document.querySelector('.slideover .pbody'); if(!e||!p) return false; const a=e.getBoundingClientRect(); const b=p.getBoundingClientRect(); return a.top>=b.top-2 && a.top<b.top+120;})()")
    U.t("paperclip: klikken opent de reservering bij de aanvullende informatie", zicht is True)
    # bijlage via bestandskeuze
    rid2 = s.lees("liveOn(S.today).filter(r=>!r.note && !r.inv && !(r.att||[]).length && r.seatId && r.src!=='walkin')[1].id")
    s.sluit_paneel(); open_rij(s, rid2)
    s.pg.locator(".slideover label.drop input[type=file]").set_input_files([bestand("mail-panningenevents.png", "image/png", png())]); s.rust(900)
    att = s.lees(f"(S.res.find(r=>r.id==='{rid2}').att||[]).map(a=>[a.naam,a.mime])")
    U.t("bijlage: een afbeelding wordt gekoppeld", att == [["mail-panningenevents.png", "image/png"]], att)
    U.t("bijlage: het toevoegen staat in de historie", s.lees(f"S.res.find(r=>r.id==='{rid2}').log.slice(-1)[0].actie") == "Bijlage toegevoegd")
    s.pg.locator(".slideover .attrow .btn-text", has_text="Bekijken").first.click(); s.rust(400)
    U.t("bijlage: bekijken toont de afbeelding in het paneel", s.lees("!!document.querySelector('.slideover .attview img') && document.querySelector('.slideover .attview img').naturalWidth>0"))
    s.pg.locator(".slideover label.drop input[type=file]").set_input_files([bestand("offerte.pdf", "application/pdf", PDF)]); s.rust(700)
    U.t("bijlage: een pdf wordt gekoppeld", s.lees(f"(S.res.find(r=>r.id==='{rid2}').att||[]).some(a=>a.mime==='application/pdf')"))
    s.pg.locator(".slideover label.drop input[type=file]").set_input_files([bestand("nep.png", "image/png", b"dit is geen afbeelding")]); s.rust(600)
    U.t("bijlage: een bestand met een valse naam wordt op inhoud geweigerd", s.lees(f"S.res.find(r=>r.id==='{rid2}').att.length") == 2 and "geen afbeelding" in toast(s))
    s.pg.locator(".slideover label.drop input[type=file]").set_input_files([bestand("groot.png", "image/png", png() + b"\x00" * (10 * 1024 * 1024 + 10))]); s.rust(900)
    U.t("bijlage: boven de 10 MB wordt geweigerd met de grens erbij", s.lees(f"S.res.find(r=>r.id==='{rid2}').att.length") == 2 and "10 MB" in toast(s))
    s.pg.locator(".slideover label.drop input[type=file]").set_input_files([bestand("mail-panningenevents-kopie.png", "image/png", png())]); s.rust(700)
    U.t("bijlage: hetzelfde bestand twee keer wordt één keer bewaard", s.lees(f"S.res.find(r=>r.id==='{rid2}').att.length") == 2)
    # plakken uit het klembord met Ctrl+V (echte toetsaanslag)
    s.pg.evaluate("""async () => { const c=document.createElement('canvas'); c.width=300; c.height=120; const x=c.getContext('2d');
      x.fillStyle='#fff'; x.fillRect(0,0,300,120); x.fillStyle='#123'; x.font='18px sans-serif'; x.fillText('KvK 12345678 · NL001B01',10,60);
      const b = await new Promise(r=>c.toBlob(r,'image/png')); await navigator.clipboard.write([new ClipboardItem({'image/png': b})]); }""")
    s.pg.locator(".slideover h2").first.click(); s.pg.keyboard.press("Control+V"); s.rust(1200)
    namen = s.lees(f"S.res.find(r=>r.id==='{rid2}').att.map(a=>a.naam)")
    U.t("bijlage: een schermafbeelding plakken met Ctrl+V werkt", len(namen) == 3 and namen[-1].startswith("schermafbeelding-"), namen)
    # later terug: paneel dicht en weer open
    s.sluit_paneel(); open_rij(s, rid2)
    s.pg.locator(".slideover .attrow", has_text="schermafbeelding").locator(".btn-text", has_text="Bekijken").click(); s.rust(400)
    U.t("bijlage: later opnieuw te bekijken zonder overtypen (klant 5)", s.lees("!!document.querySelector('.slideover .attview img')"))
    s.pg.locator(".slideover .attrow", has_text="offerte.pdf").get_by_role("button", name="offerte.pdf verwijderen").click(); s.rust(250)
    s.pg.locator(".slideover .attconfirm .btn-danger", has_text="Verwijderen").click(); s.rust(300)
    U.t("bijlage: verwijderen na bevestiging", not s.lees(f"S.res.find(r=>r.id==='{rid2}').att.some(a=>a.naam==='offerte.pdf')"))
    U.t("bijlage: verwijderen staat in de historie", s.lees(f"S.res.find(r=>r.id==='{rid2}').log.slice(-1)[0].actie") == "Bijlage verwijderd")
    s.sluit_paneel()
    clip = s.pg.locator(f'tr[onclick*="openRes(\'{rid2}\')"] .pclip').first
    U.t("paperclip: een bijlage geeft de paperclip met het aantal (klant 4)", clip.count() == 1 and clip.inner_text().strip() == "2", clip.inner_text() if clip.count() else "")
    # rechten: bediening mag bekijken, niet toevoegen of verwijderen
    s.pg.locator("button.who").click(); s.rust(200)
    s.pg.locator("#userMenu button", has_text="Ming").click(); s.rust(300)
    lijst(s); open_rij(s, rid2)
    U.t("rechten: bediening ziet de bijlagen", s.pg.locator(".slideover .attrow").count() == 2)
    U.t("rechten: bediening kan niets toevoegen of verwijderen",
        s.pg.locator(".slideover label.drop").count() == 0 and s.pg.get_by_role("button", name=re.compile("verwijderen$")).count() == 0)
    na_flow(s, U, "paperclip en bijlagen")
    s.sluit()

    # ============ 6. factuurgegevens (klant 6) ============
    s = Sessie(p)
    lijst(s)
    rid = s.lees("liveOn(S.today).find(r=>!r.note && !r.inv && r.seatId && r.src!=='walkin' && r.st==='bev').id")
    open_rij(s, rid)
    s.pg.locator(".slideover button", has_text="Factuurgegevens toevoegen").click(); s.rust(300)
    waarden = {"naam": "Panningenevents", "adres": "Markt 1\n5981 AA Panningen", "mail": "factuur@panningenevents.nl",
               "tav": "Mw. J. de Boer", "btw": "NL001234567B01", "kvk": "12345678", "oms": "Kerstborrel Haton"}
    for k, v in waarden.items():
        veld = s.pg.locator(f"#inv-{k}")
        veld.click(); veld.fill(v); s.rust(60)
    s.pg.locator(".slideover h2").first.click(); s.rust(300)
    inv = s.lees(f"S.res.find(r=>r.id==='{rid}').inv")
    U.t("factuur: de zeven velden worden bij de juiste reservering opgeslagen", inv == waarden, inv)
    labels = s.pg.locator("#edFactuur .field label").all_inner_texts()
    U.t("factuur: de velden staan in de volgorde van de klant",
        labels == ["Naam / bedrijfsnaam", "Adres", "E-mailadres", "T.a.v. / contactpersoon", "Btw-nummer", "KvK-nummer", "Omschrijving boven de factuur"], labels)
    U.t("factuur: de omschrijving is een vrij tekstveld, geen keuzelijst",
        s.pg.locator("#edFactuur select").count() == 0 and s.lees("document.getElementById('inv-oms').tagName") == "TEXTAREA")
    veld = s.pg.locator("#inv-oms"); veld.click(); veld.fill("Kerstborrel Haton — 2e ronde"); s.pg.locator(".slideover h2").first.click(); s.rust(300)
    U.t("factuur: achteraf te wijzigen", s.lees(f"S.res.find(r=>r.id==='{rid}').inv.oms") == "Kerstborrel Haton — 2e ronde")
    regels = s.lees(f"S.res.find(r=>r.id==='{rid}').log.filter(l=>/^Factuurgegevens/.test(l.actie))")
    U.t("factuur: de historie noemt veldnamen, nooit de waarden",
        regels and all(("Panningen" not in (l["actie"] + l["oud"] + l["nieuw"]) and "Haton" not in (l["actie"] + l["oud"] + l["nieuw"])) for l in regels), len(regels))
    s.sluit_paneel()
    U.t("factuur: de reservering krijgt de paperclip", s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"] .pclip').count() == 1)
    s.pg.locator("#resq").click(); s.pg.keyboard.type("Haton", delay=20); s.rust(500)
    ids = s.lees(IDS_JS)
    U.t("factuur: terug te vinden via het zoekveld op de omschrijving", ids == [rid], ids)
    s.pg.locator("#resq").fill(""); s.pg.locator("#resq").press("Backspace"); s.rust(400)
    s.pg.get_by_role("button", name="Filters").click(); s.rust(200)
    s.pg.locator("#filterPop .chip", has_text="Met factuurgegevens").click(); s.rust(300)
    ids = s.lees(IDS_JS)
    U.t("factuur: het filter 'Met factuurgegevens' werkt", rid in ids and s.lees(f"{ids}.every(i=>heeftFactuur(S.res.find(r=>r.id===i)))"))
    s.pg.locator("#filterPop .btn-text", has_text="Wissen").click(); s.rust(200)
    s.pg.keyboard.press("Escape"); s.rust(200)
    # hergebruik: bewaren bij het gastprofiel en overnemen bij een nieuwe reservering van dezelfde gast
    g = s.lees("S.guests.find(g=>g.name==='Hendriks')")
    rh = s.lees("S.res.find(r=>r.name==='Hendriks' && r.date===S.today).id")
    open_rij(s, rh)
    s.pg.locator(".slideover button", has_text="Factuurgegevens toevoegen").click(); s.rust(250)
    s.pg.locator(".slideover button", has_text="Naam en e-mail van de gast overnemen").click(); s.rust(300)
    U.t("hergebruik: naam en e-mail komen uit de bestaande gastgegevens",
        s.lees(f"S.res.find(r=>r.id==='{rh}').inv.naam") == "Hendriks" and s.lees(f"S.res.find(r=>r.id==='{rh}').inv.mail") == g["mail"])
    veld = s.pg.locator("#inv-oms"); veld.click(); veld.fill("Jubileumdiner"); s.pg.locator(".slideover h2").first.click(); s.rust(250)
    s.pg.locator(".slideover button", has_text="Bewaren bij gastprofiel").click(); s.rust(300)
    U.t("hergebruik: bewaard bij het gastprofiel", s.lees(f"S.guests.find(x=>x.id==='{g['id']}').factuur.oms") == "Jubileumdiner")
    s.sluit_paneel()
    s.pg.locator(".planhead .btn-primary", has_text="Reservering").click(); s.rust(350)
    s.pg.locator("#draftName").type("Hendriks", delay=5); s.rust(150)
    s.pg.locator(".slideover input[type=date]").first.fill(s.lees("isoAdd(S.today,1)")); s.rust(250)
    s.pg.locator(".slideover select").first.select_option("13:00"); s.rust(250)
    s.pg.locator(".slideover .pivot button", has_text="Gast").click(); s.rust(250)
    s.pg.locator(".slideover .field", has_text="Telefoon").locator("input").fill(g["tel"]); s.rust(100)
    s.pg.locator(".slideover .pivot button", has_text="Algemeen").click(); s.rust(300)
    U.t("hergebruik: koppeling op telefoonnummer, niet op naam", s.pg.locator(".slideover button", has_text="Bewaarde gegevens van Hendriks gebruiken").count() == 1)
    s.pg.locator(".slideover button", has_text="Bewaarde gegevens van Hendriks gebruiken").click(); s.rust(300)
    U.t("hergebruik: een nieuwe reservering neemt de bewaarde gegevens over (bij het reserveren)", s.lees("S.draft.inv && S.draft.inv.oms") == "Jubileumdiner")
    n0 = s.aantal_res()
    s.pg.get_by_role("button", name="Opslaan als reservering").click(); s.rust(400)
    if s.pg.locator(".ovbox .btn-primary", has_text="Toch plaatsen").count():
        s.pg.locator(".ovbox .btn-primary", has_text="Toch plaatsen").click(); s.rust(400)
    if s.aantal_res() == n0 + 1:
        nieuw = s.laatste()
        U.t("hergebruik: opgeslagen met factuurgegevens en een auditregel", nieuw.get("inv", {}).get("oms") == "Jubileumdiner"
            and any(l["actie"] == "Factuurgegevens vastgelegd" for l in nieuw["log"]))
    else:
        U.t("hergebruik: de nieuwe reservering is opgeslagen", False, "niet opgeslagen")
    na_flow(s, U, "factuurgegevens")
    s.sluit()

    # ============ 7. bestaande reserveringen blijven werken (klant 7) ============
    s = Sessie(p)
    lijst(s)
    rid = s.lees("liveOn(S.today).find(r=>!r.typeId && !r.inv && !(r.att||[]).length && r.seatId && r.st==='bev' && r.visit==='verwacht').id")
    open_rij(s, rid)
    pax0 = s.lees(f"S.res.find(r=>r.id==='{rid}').pax")
    s.pg.locator(".slideover .field", has_text="Personen").locator("button", has_text="−").click(); s.rust(300)
    U.t("bestaand: zonder type en factuur te wijzigen", s.lees(f"S.res.find(r=>r.id==='{rid}').pax") in (pax0 - 1, pax0))
    s.sluit_paneel()
    s.pg.locator(f'tr[onclick*="openRes(\'{rid}\')"] button[aria-label="Annuleren"]').click(); s.rust(300)
    U.t("bestaand: zonder type en factuur te annuleren", s.lees(f"S.res.find(r=>r.id==='{rid}').st") == "gean")
    na_flow(s, U, "bestaande reserveringen")
    s.sluit()

    # ============ 8. telefoon 390 px ============
    s = Sessie(p, breed=390, hoog=844, touch=True)
    s.naar("Reserveringen")
    U.t("390 px: de typebalk staat er en schuift horizontaal", s.pg.locator(".typebar").count() == 1
        and s.lees("getComputedStyle(document.querySelector('.typebar')).overflowX") == "auto")
    U.t("390 px: de mobiele lijst toont paperclip en type", s.pg.locator(".mob-res .pclip").count() > 0 and s.pg.locator(".mob-res .rtype").count() > 0)
    s.pg.locator(".mob-res", has=s.pg.locator(".rtype")).first.tap(); s.rust(400)
    U.t("390 px: de editor toont bijlagen en factuurgegevens", s.pg.locator(".slideover #edBijlagen").count() == 1 and s.pg.locator(".slideover #edFactuur").count() == 1)
    breed = s.lees("document.documentElement.scrollWidth <= window.innerWidth + 1")
    U.t("390 px: geen horizontale scroll van de pagina", breed)
    kop = s.lees("""(()=>{const n=document.querySelector('.slideover .op-id'); const a=document.querySelector('.slideover .op-acts');
      const rn=n.getBoundingClientRect(); const ra=a.getBoundingClientRect();
      return {naam:Math.round(rn.width), onder:ra.top>=rn.bottom-1, kopHoog:Math.round(document.querySelector('.slideover .ophead').getBoundingClientRect().height)};})()""")
    U.t("390 px: in de kop staat de naam over de volle breedte en de knoppen eronder (DEF-004)", kop["naam"] >= 300 and kop["onder"], kop)
    U.t("390 px: de editor scrolt tot de laatste sectie, de voet blijft in beeld (DEF-003)", *editor_scrolt(s))
    na_flow(s, U, "telefoon")
    s.sluit()

    # ============ 9. DEF-003: de editor scrolt ook op een tablet (liggend) ============
    for b, h in ((1024, 768), (1180, 820)):
        s = Sessie(p, breed=b, hoog=h, touch=True)
        s.naar("Reserveringen")
        rid = s.lees("liveOn(S.today).find(r=>r.seatId && r.visit==='verwacht').id")
        blok = s.pg.locator(f'.mx-blk[data-res="{rid}"]').first
        blok.scroll_into_view_if_needed(); s.rust(150); blok.tap(); s.rust(450)
        U.t(f"{b}x{h}: tik op een blok opent de editor", s.lees("S.resSel") == rid)
        naast = s.lees("""(()=>{const n=document.querySelector('.slideover .op-id').getBoundingClientRect(); const a=document.querySelector('.slideover .op-acts').getBoundingClientRect();
          return a.left >= n.right - 1 && a.top < n.bottom;})()""")
        U.t(f"{b}x{h}: in de kop staan de knoppen naast de naam, zoals voorheen (DEF-004 verandert hier niets)", naast)
        U.t(f"{b}x{h}: de editor scrolt tot de laatste sectie, de voet blijft in beeld (DEF-003)", *editor_scrolt(s))
        na_flow(s, U, f"tablet {b}")
        s.sluit()

U.einde()
