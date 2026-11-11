"""Echte browserflows voor de overboekmarge per zone (fase 5).

Hoofdschakelaar en percentage per zone via Restaurantgegevens → Vloer.
0%, 15%, 30%, ongeldige invoer, hoofdschakelaar uit, exacte grens en één
gast erboven, en een fysieke tafel die nooit dubbel geboekt wordt.
"""
from e2e_lib import Sessie, Uitslag, sync_playwright, na_flow, balie_zonder_tafel

U = Uitslag("e2e-overboeken")
DAG = "2026-09-22"

def vloer(s):
    s.naar("Restaurantgegevens"); s.rij("Vloer & tijdmatrix")

def zet_pct(s, zonenaam, waarde):
    veld = s.pg.get_by_label(f"Overboekmarge voor {zonenaam} in procenten", exact=True)
    veld.click(); veld.fill(""); veld.type(str(waarde), delay=20); veld.press("Tab"); s.rust(250)

with sync_playwright() as p:
    s = Sessie(p)
    zid = "z3"; zn = s.lees(f"zoneById('{zid}').name"); stoelen = s.lees(f"zoneStoelen(zoneById('{zid}'))")
    vloer(s)
    U.t("hoofdschakelaar aan", s.schakel("Overboeken toestaan", True))
    for pct in (0, 15, 30):
        zet_pct(s, zn, pct)
        U.t(f"{pct}%: opgeslagen in zone.overbookPct", s.lees(f"zoneById('{zid}').overbookPct") == pct)
        U.t(f"{pct}%: capaciteit {stoelen} + floor({stoelen}×{pct}%)", s.lees(f"zoneCapaciteit('{zid}')") == stoelen + (stoelen * pct) // 100)
        U.t(f"{pct}%: de interface toont dezelfde capaciteit", f"zonder tafel tot {stoelen + (stoelen*pct)//100} gasten"
            in s.pg.locator(".linkrow", has_text=zn).first.inner_text())
    for fout in ("31", "-1", "7.5", "abc", ""):
        zet_pct(s, zn, fout)
        U.t(f"ongeldige invoer '{fout}' geweigerd, waarde blijft 30", s.lees(f"zoneById('{zid}').overbookPct") == 30)
    U.t("samenvatting leest hetzelfde veld", f"{zn} 30%" in s.pg.locator(".tbl tbody tr", has_text="Vloer").inner_text())
    s.schakel("Overboeken toestaan", False)
    U.t("hoofdschakelaar uit: geen extra capaciteit, percentage blijft bewaard",
        s.lees(f"zoneCapaciteit('{zid}')") == stoelen and s.lees(f"zoneById('{zid}').overbookPct") == 30)
    s.schakel("Overboeken toestaan", True)

    print("— exacte grens en één gast erboven (30%) —")
    grens = stoelen + (stoelen * 30) // 100
    ids, rest = [], grens
    for pax in (4, 4, grens - 8):
        ids.append(balie_zonder_tafel(s, f"Grens {pax}", pax, "20:00", zn, DAG))
    U.t(f"tot precies {grens} gasten geboekt zonder tafel", all(ids) and s.lees(f"zoneBelasting('{DAG}',mins('20:00'),'{zid}',null,105)") == grens)
    U.t("één gast erboven geweigerd", balie_zonder_tafel(s, "Eén te veel", 1, "20:00", zn, DAG) is None)
    vloer(s); zet_pct(s, zn, 15)
    U.t("marge verlagen onder de huidige belasting weigert geen bestaande boekingen", all(s.lees(f"S.res.find(r=>r.id==='{i}').st") == "bev" for i in ids))
    U.t("maar nieuwe boekingen boven de nieuwe grens wel", balie_zonder_tafel(s, "Nog één", 1, "20:00", zn, DAG) is None)

    print("— fysieke tafel blijft hard —")
    vloer(s); zet_pct(s, "Restaurant", 30)
    tafel = s.lees("S.zones.find(z=>z.id==='z2').tables.find(t=>t.s>=2&&seatFree('"+DAG+"',mins('21:00'),120,t.id,null)).id")
    eerste = balie_zonder_tafel(s, "Op tafel", 2, "21:00", "Restaurant", DAG, met_tafel=tafel)
    U.t("tafel geboekt aan de balie", bool(eerste))
    tweede = balie_zonder_tafel(s, "Zelfde tafel", 2, "21:00", "Restaurant", DAG, met_tafel=tafel)
    U.t("zelfde tafel op hetzelfde moment niet aangeboden, ook met 30% overboeken", tweede is None)
    na_flow(s, U, "overboeken")
    s.sluit()
U.einde()
