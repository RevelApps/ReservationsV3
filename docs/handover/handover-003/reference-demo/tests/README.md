# Tests

Needs Node.js with Playwright (`npm i playwright && npx playwright install chromium`) and,
for the navigation test, Python Playwright. All checks run in headless Chromium at CSS
viewport sizes — not on real devices.

```bash
python3 tests/maak_testversie.py          # builds tests/test.html and tests/test_en.html (app without the sign-in gate)
node tests/audit.js                       # every screen × 25 device contexts, Dutch (takes several minutes)
node tests/audit.js tests/test_en.html    # the same in English (also test_de.html, test_fr.html)
node tests/audit.js tests/test.html iPad  # only contexts whose name contains "iPad"
python3 tests/t_nav.py                    # navigation test; must end with "alles geslaagd"
node tests/i18n-crawl.js tests/test.html out.json   # collects all visible texts (GBL=en for English)
```

`audit.js` reports per context: script errors, horizontal page scroll (`hscroll`), unreachable
content (`onbereikbaar`), content outside the screen (`buitenBeeld`), wide tables (`tabel`),
clipped button labels (`afgeknipt`) and, on touch contexts, targets under 44 px (`klein`).
The last run on v43 is in `RESULTS.md`.
