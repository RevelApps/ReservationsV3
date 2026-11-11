"""Echte browserflows voor diensten over middernacht (fase 2 en 3).

De vrijdagdienst wordt via Openingstijden op 18:00–01:00 gezet. Daarna in de
widget en aan de balie: vrijdag 23:45, zaterdag 00:30 en 01:00 wel, 01:15
niet; een sluitingsuitzondering voor vrijdag sluit ook de staart na
middernacht. Uitchecken over de daggrens loopt via de echte timer. Vier
vaste klokken: open middag, avonddienst, na middernacht, gesloten dag.
"""
import re
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow

U = Uitslag("e2e-middernacht")

def vrijdag_tot_01(s):
    s.naar("Openingstijden")
    rij = s.pg.locator(".wk span.d", has_text=re.compile(r"^\s*Vrijdag\s*$")).locator("xpath=following-sibling::span[1]")
    rij.locator("button.svc").first.click(); s.rust(250)
    kop = s.pg.locator(".edwrap .edtitle h2").inner_text()
    vanaf = s.pg.locator(".edwrap").get_by_label("Eerste aankomst", exact=True)
    vanaf.click(); vanaf.fill(""); vanaf.type("18:00", delay=15); vanaf.press("Tab"); s.rust(200)
    tot = s.pg.locator(".edwrap").get_by_label("Laatste aankomst", exact=True)
    tot.click(); tot.fill(""); tot.type("01:00", delay=15); tot.press("Tab"); s.rust(250)
    return kop

def tijden(s, dag, pax=2):
    s.widget_open(); s.w_klik(str(pax)); s.w_klik(dag); s.w_cta()
    return s.w_tijden()

