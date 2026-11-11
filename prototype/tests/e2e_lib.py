"""Hulpmiddelen voor echte browserflows.

Regel: gedrag wordt uitsluitend via zichtbare bediening in gang gezet —
klikken, typen, selecteren, toetsen, tikken. `lees()` mag de toestand
uitlezen om het resultaat te controleren, maar weigert alles wat op een
mutatie lijkt (toewijzing, ++/--, of een bekende muterende functie).
"""
import re, sys
import klok  # noqa: F401  vaste browserklok
from gpad import HTML
from playwright.sync_api import sync_playwright

MUTATORS = r"\b(createReservation|updateReservation|changeBookingStatus|changeVisitState|render|go|gvSet|gNext|gBevestig|" \
           r"resSet|resSeat|setSt|newRes|saveDraft|placeWalkin|walkIn|addWait|offerWait|waitAnswer|genToggle|genSet|" \
           r"ruleStep|offerSet|offerToggle|offerDag|offerPax|addOffer|tblSet|comboSet|autoUitchecken|switchUser|" \
           r"push|splice|pop|shift|unshift|delete|logAudit|touchRes)\s*\("

def _alleen_lezen(js):
    kaal = re.sub(r"'[^']*'|\"[^\"]*\"|`[^`]*`", "''", js)
    kaal = re.sub(r"\b(const|let)\s+[\w,{}\s]+?=", "", kaal)      # lokale declaraties zijn geen mutatie
    if re.search(r"(?<![=!<>])=(?![=>])", kaal) or re.search(r"\+\+|--", kaal) or re.search(MUTATORS, kaal):
        raise AssertionError("lees() is alleen-lezen; mutatie gevonden in: " + js[:120])

class Uitslag:
    def __init__(self, naam):
        self.naam, self.ok, self.fout = naam, 0, 0
    def t(self, n, c, x=""):
        if c: self.ok += 1
        else: self.fout += 1
        print(("OK  " if c else "FOUT") + " " + n + (" " + str(x) if x != "" else ""))
    def einde(self):
        print(f"{self.naam}: {self.ok}/{self.ok+self.fout}")
        sys.exit(1 if self.fout else 0)

