"""Echte bediening per apparaat: mobiel 390×844 (touch), tablet 1024×768
(touch), desktop 1440×900 en 1920×1080, en toetsenbordbediening met
focusherstel. Tikken met tap(), klikken met de muis, toetsen met keyboard.
"""
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow

U = Uitslag("e2e-apparaten")

def geen_overloop(s):
    return s.pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")

def fouten(s, wat):
    ok, f = s.geen_fouten()
    U.t(f"{wat}: geen JavaScript-fouten of unhandled rejections", ok, f[:3] if f else "")

def kandidaat_met_andere_tafel(s):
    return s.lees("""(()=>{const r=liveOn(S.today).find(r=>r.seatId&&r.visit==='verwacht'&&
        suggestSeats(r.date,mins(r.t),r.dur,r.pax,r.id).some(o=>o.id!==r.seatId)); return r?r.id:null})()""")

with sync_playwright() as p:
    print("— 19. mobiel 390×844, touch —")
    s = Sessie(p, breed=390, hoog=844, touch=True)
    U.t("mobiel: menuknop heet 'Menu openen'", s.pg.get_by_role("button", name="Menu openen").count() == 1)
    s.pg.get_by_role("button", name="Menu openen").tap(); s.rust(350)
    U.t("mobiel: menu schuift in beeld, label wordt 'Menu sluiten'",
        s.pg.get_by_role("button", name="Menu sluiten").count() == 1 and s.pg.evaluate("document.querySelector('.gnav').getBoundingClientRect().left>=0"))
    s.pg.get_by_text("Terug naar reserveringen").first.tap(); s.rust(250)
    if not s.pg.evaluate("document.body.classList.contains('navuit')"):
        s.pg.get_by_role("button", name="Menu openen").tap(); s.rust(300)
    s.pg.locator(".gnav .gnav-item", has_text="Reserveringen").first.tap(); s.rust(400)
    U.t("mobiel: lijstweergave in plaats van de matrix", s.pg.locator(".moblist .mob-res").count() > 0)
    U.t("mobiel: geen horizontale overloop", geen_overloop(s))
    kaart = s.pg.locator(".moblist .mob-res").first
    kaart.tap(); s.rust(400)
    U.t("mobiel: tik opent de reservering", s.pg.locator(".slideover").count() > 0 and bool(s.lees("S.resSel")))
    rid = s.lees("S.resSel"); v0 = s.lees(f"S.res.find(r=>r.id==='{rid}').visit")
    knop = s.pg.locator(".slideover .op-acts button.btn-primary, .slideover .op-acts button.btn-secondary").first
    naam = knop.inner_text().strip(); knop.tap(); s.rust(350)
    U.t(f"mobiel: bezoekstatus via tik ({naam})", s.lees(f"S.res.find(r=>r.id==='{rid}').visit") != v0)
    s.pg.locator('.slideover [aria-label="Sluiten"]').first.tap(); s.rust(350)
    U.t("mobiel: sluitknop sluit de editor", s.pg.locator(".slideover").count() == 0)
    U.t("mobiel: nog steeds geen overloop", geen_overloop(s))
    fouten(s, "mobiel"); na_flow(s, U, "mobiel"); s.sluit()

    print("— 20. tablet 1024×768, touch —")
    s = Sessie(p, breed=1024, hoog=768, touch=True)
    U.t("tablet: navigatie start ingeklapt", s.lees("S.navOpen") is False)
    s.pg.locator(".hamb").tap(); s.rust(300)
    U.t("tablet: tik klapt de navigatie uit", s.lees("S.navOpen") is True)
    rid = kandidaat_met_andere_tafel(s)
    U.t("tablet: scenario met een vrije andere tafel", bool(rid))
    s.naar("Reserveringen")
    blok = s.pg.locator(f'.mx-blk[data-res="{rid}"]').first
    blok.scroll_into_view_if_needed(); s.rust(150); blok.tap(); s.rust(450)
    U.t("tablet: tik op een blok opent de reservering", s.lees("S.resSel") == rid)
    oud = s.lees(f"S.res.find(r=>r.id==='{rid}').seatId")
    chip = s.pg.locator(f'.slideover [data-actie="seatKies"][data-seat-id]:not([data-seat-id=""]):not([data-seat-id="{oud}"])').first
    nieuw = chip.get_attribute("data-seat-id"); chip.tap(); s.rust(350)
    U.t("tablet: tafel wisselen met een tik", s.lees(f"S.res.find(r=>r.id==='{rid}').seatId") == nieuw)
    U.t("tablet: geen horizontale overloop", geen_overloop(s))
    fouten(s, "tablet"); na_flow(s, U, "tablet"); s.sluit()

    print("— 21. desktop 1440×900 en 1920×1080 —")
    for b, h in ((1440, 900), (1920, 1080)):
        s = Sessie(p, breed=b, hoog=h)
        rid = s.lees("""(()=>{const r=liveOn(S.today).find(r=>r.seatId&&r.visit==='verwacht'&&
          validateReservation(Object.assign({},r,{pax:r.pax+1,dur:stayFor(r.pax+1,r.date,mins(r.t))}),{ignoreId:r.id,skip:['arrival-cap','service-cap']}).ok);
          return r?r.id:null})()""")
        s.open_blok(rid)
        pax0 = s.lees(f"S.res.find(r=>r.id==='{rid}').pax"); log0 = s.lees(f"S.res.find(r=>r.id==='{rid}').log.length")
        s.pg.locator(".slideover .field", has_text="Personen").locator("button", has_text="+").click(); s.rust(350)
        r = s.lees(f"JSON.parse(JSON.stringify(S.res.find(r=>r.id==='{rid}')))")
        U.t(f"{b}: personen +1 via de stepper", r["pax"] == pax0 + 1)
        U.t(f"{b}: duur volgt het nieuwe aantal", r["dur"] == s.lees(f"stayFor({r['pax']},'{r['date']}',mins('{r['t']}'))"))
        U.t(f"{b}: één auditregel voor één klik", len(r["log"]) == log0 + 1, len(r["log"]) - log0)
        s.sluit_paneel()
        s.naar("Reserveringsregels")
        U.t(f"{b}: drie kolommen naast elkaar op instellingen",
            s.pg.evaluate("(()=>{const g=document.querySelector('.modegrid');if(!g)return false;const k=[...g.children].map(c=>c.getBoundingClientRect());return k.length>=2&&k[1].left>=k[0].right-1})()"))
        U.t(f"{b}: geen horizontale overloop", geen_overloop(s))
        fouten(s, str(b)); na_flow(s, U, str(b)); s.sluit()

    print("— 22. toetsenbord en focusherstel —")
    s = Sessie(p)
    s.naar("Reserveringen")
    rid = s.lees("(()=>{const b=[...document.querySelectorAll('.mx-blk[data-res]')].find(b=>b.dataset.res!=='draft'&&b.getBoundingClientRect().width>20);return b?b.dataset.res:null})()")
    blok = s.pg.locator(f'.mx-blk[data-res="{rid}"]').first
    blok.scroll_into_view_if_needed(); blok.focus(); s.rust(100)
    U.t("toetsenbord: blok is focusbaar", s.pg.evaluate("document.activeElement && document.activeElement.dataset.res") == rid)
    s.pg.keyboard.press("Enter"); s.rust(450)
    U.t("toetsenbord: Enter opent de reservering", s.lees("S.resSel") == rid and s.pg.locator(".slideover").count() > 0)
    U.t("toetsenbord: focus staat in de editor", s.pg.evaluate("!!document.querySelector('.slideover').contains(document.activeElement)"))
    binnen = True
    for _ in range(25):
        s.pg.keyboard.press("Tab"); s.rust(20)
        if not s.pg.evaluate("!!document.querySelector('.slideover').contains(document.activeElement)"): binnen = False; break
    U.t("toetsenbord: Tab blijft binnen de open editor", binnen)
    s.pg.keyboard.press("Escape"); s.rust(400)
    U.t("toetsenbord: Escape sluit de editor", s.pg.locator(".slideover").count() == 0)
    U.t("toetsenbord: focus terug op hetzelfde blok", s.pg.evaluate("document.activeElement && document.activeElement.dataset.res") == rid,
        s.pg.evaluate("document.activeElement ? (document.activeElement.dataset.res || document.activeElement.tagName) : null"))
    s.pg.keyboard.press("Enter"); s.rust(450)
    U.t("toetsenbord: opnieuw openen met Enter werkt", s.lees("S.resSel") == rid)
    s.pg.keyboard.press("Escape"); s.rust(300)
    fouten(s, "toetsenbord"); na_flow(s, U, "toetsenbord"); s.sluit()
U.einde()