with sync_playwright() as p:
    print("— klok 1: avonddienst (za 19 sep 20:00) —")
    s = Sessie(p)
    kop = vrijdag_tot_01(s)
    U.t("de juiste dienst geopend", "Vrijdag" in kop, kop)
    # ronde 12: een weekdienst is {id, naam, f, t} met een stabiele id
    U.t("vrijdag via de editor op 18:00–01:00",
        s.lees("S.week.Vrijdag.svc.map(x=>[x.naam,x.f,x.t])") == [["Diner", "18:00", "01:00"]]
        and bool(s.lees("S.week.Vrijdag.svc[0].id")))
    U.t("editor meldt dat de dienst over middernacht loopt", "over middernacht" in s.pg.locator(".edwrap .edtitle").inner_text())
    U.t("rooster toont (+1)", s.pg.locator(".wk button.svc", has_text="18:00–01:00 (+1)").count() == 1)
    tot = s.pg.locator(".edwrap").get_by_label("Laatste aankomst", exact=True)
    tot.click(); tot.fill(""); tot.type("25:00", delay=15); tot.press("Tab"); s.rust(250)
    U.t("ongeldige tijd geweigerd, niet stil gecorrigeerd", s.lees("S.week.Vrijdag.svc[0].t") == "01:00")

    vr, za = tijden(s, "vr 25 sep"), tijden(s, "za 26 sep")
    U.t("widget vr 25 sep: 23:45 aanbiedbaar", "23:45" in vr, vr[-4:])
    U.t("widget za 26 sep: 00:30 binnen de vrijdagdienst", "00:30" in za, za[:6])
    U.t("widget za 26 sep: 01:00 op de grens", "01:00" in za)
    U.t("widget za 26 sep: 01:15 buiten de dienst", "01:15" not in za)
    U.t("widget za 26 sep: eigen lunch blijft (regressie)", "12:00" in za)

    print("— boeken om 00:30 via de widget —")
    n0 = s.aantal_res()
    s.w_klik("00:30"); s.w_gegevens("Nachtgast", "nacht@test.nl"); s.w_cta(); s.rust(450)
    r = s.laatste()
    U.t("geboekt met de werkelijke kalenderdatum (za) en 00:30", s.aantal_res() == n0 + 1 and r["date"] == "2026-09-26" and r["t"] == "00:30", (r["date"], r["t"]))
    U.t("valt in de vrijdagdienst", s.lees(f"dienstOp('{r['date']}',mins('00:30')).dag") == "2026-09-25")

    print("— overlap 23:30 en 00:30 aan de balie —")
    tafel = r["seatId"]
    s.naar("Reserveringen")
    s.pg.locator(".calbar button, .planhead button", has_text=re.compile(r"^\s*Reservering")).first.click(); s.rust(350)
    s.pg.locator("#draftName").type("Late tafel", delay=5)
    s.pg.locator(".slideover input[type=date]").first.fill("2026-09-25"); s.rust(250)
    opties = s.pg.locator(".slideover select").first.locator("option").all_inner_texts()
    U.t("balie vr: tijdkeuze loopt door tot 23:xx", "23:30" in opties)
    s.pg.locator(".slideover select").first.select_option("23:30"); s.rust(250)
    chip = s.pg.locator(f'.slideover [data-actie="seatKies"][data-seat-id="{tafel}"]')
    U.t("tafel van de 00:30-gast niet aangeboden om 23:30 (overlap over middernacht)", chip.count() == 0)
    U.t("engine bevestigt de overlap", s.lees(f"validateReservation({{date:'2026-09-25',t:'23:30',dur:90,pax:2,seatId:'{tafel}'}},{{skip:['arrival-cap','service-cap']}}).errors.some(e=>e.code==='overlap')"))
    s.sluit_paneel()

    print("— dagweergave zaterdag —")
    s.naar("Reserveringen"); s.pg.locator(".datepick input[type=date]").first.fill("2026-09-26"); s.rust(350)
    band = s.pg.locator(".mx-svc", has_text="18:00–01:00 (+1)")
    U.t("matrix za toont de staart van de vrijdagdienst vanaf 00:00", band.count() == 1)
    U.t("blok van 00:30 staat in de matrix van zaterdag", s.pg.locator(f'.mx-blk[data-res="{r["id"]}"]').count() == 1)

    print("— sluitingsuitzondering voor vrijdag —")
    s.naar("Boekbaarheid")
    s.pg.locator(".screenhead .btn-primary", has_text="Uitzondering").click(); s.rust(300)
    ed = s.pg.locator(".edwrap")
    ed.locator(".field", has_text="Van").locator("input[type=date]").fill("2026-09-25"); s.rust(200)
    ed.locator(".field", has_text="Tot").locator("input[type=date]").fill("2026-09-25"); s.rust(200)
    U.t("uitzondering via de editor: vrijdag online dicht", s.lees("S.avail.exceptions.some(e=>e.kind==='close'&&e.from==='2026-09-25'&&e.online)"))
    za2 = tijden(s, "za 26 sep")
    U.t("widget za: 00:30 weg (staart hoort bij de gesloten vrijdag)", "00:30" not in za2, za2[:4])
    U.t("widget za: eigen lunch 12:00 blijft", "12:00" in za2)
    U.t("widget: vr 25 sep niet meer te kiezen", s.pg.locator(".g-opt", has_text=re.compile(r"^\s*vr 25 sep\s*$")).count() == 0)
    na_flow(s, U, "avonddienst")
    s.sluit()

    print("— klok 2: open middag (za 19 sep 13:00) —")
    s = Sessie(p, tijd="2026-09-19T13:00:00")
    t = tijden(s, "vandaag")
    U.t("middag: lunchtijden na nu + lead, geen tijden in het verleden",
        bool(t) and all(s.lees(f"absMin(S.today,mins('{x}'))") >= s.lees("nuAbs()") + s.lees("S.rules.leadMin") for x in t), t[:3])
    na_flow(s, U, "middag")
    s.sluit()

    print("— klok 3: na middernacht (vr 18 sep 23:20 → za 00:xx) —")
    s = Sessie(p, tijd="2026-09-18T23:20:00")
    vrijdag_tot_01(s)
    s.naar("Restaurantgegevens"); s.rij("Vloer & tijdmatrix"); s.kies("Automatisch uitchecken", 15)
    rid = s.lees("""(()=>{const L=liveOn(S.today).filter(r=>r.visit==='gezeten'&&mins(r.t)+r.dur>1440+5)
        .sort((a,b)=>(mins(a.t)+a.dur)-(mins(b.t)+b.dur)); return L.length?L[0].id:null})()""")
    U.t("scenario: een gast aan tafel die na middernacht vertrekt", bool(rid))
    eind = s.lees(f"(()=>{{const r=S.res.find(r=>r.id==='{rid}');return mins(r.t)+r.dur}})()") if rid else 0
    nu = s.lees("nowMin()")
    s.pg.clock.run_for((eind + 15 - 1 - nu) * 60000); s.rust(150)
    U.t("dagwissel: 'vandaag' is na middernacht zaterdag", s.lees("S.today") == "2026-09-19")
    U.t("dagwissel: het scherm blijft op vrijdag staan", s.lees("dateFor()") == "2026-09-18")
    U.t("één minuut vóór einde + 15: nog aan tafel", rid and s.lees(f"S.res.find(r=>r.id==='{rid}').visit") == "gezeten")
    s.pg.clock.run_for(60000); s.rust(150)
    U.t("op einde + 15 na middernacht uitgecheckt", rid and s.lees(f"S.res.find(r=>r.id==='{rid}').visit") == "klaar")
    s.pg.clock.run_for(3 * 60000); s.rust(100)
    U.t("één auditregel na meerdere timerrondes", rid and s.lees(f"S.res.find(r=>r.id==='{rid}').log.filter(l=>l.actie==='Automatisch uitgecheckt').length") == 1)
    gean = s.lees("S.res.filter(r=>(r.date===isoAdd(S.today,-1)||r.date===S.today)&&(r.st==='gean'||r.st==='no')).every(r=>!r.log.some(l=>l.actie==='Automatisch uitgecheckt'))")
    U.t("geannuleerd en no-show nooit uitgecheckt", gean)
    s.widget_open(); s.w_cta()
    datum, t = s.lees("S.guest.date"), s.w_tijden()
    nu_lead = s.lees("nuAbs()") + s.lees("S.rules.leadMin")
    U.t("na middernacht: widget biedt geen tijden in het verleden", bool(t) and all(s.lees(f"absMin('{datum}',mins('{x}'))") >= nu_lead for x in t), (datum, t[:3]))
    na_flow(s, U, "na middernacht")
    s.sluit()

    print("— klok 4: gesloten dag (ma 21 sep 12:00) —")
    s = Sessie(p, tijd="2026-09-21T12:00:00")
    s.naar("Reserveringen")
    U.t("reserveringen: 'Gesloten' op een gesloten dag", "Gesloten" in s.pg.locator(".col").inner_text())
    s.widget_open()
    U.t("widget: 'vandaag' niet te kiezen op een gesloten dag", s.pg.locator(".g-opt", has_text=re.compile(r"^\s*vandaag\s*$")).count() == 0)
    na_flow(s, U, "gesloten dag")
    s.sluit()
U.einde()
