"""Controleert of het prototype binnen het overdrachtspakket compleet is.
De pakketbrede controle staat in ../../controleer_pakket.py."""
import os, sys
HIER = os.path.dirname(os.path.abspath(__file__))
WORTEL = os.path.abspath(os.path.join(HIER, ".."))
VEREIST = ["guestit-reservations-round13.html", "PROTOTYPE-START-HERE.md",
           "docs/FINAL-STATUS.md", "docs/TEST-REPORT.md", "docs/CHANGELOG.md",
           "tests/README.md", "tests/alles.py",
           "../README.md", "../CLAUDE.md", "../CODEX-REVIEW-GUIDE.md",
           "../START-HERE.md", "../FINAL-HANDOVER.md",  # v2.0: replaces FINAL-HANDOVER-REPORT.md (now in archive/v1.0/), DEF-008
           "../docs/product/PRODUCT-DECISIONS.md",
           "../docs/implementation/BUILD-PLAN.md"]
ok = fout = 0
def t(n, c, x=""):
    global ok, fout
    if c: ok += 1
    else: fout += 1
    print(("OK  " if c else "FOUT") + " " + n + ((" " + str(x)) if x else ""))
for p in VEREIST:
    vol = os.path.join(WORTEL, p)
    bestaat = os.path.isfile(vol)
    groot = os.path.getsize(vol) if bestaat else 0
    leesbaar = False
    if bestaat:
        try:
            with open(vol, encoding="utf-8") as f: leesbaar = len(f.read(200).strip()) > 0
        except Exception: leesbaar = False
    t(f"{p}: aanwezig, niet leeg, leesbaar", bestaat and groot > 200 and leesbaar,
      f"{groot} bytes" if bestaat else "ontbreekt")
leeg = [f for d, _, fs in os.walk(WORTEL) for f in [os.path.join(d, x) for x in fs]
        if os.path.getsize(f) == 0]
t("geen lege bestanden in het pakket", not leeg, [os.path.relpath(x, WORTEL) for x in leeg][:5])
sc = [f for f in os.listdir(os.path.join(WORTEL, "docs", "screenshots"))] if os.path.isdir(os.path.join(WORTEL, "docs", "screenshots")) else []
t("screenshots aanwezig", len(sc) >= 3, sc[:6])
print(f"pakket: {ok}/{ok+fout}")
sys.exit(1 if fout else 0)
