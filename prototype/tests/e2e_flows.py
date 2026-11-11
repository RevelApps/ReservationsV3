"""Echte browserflows voor de balie en de gast.

No-showtarief, automatisch uitchecken op iedere termijn, tafel wijzigen,
hernoemen met lastige tekens, zonecapaciteit tot de grens (met en zonder
overboeken), annuleren, dubbelklik en aanbetaling. Alles via klikken,
typen en toetsen; lees() controleert alleen de uitkomst.
"""
import re
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow

U = Uitslag("e2e-flows")
TOEKOMST = "2026-10-06"          # lege dinsdag voor de capaciteitsproef

def invariant(s, wat):
    """geen reservering zonder geldige zitplaats of zone, geen dubbele tafel"""
    geldig = s.lees("S.res.filter(isLive).every(r=>r.seatId ? !!seatInfo(r.seatId) : !!zoneById(r.zoneId))")
    dubbel = s.lees("""(()=>{const L=S.res.filter(isLive).filter(r=>r.seatId);
      const x=L.find((a,i)=>L.slice(i+1).some(b=>Math.abs(dayDiff(a.date,b.date))<=1 &&
        seatTafelIds(b).some(t=>seatTafelIds(a).includes(t)) && overlaps(a,b)));
      return x?x.id:null;})()""")
    U.t(f"invariant na {wat}: seatId/zoneId geldig, geen dubbele tafel", geldig and not dubbel, dubbel or "")

def nieuwe_balie(s, naam, datum=None, pax=2, zonder_tafel=False, tafel_index=0):
    """een reservering via 'Reservering' aan de balie; geeft het nieuwe id of None"""
    s.naar("Reserveringen"); n0 = s.aantal_res()
    s.pg.locator(".calbar button, .planhead button", has_text=re.compile(r"^\s*Reservering")).first.click(); s.rust(350)
    veld = s.pg.locator("#draftName"); veld.click(); veld.type(naam, delay=5)
    if datum:
        s.pg.locator(".slideover input[type=date]").first.fill(datum); s.rust(250)
    stap = pax - s.lees("S.draft.pax")
    knop = "+" if stap > 0 else "−"
    for _ in range(abs(stap)):
        s.pg.locator(".slideover .field", has_text="Personen").locator("button", has_text=knop).click(); s.rust(60)
    if zonder_tafel:
        s.pg.locator('.slideover [data-actie="seatKies"]', has_text="Nog niet toewijzen").click(); s.rust(200)
    else:
        chips = s.pg.locator('.slideover [data-actie="seatKies"][data-seat-id]:not([data-seat-id=""])')
        if chips.count(): chips.nth(min(tafel_index, chips.count()-1)).click(); s.rust(200)
    s.pg.get_by_role("button", name="Opslaan als reservering").click(); s.rust(400)
    if s.pg.locator(".ovbox .btn-primary", has_text="Toch plaatsen").count():
        s.pg.locator(".ovbox .btn-primary", has_text="Toch plaatsen").click(); s.rust(400)
    if s.aantal_res() == n0 + 1:
        rid = s.lees("S.res[S.res.length-1].id"); s.sluit_paneel(); return rid
    s.sluit_paneel(); return None

