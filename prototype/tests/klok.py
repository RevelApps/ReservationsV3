"""Vaste browserklok voor alle suites.

De demodag wordt opgebouwd rond 'vandaag' en de tests redeneren over
verleden en toekomst binnen die dag. Met de echte systeemklok hangt de
uitkomst dus af van wanneer je test: op maandag is de demozaak gesloten
en om 09:00 ligt de lunch nog in de toekomst.

Deze module zet elke nieuwe pagina op een vaste, open dienst:
zaterdag 19 september 2026, 20:00 lokale tijd. De tijd loopt daarna
gewoon door. Overschrijven kan met GUESTIT_CLOCK (ISO, lokale tijd),
uitschakelen met GUESTIT_CLOCK=systeem.
"""
import os
from playwright.sync_api._generated import Browser, BrowserContext

STANDAARD = "2026-09-19T20:00:00"
KLOK = os.environ.get("GUESTIT_CLOCK", STANDAARD)

if KLOK.lower() != "systeem":
    _b, _c = Browser.new_page, BrowserContext.new_page
    def _zet(pg):
        import klok as _k                  # KLOK is per sessie aan te passen
        pg.clock.install(time=_k.KLOK)
        return pg
    Browser.new_page = lambda self, *a, **k: _zet(_b(self, *a, **k))
    BrowserContext.new_page = lambda self, *a, **k: _zet(_c(self, *a, **k))