class Sessie:
    def __init__(self, p, breed=1440, hoog=900, touch=False, tijd=None):
        klok.KLOK = tijd or klok.STANDAARD
        self.b = p.chromium.launch()
        self.ctx = self.b.new_context(viewport={"width": breed, "height": hoog}, has_touch=touch)
        self.pg = self.ctx.new_page()
        self.fouten = []
        self.pg.on("pageerror", lambda e: self.fouten.append(str(e)))
        self.pg.on("console", lambda m: m.type == "error" and "Failed to load resource" not in m.text and self.fouten.append(m.text))
        self.pg.add_init_script("window.addEventListener('unhandledrejection',e=>{window.__rej=(window.__rej||[]).concat(String(e.reason))})")
        self.laad()

    def laad(self):
        """herladen = een onafhankelijk scenario: de demodag én de klok beginnen opnieuw"""
        if getattr(self, "_geladen", False):
            self.pg.clock.set_system_time(klok.KLOK)
        self._geladen = True
        self.pg.goto(HTML, wait_until="domcontentloaded")
        self.pg.wait_for_function("typeof S==='object' && S.res && S.res.length>100")
        self.pg.wait_for_timeout(300)

    def sluit(self): self.b.close()

    def screenshot_pad(self, naam):
        """screenshots voor de oplevering: ../docs/screenshots/<naam>"""
        import os
        d = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs", "screenshots")
        os.makedirs(d, exist_ok=True)
        return os.path.join(d, naam)

    def lees(self, js):
        _alleen_lezen(js)
        return self.pg.evaluate(js)

    def rust(self, ms=250): self.pg.wait_for_timeout(ms)

    # ---------- navigatie ----------
    def _menu(self):
        menu = self.pg.get_by_role("button", name="Menu openen")      # mobiel: menu eerst openen
        if menu.count() and menu.first.is_visible(): menu.first.click(); self.rust(300)

    def naar(self, label):
        pg = self.pg
        patroon = re.compile(r"^\s*" + re.escape(label))
        self._menu()
        item = pg.locator(".gnav .gnav-item", has_text=patroon)
        if not item.count():
            terug = pg.locator(".gnav-back")
            if terug.count() and label in ("Vandaag", "Reserveringen", "Nog toe te wijzen", "Tafeloverzicht", "Wachtlijst", "Gasten", "Rapportage"):
                terug.first.click(); self.rust(250)
            else:
                pg.locator(".gnav .gnav-item", has_text="Instellingen").first.click(); self.rust(250)
            self._menu()
            item = pg.locator(".gnav .gnav-item", has_text=patroon)
        item.first.click(); self.rust(300)

    def rij(self, tekst):
        """een rij in de linkerlijst van een instellingenscherm openen"""
        self.pg.locator(".tbl tbody tr", has_text=tekst).first.click(); self.rust(250)

    def schakel(self, naam, aan):
        """zet een schakelaar met deze toegankelijke naam op aan/uit via een klik"""
        sw = self.pg.locator(f'[role="switch"][aria-label^="{naam}"]').first
        if (sw.get_attribute("aria-checked") == "true") != aan:
            sw.click(); self.rust(200)
        sw = self.pg.locator(f'[role="switch"][aria-label^="{naam}"]').first
        return sw.get_attribute("aria-checked") == "true"

    def stepper(self, rijtekst, knop, keer=1):
        """klik keer × op − of + in de stepper van de rij met deze titel"""
        rij = self.pg.locator(".linkrow", has_text=rijtekst).first
        for _ in range(keer):
            rij.locator(".stepper button", has_text=knop).click(); self.rust(80)

    def kies(self, rijtekst, waarde):
        rij = self.pg.locator(".linkrow", has_text=rijtekst).first
        rij.locator("select").select_option(str(waarde)); self.rust(200)

    # ---------- widget ----------
    def widget_open(self):
        self.naar("Boekingswidget")
        self.pg.get_by_text("Opnieuw", exact=True).click(); self.rust(250)

    def w_klik(self, tekst):
        self.pg.locator(".g-opt", has_text=re.compile(r"^\s*" + re.escape(tekst) + r"\s*$")).first.click(); self.rust(150)

    def w_cta(self):
        self.pg.locator(".g-cta").first.click(); self.rust(300)

    def w_typ(self, placeholder, tekst):
        veld = self.pg.locator(f'.g-in[placeholder^="{placeholder}"]').first
        veld.click(); veld.fill(""); veld.type(tekst, delay=5); self.rust(60)

    def w_tijden(self):
        return self.pg.evaluate("[...document.querySelectorAll('.g-opts .g-opt')].map(e=>e.textContent.trim()).filter(x=>/^\\d\\d:\\d\\d$/.test(x))")

    def w_tot_tijd(self, pax, datum, tijd=None):
        """pax en datum kiezen, doorklikken, tijd kiezen; geeft de gekozen tijd terug"""
        self.widget_open()
        self.w_klik(str(pax)); self.w_klik(datum); self.w_cta()
        tijden = self.w_tijden()
        if not tijden: return None
        keuze = tijd if tijd in tijden else (None if tijd else tijden[0])
        if not keuze: return None
        self.w_klik(keuze); return keuze

    def w_gegevens(self, naam="Gast Test", mail="gast@test.nl", tel="0612345678"):
        self.w_cta()
        self.w_typ("Naam", naam); self.w_typ("E-mailadres", mail)
        if self.pg.locator('.g-in[placeholder^="Mobiel"]').count(): self.w_typ("Mobiel", tel)

    def w_fout(self):
        el = self.pg.locator(".g-err,.g-fout,[role=alert]")
        return self.pg.evaluate("(document.querySelector('.g-err,.g-fout,.g-card [role=alert]')||{}).textContent||''")

    def open_blok(self, rid):
        """een reservering openen door op haar blok in de tijdmatrix te klikken"""
        self.naar("Reserveringen")
        datum = self.lees(f"S.res.find(r=>r.id==='{rid}').date")
        if datum != self.lees("dateFor()"):
            self.pg.locator(".datepick input[type=date]").first.fill(datum); self.rust(300)
        if self.lees("S.resView") != "matrix":
            self.pg.locator('button[onclick*="resView=\'matrix\'"]').first.click(); self.rust(250)
        zone = self.lees(f"resZoneId(S.res.find(r=>r.id==='{rid}'))")
        naam = self.lees(f"(zoneById('{zone}')||{{}}).name")
        if naam and not self.pg.locator(f'.mx-blk[data-res="{rid}"]').count():
            self.pg.locator("button", has_text=naam).first.click(); self.rust(250)
        blok = self.pg.locator(f'.mx-blk[data-res="{rid}"]').first
        blok.scroll_into_view_if_needed(); self.rust(150); blok.click(); self.rust(400)

    def meer_actie(self, tekst):
        self.pg.get_by_role("button", name="Meer acties").first.click(); self.rust(200)
        self.pg.locator("#opMenu button", has_text=tekst).first.click(); self.rust(300)

    def sluit_paneel(self):
        """Escape tot er geen laag meer open is (menu, override, editor)"""
        for _ in range(4):
            if not self.lees("LAGEN.length"): break
            self.pg.keyboard.press("Escape"); self.rust(250)

    def aantal_res(self): return self.lees("S.res.length")
    def laatste(self): return self.lees("JSON.parse(JSON.stringify(S.res[S.res.length-1]))")

    def geen_fouten(self):
        rej = self.pg.evaluate("window.__rej||[]")
        return (not self.fouten and not rej), (self.fouten + rej)