with sync_playwright() as p:
    s = Sessie(p)

    print("— 9. no-showtarief, exact —")
    for plus, verwacht in ((0, 80), (1, 100)):
        s.laad(); s.naar("Reserveringsregels"); s.rij("No-shows en annuleren")
        s.stepper("No-showtarief per gast", "+", plus)
        tarief, aanbet = s.lees("S.rules.noShowFee"), s.lees("S.rules.depositPer")
        rid = s.lees("(()=>{const r=liveOn(S.today).find(r=>r.pax===4&&r.st==='bev'&&r.visit==='verwacht');return r?r.id:null})()")
        s.open_blok(rid); s.meer_actie("No-show")
        r = s.lees(f"JSON.parse(JSON.stringify(S.res.find(r=>r.id==='{rid}')))")
        regel = [l for l in r["log"] if l["actie"] == "No-showtarief vastgelegd"]
        U.t(f"€{tarief} per gast × 4 = €{verwacht} (aanbetaling €{aanbet} speelt geen rol)", r["noShowFee"] == verwacht, r["noShowFee"])
        U.t("audit: bedrag, grondslag en aantal gasten", len(regel) == 1 and f"€{verwacht} (€{tarief} per gast × 4 gasten)" in regel[0]["nieuw"],
            regel[0]["nieuw"] if regel else "geen regel")
        s.sluit_paneel()

    print("— 10. automatisch uitchecken —")
    for termijn in (15, 30, 60, 0):
        s.laad(); s.naar("Restaurantgegevens"); s.rij("Vloer & tijdmatrix")
        s.kies("Automatisch uitchecken", termijn)
        U.t(f"keuze {termijn} opgeslagen", s.lees("S.gen.autoCheckout") == termijn)
        nu = s.lees("nowMin()")
        rid = s.lees(f"""(()=>{{const L=liveOn(S.today).filter(r=>r.visit==='gezeten'&&mins(r.t)+r.dur+{termijn}>{nu}+2)
            .sort((a,b)=>(mins(a.t)+a.dur)-(mins(b.t)+b.dur)); return L.length?L[0].id:null}})()""")
        eind = s.lees(f"(()=>{{const r=S.res.find(r=>r.id==='{rid}');return mins(r.t)+r.dur}})()")
        grens = eind + (termijn if termijn else 30)
        s.pg.clock.run_for((grens - 1 - nu) * 60000); s.rust(100)
        voor = s.lees(f"S.res.find(r=>r.id==='{rid}').visit")
        s.pg.clock.run_for(60000); s.rust(100)
        op = s.lees(f"S.res.find(r=>r.id==='{rid}').visit")
        if termijn:
            U.t(f"{termijn} min: een minuut vóór de grens nog aan tafel", voor == "gezeten", voor)
            U.t(f"{termijn} min: op de grens uitgecheckt", op == "klaar", op)
            s.pg.clock.run_for(3 * 60000); s.rust(100)
            n = s.lees(f"S.res.find(r=>r.id==='{rid}').log.filter(l=>l.actie==='Automatisch uitgecheckt').length")
            U.t(f"{termijn} min: precies één auditregel na meerdere timerrondes", n == 1, n)
        else:
            U.t("uit: ook ruim na de eindtijd niet uitgecheckt", voor == "gezeten" and op == "gezeten", op)

    print("— 12. nieuwe reservering, daarna tafel wijzigen —")
    s.laad()
    rid = nieuwe_balie(s, "Tafelwissel", datum="2026-09-22")
    U.t("reservering aan de balie gemaakt", bool(rid))
    r = s.lees(f"JSON.parse(JSON.stringify(S.res.find(r=>r.id==='{rid}')))")
    U.t("nieuwe reservering heeft direct een geldig seatId", bool(r["seatId"]) and s.lees(f"!!seatInfo('{r['seatId']}')"), r.get("seatId"))
    oud = r["seatId"]
    s.open_blok(rid)
    chips = s.pg.locator(f'.slideover [data-actie="seatKies"][data-seat-id]:not([data-seat-id=""]):not([data-seat-id="{oud}"])')
    nieuw = chips.first.get_attribute("data-seat-id") if chips.count() else None
    if nieuw: chips.first.click(); s.rust(350)
    r2 = s.lees(f"JSON.parse(JSON.stringify(S.res.find(r=>r.id==='{rid}')))")
    U.t("seatId atomair gewijzigd, geen losse zone", r2["seatId"] == nieuw and r2["zoneId"] is None, r2["seatId"])
    U.t("oude tafel komt vrij", s.lees(f"seatFree('{r2['date']}',mins('{r2['t']}'),{r2['dur']},'{oud}',null)"))
    U.t("nieuwe tafel is bezet", not s.lees(f"seatFree('{r2['date']}',mins('{r2['t']}'),{r2['dur']},'{nieuw}',null)"))
    U.t("blok staat in de rij van de nieuwe tafel",
        s.lees(f"!!document.querySelector('.mx-lane[data-seat=\"'+seatTafelIds(S.res.find(r=>r.id==='{rid}'))[0]+'\"] .mx-blk[data-res=\"{rid}\"]')"))
    regels = s.lees(f"S.res.find(r=>r.id==='{rid}').log.filter(l=>l.actie==='Tafel gewijzigd').length")
    U.t("één auditregel voor de tafelwissel", regels == 1, regels)
    s.sluit_paneel()
    invariant(s, "tafelwissel")

    print("— 13. tafel en combinatie hernoemen, lastige tekens —")
    tafelnaam = 'Chef\'s "tafel" <b>é</b> 🍣'
    tid = s.lees("S.zones[0].tables[0].id")
    bestaand = s.lees(f"(()=>{{const r=S.res.find(r=>isLive(r)&&r.seatId==='{tid}');return r?r.id:null}})()")
    s.naar("Tafels & zones"); s.pg.get_by_role("button", name="Tafels", exact=True).click(); s.rust(250)
    s.rij(s.lees("S.zones[0].tables[0].n"))
    v = s.pg.locator(".edwrap").get_by_label("Naam of nummer", exact=True)
    v.click(); v.press("Control+a"); v.type(tafelnaam, delay=15); v.press("Enter"); s.rust(300)
    U.t("tafel hernoemd via typen", s.lees(f"tableById('{tid}').n") == tafelnaam, s.lees(f"tableById('{tid}').n"))
    U.t("bestaande reservering houdt dezelfde tafel", bestaand is not None and s.lees(f"S.res.find(r=>r.id==='{bestaand}').seatId") == tid)
    U.t("label volgt direct", s.lees(f"resTafel(S.res.find(r=>r.id==='{bestaand}'))") == tafelnaam)
    s.naar("Reserveringen")
    kop = s.pg.locator(f'.mx-lane[data-seat="{tid}"]').locator("xpath=..").locator(".mx-tab b")
    U.t("matrix toont de naam als tekst, niet als HTML", kop.count() and kop.first.inner_text() == tafelnaam
        and s.lees("!document.querySelector('.mx-tab b b')"), kop.first.inner_text() if kop.count() else "")
    s.open_blok(bestaand)
    U.t("editor toont de nieuwe naam", tafelnaam in s.pg.locator(".slideover").inner_text())
    s.sluit_paneel()
    nieuw2 = nieuwe_balie(s, "Na hernoemen", datum="2026-09-22")
    U.t("nieuwe reservering na hernoemen heeft een geldig seatId", bool(nieuw2) and s.lees(f"!!seatInfo(S.res.find(r=>r.id==='{nieuw2}').seatId)"))
    cid = s.lees("S.combos[0].id"); combonaam = 'Lange "tafel" & co ✨'
    combores = s.lees(f"(()=>{{const r=S.res.find(r=>isLive(r)&&r.seatId==='{cid}');return r?r.id:null}})()")
    s.naar("Tafels & zones"); s.pg.get_by_role("button", name="Combinaties", exact=True).click(); s.rust(250)
    s.rij(s.lees(f"comboById('{cid}').name"))
    v = s.pg.locator(".edwrap").get_by_label("Naam van de combinatie", exact=True)
    v.click(); v.press("Control+a"); v.type(combonaam, delay=15); v.press("Enter"); s.rust(300)
    U.t("combinatie hernoemd", s.lees(f"comboById('{cid}').name") == combonaam)
    U.t("reservering op de combinatie toont de nieuwe naam", combores is not None and s.lees(f"resTafel(S.res.find(r=>r.id==='{combores}'))") == combonaam)
    U.t("combinatie koppelt alleen via tableIds", s.lees(f"!('tables' in comboById('{cid}')) && comboById('{cid}').tableIds.length>=2"))
    U.t("validatie ziet de combinatie nog", s.lees(f"(()=>{{const r=S.res.find(r=>r.id==='{combores}');return !validateReservation(Object.assign({{}},r,{{id:'x'}}),{{ignoreId:'x'}}).errors.some(e=>e.code==='no-table')}})()"))
    invariant(s, "hernoemen")

    print("— 14/15. zonecapaciteit zonder tafel —")
    s.laad()
    m = s.lees("mins('20:00')")
    # eerst één vaste tafel om 20:00 (ronde 10: daarna vullen de gasten zonder
    # tafel de rest; een tafel boeken in een al volle zone is juist het lek)
    vast = nieuwe_balie(s, "Vaste tafel", datum=TOEKOMST, pax=2)
    vast_sid = s.lees(f"S.res.find(r=>r.id==='{vast}').seatId") if vast else None
    def ruimte(p=1):
        return s.lees(f"kiesZone('{TOEKOMST}',{m},{p},stayFor({p},'{TOEKOMST}',{m}),'offline',null)")
    def beste_pax():
        return s.lees(f"[...Array(16).keys()].map(i=>16-i).find(p=>kiesZone('{TOEKOMST}',{m},p,stayFor(p,'{TOEKOMST}',{m}),'offline',null)) || 0")
    geboekt = []; stappen_ok = True
    for i in range(40):
        pax = beste_pax()
        if not pax: break
        zone = ruimte(pax)
        voor = s.lees(f"zoneBelasting('{TOEKOMST}',{m},'{zone}',null,stayFor({pax},'{TOEKOMST}',{m}))")
        rid = nieuwe_balie(s, f"Zonder tafel {i}", datum=TOEKOMST, pax=pax, zonder_tafel=True)
        if not rid: stappen_ok = False; break
        r = s.lees(f"JSON.parse(JSON.stringify(S.res.find(r=>r.id==='{rid}')))")
        na = s.lees(f"zoneBelasting('{TOEKOMST}',{m},'{r['zoneId']}',null,stayFor({pax},'{TOEKOMST}',{m}))")
        if not (r["seatId"] is None and r["zoneId"] == zone and na == voor + pax): stappen_ok = False
        geboekt.append(rid)
    U.t(f"{len(geboekt)} boekingen zonder tafel, belasting telt na elke boeking correct op", stappen_ok and len(geboekt) >= 3)
    U.t("alle zones exact tot de grens gevuld", beste_pax() == 0)
    weg = nieuwe_balie(s, "Eén te veel", datum=TOEKOMST, pax=1, zonder_tafel=True)
    U.t("eerstvolgende boeking geweigerd", weg is None)
    # overboeken aan voor één zone
    zone0 = s.lees(f"S.res.find(r=>r.id==='{geboekt[0]}').zoneId"); znaam = s.lees(f"zoneById('{zone0}').name")
    s.naar("Restaurantgegevens"); s.rij("Vloer & tijdmatrix")
    s.schakel("Overboeken toestaan", True)
    pct = s.pg.get_by_label(f"Overboekmarge voor {znaam} in procenten", exact=True)
    pct.click(); pct.fill("15"); pct.press("Tab"); s.rust(250)
    marge = s.lees(f"zoneCapaciteit('{zone0}')-(zoneById('{zone0}').tables.filter(t=>!t.gearchiveerd).reduce((a,t)=>a+t.s,0))")
    U.t("overboeken verruimt alleen de zonecapaciteit", marge > 0, marge)
    extra = nieuwe_balie(s, "Overboekt", datum=TOEKOMST, pax=1, zonder_tafel=True)
    U.t("met overboeken past er weer één bij", bool(extra))
    U.t("fysieke tafel blijft hard bezet, ook met overboeken", bool(vast_sid) and
        s.lees(f"validateReservation({{date:'{TOEKOMST}',t:'20:00',dur:90,pax:1,seatId:'{vast_sid}'}},{{skip:['arrival-cap','service-cap']}}).errors.some(e=>e.code==='overlap')"))
    # annuleren geeft ruimte terug
    s.naar("Restaurantgegevens"); s.rij("Vloer & tijdmatrix"); s.schakel("Overboeken toestaan", False)
    U.t("overboeken weer uit: vol", nieuwe_balie(s, "Weer vol", datum=TOEKOMST, pax=1, zonder_tafel=True) is None)
    s.naar("Reserveringen"); s.pg.locator(".datepick input[type=date]").first.fill(TOEKOMST); s.rust(300)
    s.pg.locator("button.pill.cau", has_text="zonder tafel").first.click(); s.rust(300)
    s.pg.locator(".tbl tbody tr", has_text="Zonder tafel 0").first.click(); s.rust(350)
    s.meer_actie("Annuleren"); s.sluit_paneel()
    U.t("geannuleerd via het menu", s.lees(f"S.res.find(r=>r.id==='{geboekt[0]}').st") == "gean")
    U.t("capaciteit komt terug na annuleren", bool(nieuwe_balie(s, "Na annuleren", datum=TOEKOMST, pax=1, zonder_tafel=True)))
    invariant(s, "capaciteitsproef")

    print("— 16–18. widget: dubbelklik en aanbetaling —")
    s.laad(); n0 = s.aantal_res()
    s.w_tot_tijd(2, "di 22 sep"); s.w_gegevens("Dubbel Klik", "dubbel@test.nl")
    s.pg.locator(".g-cta").dblclick(); s.rust(600)
    U.t("dubbelklik op bevestigen: precies één reservering", s.aantal_res() == n0 + 1, s.aantal_res() - n0)
    s.laad(); n0 = s.aantal_res()
    s.w_tot_tijd(8, "di 22 sep"); s.w_gegevens("Groep Acht", "acht@test.nl")
    s.w_klik("Betaling mislukt"); s.w_cta(); s.rust(400)
    U.t("mislukte aanbetaling: geen reservering", s.aantal_res() == n0)
    U.t("mislukte aanbetaling: duidelijke melding", "niet gelukt" in s.w_fout(), s.w_fout())
    s.w_klik("Betaling lukt"); s.w_cta(); s.rust(500)
    r = s.laatste()
    U.t("geslaagde aanbetaling: precies één reservering", s.aantal_res() == n0 + 1)
    U.t("aanbetaling vastgelegd als simulatie", "Aanbetaald" in r["tags"] and any(l["actie"] == "Aanbetaling" and "gesimuleerd" in l["nieuw"] for l in r["log"]))

    invariant(s, "alle flows")
    ok, fouten = s.geen_fouten()
    U.t("geen JavaScript-fouten of unhandled rejections", ok, fouten[:3] if fouten else "")
    na_flow(s, U, "flows")
    s.sluit()
U.einde()
