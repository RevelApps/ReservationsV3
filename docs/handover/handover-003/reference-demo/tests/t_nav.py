"""Guestit Book — navigatietest (gedeelde Guestit-navigatie).
Controleert: de rail bevat precies de wissellinks Control en Teams met de juiste
adressen en geen link naar Book zelf; het woordmerk; de tabvolgorde; de tabbalk op
telefoonbreedte. De toegangspoort wordt in de test overgeslagen (alleen in het geheugen).
Gebruik: python3 tests/t_nav.py   (vanuit de publicatiemap)
"""
import pathlib, sys
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = (ROOT / 'reserveringen.html').read_text(encoding='utf-8')
GATE = "(function () {\n  var DEUR = 'index.html';"
assert GATE in SRC, 'toegangspoort niet gevonden'
HTML = SRC.replace(GATE, "(function () { document.body.classList.add('gr-toegang'); render(); return;\n  var DEUR = 'index.html';", 1)
EXPECT = [('Naar Guestit Control', 'https://guestitcms.netlify.app/'),
          ('Naar Guestit Teams', 'https://guestit-teams.netlify.app/')]
fails = []
def check(ok, msg):
    print(('PASS ' if ok else 'FAIL ') + msg)
    if not ok: fails.append(msg)

with sync_playwright() as p:
    b = p.chromium.launch()
    for w, h in [(1440, 900), (820, 1180), (390, 844)]:
        pg = b.new_page(viewport={'width': w, 'height': h})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.route('**/book-test.html', lambda r: r.fulfill(body=HTML, content_type='text/html'))
        pg.goto('http://localhost/book-test.html'.replace('localhost', 'book.test'))
        pg.wait_for_timeout(500)
        pg.evaluate("go('dash')")
        links = pg.eval_on_selector_all('.rail-switch a', 'as => as.map(a => [a.getAttribute("aria-label"), a.href, a.title])')
        check([(l[0], l[1]) for l in links] == EXPECT, f'{w}px: rail-wissel = Control, Teams met de juiste adressen')
        check(all(l[0] == l[2] for l in links), f'{w}px: title gelijk aan aria-label')
        allhrefs = pg.eval_on_selector_all('#app a[href]', 'as => as.map(a => a.href)')
        check(not any('guestit-reservations.netlify.app' in x for x in allhrefs), f'{w}px: geen link naar Book zelf')
        check(not any('?' in x for x, _ in [(l[1], 0) for l in links]), f'{w}px: niets meegegeven in de URL')
        grp = pg.eval_on_selector('.rail-switch', 'e => [e.getAttribute("role"), e.getAttribute("aria-label")]')
        check(grp == ['group', 'Naar een andere Guestit-omgeving'], f'{w}px: wisselgroep heeft role en aria-label')
        wm = pg.eval_on_selector('.tb-brand', 'e => [e.getAttribute("aria-label"), e.textContent.trim()]')
        check(wm == ['Guestit Book, naar Vandaag', 'guestit.book'], f'{w}px: woordmerk "guestit. book" met juist aria-label ({wm})')
        check(pg.title() == 'Guestit Book', f'{w}px: paginatitel Guestit Book')
        on = pg.eval_on_selector_all('[aria-current="page"]', 'es => es.filter(e => e.offsetParent).map(e => e.textContent.trim())')
        check(len(on) == 1, f'{w}px: precies één zichtbaar actief item ({on})')
        if w > 560:
            # tabvolgorde: woordmerk, ..., rail-items, de twee wissellinks
            seq = []
            pg.focus('.tb-brand')
            for _ in range(40):
                seq.append(pg.evaluate("(() => { const a = document.activeElement; return (a.closest('.rail-switch') ? 'switch:' : a.closest('.rail') ? 'rail:' : a.closest('.topbar') ? 'top:' : 'main:') + (a.getAttribute('aria-label') || a.textContent.trim()).slice(0, 30); })()"))
                pg.keyboard.press('Tab')
            # de eerste ronde: na de rail-items volgen direct Control en Teams (daarna kan de focus opnieuw rondgaan)
            eerste = next(i for i, s in enumerate(seq) if s.startswith('switch:'))
            check(seq[eerste - 1].startswith('rail:') and seq[eerste:eerste + 2] == ['switch:Naar Guestit Control', 'switch:Naar Guestit Teams'], f'{w}px: Tab gaat door de rail en eindigt op Control, Teams')
            ring = pg.evaluate("(() => { document.querySelector('.rail-switch a').focus(); return getComputedStyle(document.activeElement).outlineStyle; })()")
            check(ring != 'none', f'{w}px: zichtbare focus op wissellink')
            rw = pg.eval_on_selector('#app .rail', 'e => e.getBoundingClientRect().width')
            check(rw == (96 if w > 820 else 64), f'{w}px: railbreedte {rw}')
        else:
            tabs = pg.eval_on_selector_all('#app .gb-tabs .rail-btn', 'es => es.map(e => e.textContent.trim())')
            # v37: telefoon heeft vijf schermen, zonder Meer; wisselen naar Control/Teams staat in het gebruikersmenu
            check(len(tabs) == 4 and tabs[1] == 'Boekingen' and tabs[-1] == 'Rapportage' and not any(t in ('Meer', 'Gasten') for t in tabs), f'{w}px: tabbalk met vier schermen ({tabs})')
            pg.evaluate("go('zones')")
            check(pg.evaluate("S.nav") != 'zones', f'{w}px: Beheer is op de telefoon niet bereikbaar')
            pg.click('.topbar .who')
            acc = pg.eval_on_selector_all('#userMenu .menulink', 'as => as.map(a => a.href)')
            check(acc == [u for t, u in EXPECT], f'{w}px: gebruikersmenu heeft de twee wisselknoppen ({acc})')
        small = pg.evaluate("[...document.querySelectorAll('#app .rail-btn,.tb-brand')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 44 || r.height < 44); }).length")
        check(small == 0, f'{w}px: alle navigatiedoelen minstens 44 px')
        check(not errs, f'{w}px: geen scriptfouten {errs}')
        pg.close()
    b.close()
print(f'\n{len(fails)} mislukt' if fails else '\nalles geslaagd')
sys.exit(1 if fails else 0)