def balie_zonder_tafel(s, naam, pax, tijd, zonenaam, datum, met_tafel=None):
    """reservering aan de balie; zonder tafel in een gekozen zone, of op een tafel (met_tafel = seat-id)"""
    s.naar("Reserveringen"); n0 = s.aantal_res()
    s.pg.locator(".calbar button, .planhead button", has_text=re.compile(r"^\s*Reservering")).first.click(); s.rust(350)
    s.pg.locator("#draftName").type(naam, delay=5)
    s.pg.locator(".slideover input[type=date]").first.fill(datum); s.rust(250)
    s.pg.locator(".slideover select").first.select_option(tijd); s.rust(250)
    stap = pax - s.lees("S.draft.pax")
    for _ in range(abs(stap)):
        s.pg.locator(".slideover .field", has_text="Personen").locator("button", has_text="+" if stap > 0 else "−").click(); s.rust(50)
    if met_tafel:
        chip = s.pg.locator(f'.slideover [data-actie="seatKies"][data-seat-id="{met_tafel}"]')
        if not chip.count(): s.sluit_paneel(); return None
        chip.click(); s.rust(200)
    else:
        s.pg.locator('.slideover [data-actie="seatKies"]', has_text="Nog niet toewijzen").click(); s.rust(200)
        zid = s.lees(f"S.zones.find(z=>z.name==='{zonenaam}').id")
        s.pg.locator(".slideover").get_by_label("Zone zonder tafel").select_option(zid); s.rust(250)
    s.pg.get_by_role("button", name="Opslaan als reservering").click(); s.rust(400)
    if s.pg.locator(".ovbox .btn-primary", has_text="Toch plaatsen").count():
        s.pg.locator(".ovbox .btn-primary", has_text="Toch plaatsen").click(); s.rust(400)
    rid = s.lees("S.res[S.res.length-1].id") if s.aantal_res() == n0 + 1 else None
    s.sluit_paneel(); return rid


def na_flow(s, U, wat):
    """Na iedere browserflow: geen JS-fouten of unhandled rejections, geen dubbele
    tafelbezetting, elke levende reservering met geldig seatId óf geldige zone,
    en geen legacyvelden in de runtime."""
    ok, fouten = s.geen_fouten()
    U.t(f"{wat}: geen JavaScript-fouten of unhandled rejections", ok, fouten[:2] if fouten else "")
    dubbel = s.lees("""(()=>{const L=S.res.filter(isLive).filter(r=>r.seatId); const per=new Map();
      L.forEach(r=>per.set(r.date,(per.get(r.date)||[]).concat([r])));
      const d=L.find(a=>[isoAdd(a.date,-1),a.date,isoAdd(a.date,1)].some(k=>(per.get(k)||[]).some(b=>b.id!==a.id
        && seatTafelIds(b).some(x=>seatTafelIds(a).includes(x)) && overlaps(a,b))));
      return d?d.id:null;})()""")
    U.t(f"{wat}: geen dubbele tafelbezetting", not dubbel, dubbel or "")
    ongeldig = s.lees("S.res.filter(isLive).filter(r=>!(r.seatId ? seatInfo(r.seatId) : zoneById(r.zoneId))).map(r=>r.id)")
    U.t(f"{wat}: elke levende reservering heeft een geldig seatId of een geldige zone", not ongeldig, ongeldig[:3])
    legacy = s.lees("""[...S.res.filter(r=>'tbl' in r).map(r=>'res '+r.id), ...S.combos.filter(c=>'zone' in c||'tables' in c).map(c=>'combo '+c.id),
      ...S.zones.filter(z=>'overbook' in z).map(z=>'zone '+z.id), ...['enquiries','offersRequired','commBox'].filter(k=>k in S.gen),
      ...('askMarketing' in S.widget ? ['askMarketing'] : [])]""")
    U.t(f"{wat}: geen legacyvelden in de runtime", not legacy, legacy[:3])
