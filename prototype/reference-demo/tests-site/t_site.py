"""De Netlify-map als echte website: aanmelden, inloggen, de poort en het prototype erachter.

Draait een lokale statische server op de map site/ (zoals Netlify die serveert) en klikt
alles door: zonder sessie terug naar de deur, inloggen per rol, een nieuw restaurant
aanmelden, sessie bewaard bij herladen, uitloggen. Gebruik: python3 t_site.py
"""
import re, sys, subprocess, time, pathlib, socket
from playwright.sync_api import sync_playwright

HIER = pathlib.Path(__file__).resolve().parent
SITE = HIER.parent / 'site'
POORT = 8765
BASIS = f'http://127.0.0.1:{POORT}/'
ok = fout = 0
def t(naam, c, x=''):
    global ok, fout
    if c: ok += 1; print('OK  ', naam)
    else: fout += 1; print('FOUT', naam, x)

# statische server zoals Netlify, inclusief de herschrijfregel uit netlify.toml (/boek/* -> /reserveringen.html, status 200)
SERVER = '''
import http.server, sys
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, pad):
        if pad.split('?')[0].startswith('/boek/'): pad = '/reserveringen.html'
        return super().translate_path(pad)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), lambda *a, **k: H(*a, directory=sys.argv[2], **k)).serve_forever()
'''
srv = subprocess.Popen([sys.executable, '-c', SERVER, str(POORT), str(SITE)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(50):
    try: socket.create_connection(('127.0.0.1', POORT), timeout=0.2).close(); break
    except OSError: time.sleep(0.1)

def code_uit(pg, sel='[data-testid="au-mail-code"]'):
    # op een smal scherm staat de demo-mailbox ingeklapt, zodat de codevakjes zichtbaar blijven
    if not pg.locator(sel).count():
        knop = pg.locator('[data-act="mail-open"]:visible, [data-ob="mail-open"]:visible')
        if knop.count(): knop.first.click(); pg.wait_for_timeout(300)
    return pg.locator(sel).first.inner_text().replace(' ', '')

def inloggen(pg, mail):
    pg.goto(BASIS); pg.wait_for_timeout(500)
    pg.locator('[data-testid="door-login"]').click(); pg.wait_for_timeout(350)
    pg.fill('#au-email', mail); pg.locator('#au-send').click(); pg.wait_for_timeout(700)
    code = code_uit(pg)
    for i, ch in enumerate(code): pg.fill(f'.au-d[data-i="{i}"]', ch)
    pg.wait_for_url(re.compile(r'reserveringen\.html'), timeout=8000); pg.wait_for_timeout(900)

def in_app(pg):
    return pg.evaluate("document.body.classList.contains('gr-toegang') && getComputedStyle(document.getElementById('app')).visibility==='visible'")

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        for breed, hoog, label in ((1440, 900, 'desktop'), (390, 844, '390 px')):
            ctx = b.new_context(viewport={'width': breed, 'height': hoog})
            pg = ctx.new_page()
            fouten = []
            pg.on('pageerror', lambda e: fouten.append('pageerror: ' + str(e)))
            pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and fouten.append(m.text))
            print(f'--- {label} ---')

            # 1. zonder sessie: de poort stuurt terug naar de deur
            pg.goto(BASIS + 'reserveringen.html'); pg.wait_for_timeout(900)
            t(f'{label}: zonder sessie stuurt het prototype terug naar de deur', pg.url.endswith('/index.html') or pg.url == BASIS, pg.url)
            t(f'{label}: de deur toont aanmelden en inloggen', pg.locator('[data-testid="door-signup"]').is_visible() and pg.locator('[data-testid="door-login"]').is_visible())
            t(f'{label}: de voorbeeldadressen zijn de medewerkers van het prototype', 'marco@tatsu.nl' in pg.locator('#onb').inner_text() and 'ming@tatsu.nl' in pg.locator('#onb').inner_text())

            # 2. inloggen als eigenaar
            inloggen(pg, 'marco@tatsu.nl')
            t(f'{label}: na de code opent het reserveringsprototype', in_app(pg))
            t(f'{label}: je werkt als Marco de Vries, eigenaar', pg.evaluate("S.user.name") == 'Marco de Vries' and pg.evaluate("S.user.role") == 'Eigenaar')
            t(f'{label}: binnenkomst bij Reserveringen', pg.evaluate("S.nav") == 'res')
            t(f'{label}: de vestiging is Tatsu Haarlem 1', pg.evaluate("S.venue.name") == 'Tatsu Haarlem 1')
            t(f'{label}: de klantwensen zijn er (typebalk)', pg.locator('.typebar').count() == 1)
            t(f'{label}: Booking Experiences zijn er voor de eigenaar (FEAT-007)', pg.evaluate("canNav('bx') && S.experiences.some(x=>x.status==='actief')") is True)
            t(f'{label}: in de demozaak is Guestit Kassa gekoppeld (FEAT-008)', pg.evaluate("posAan() && canNav('pos')") is True)
            pg.evaluate("go('pos')"); pg.wait_for_timeout(500)
            t(f'{label}: de kassa opent met Tafels en Reserveringen', pg.locator('.kassa').count() == 1
              and pg.locator('.pos-kop .tab', has_text='Reserveringen').count() == 1, pg.evaluate("S.pos.vorm"))
            pg.evaluate("go('res')"); pg.wait_for_timeout(300)

            # 2b. Google Reservations (FEAT-009): de publieke link werkt zonder inloggen en boekt bij deze werkplek
            t(f'{label}: de demozaak heeft haar eigen reserveringslink', pg.evaluate("S.google.slug") == 'tatsu-haarlem-1'
              and pg.evaluate("gLink(true)") == BASIS + 'boek/tatsu-haarlem-1?ref=google')
            gp = ctx.new_page(); gfout = []
            gp.on('pageerror', lambda e: gfout.append(str(e)))
            gp.goto(BASIS + 'boek/tatsu-haarlem-1?ref=google'); gp.wait_for_timeout(900)
            t(f'{label}: /boek/<slug> opent zonder inlog de widget van dit restaurant, zichtbaar', gp.url.startswith(BASIS + 'boek/')
              and gp.locator('.g-publiek .g-brand', has_text='Tatsu Haarlem 1').is_visible() and gp.locator('.gnav').count() == 0)
            gp.evaluate("""(()=>{ const d = gEersteBoekbaar(isoToday(), 2); S.guest.date = d; S.guest.pax = 2; S.guest.time = gTimes(d, 2).slice(-1)[0].t;
                S.guest.naam = 'Site Google'; S.guest.mail = 'site.google@voorbeeld.nl'; S.guest.tel = '0612340077'; S.guest.step = 2; gBevestig(); })()""")
            gp.wait_for_timeout(1600)
            t(f'{label}: een boeking via de Google-link komt binnen bij de ingelogde werkplek', gp.evaluate("S.guest.done") is True
              and pg.evaluate("(S.res.find(r=>r.name==='Site Google')||{}).src") == 'google', gp.evaluate("S.guest.fout"))
            gp.goto(BASIS + 'boek/bestaat-niet'); gp.wait_for_timeout(700)
            t(f'{label}: een onbekend adres toont geen ander restaurant', 'bestaat niet' in gp.locator('.g-publiek').inner_text())
            t(f'{label}: geen fouten op de reserveringspagina', not gfout, gfout[:2])
            gp.close()

            # 3. herladen: sessie blijft; de deur stuurt door naar binnen
            pg.reload(); pg.wait_for_timeout(1100)
            t(f'{label}: herladen houdt de sessie vast', in_app(pg) and pg.evaluate("S.user.name") == 'Marco de Vries')
            pg.goto(BASIS); pg.wait_for_url(re.compile(r'reserveringen\.html'), timeout=6000); pg.wait_for_timeout(800)
            t(f'{label}: wie ingelogd is en de deur opent, komt meteen binnen', in_app(pg))

            # 4. accountmenu: sessies en uitloggen
            if breed > 820:
                pg.locator('button.who').click(); pg.wait_for_timeout(250)
                t(f'{label}: het gebruikersmenu toont het account', 'marco@tatsu.nl' in pg.locator('#userMenu').inner_text())
                t(f'{label}: met echte login geen \'Werken als\' (wisselen kan alleen door in te loggen)', 'Werken als' not in pg.locator('#userMenu').inner_text())
                pg.locator('#userMenu button', has_text='Actieve sessies').click(); pg.wait_for_timeout(500)
                t(f'{label}: Actieve sessies opent het sessieoverzicht van de module', pg.locator('.gl-overlay.show').count() == 1)
                pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
                if pg.locator('.gl-overlay.show').count():
                    pg.locator('.gl-overlay.show [data-close]').first.click(); pg.wait_for_timeout(300)
                pg.locator('button.who').click(); pg.wait_for_timeout(250)
                pg.locator('#userMenu button', has_text='Uitloggen').click()
            else:
                pg.evaluate("GR_ACCOUNT.uitloggen()")
            pg.wait_for_timeout(1000)
            t(f'{label}: uitloggen brengt je terug naar de deur', not pg.url.endswith('reserveringen.html'), pg.url)
            pg.goto(BASIS + 'reserveringen.html'); pg.wait_for_timeout(900)
            t(f'{label}: na uitloggen is het prototype weer dicht', not pg.url.endswith('reserveringen.html'), pg.url)

            # 5. inloggen als bediening: rechten van het prototype gelden
            inloggen(pg, 'ming@tatsu.nl')
            t(f'{label}: bediening komt binnen als Ming Hua Huang', pg.evaluate("S.user.name") == 'Ming Hua Huang' and pg.evaluate("S.user.role") == 'Bediening')
            t(f'{label}: bediening mag geen instellingen', pg.evaluate("canNav('rtypes')") is False and pg.evaluate("canNav('widget')") is False and pg.evaluate("canNav('bx')") is False)
            t(f'{label}: bediening ziet de kassa wel', pg.evaluate("canNav('pos')") is True)
            rid = pg.evaluate("liveOn(S.today).find(r=>r.seatId).id")
            pg.evaluate(f"openRes('{rid}')"); pg.wait_for_timeout(400)
            t(f'{label}: bediening ziet de reservering maar kan geen bijlage toevoegen', pg.locator('.slideover #edBijlagen').count() == 1 and pg.locator('.slideover label.drop').count() == 0)
            pg.evaluate("GR_ACCOUNT.uitloggen()"); pg.wait_for_timeout(900)

            # 6. een nieuw restaurant aanmelden
            pg.goto(BASIS); pg.wait_for_timeout(500)
            pg.locator('[data-testid="door-signup"]').click(); pg.wait_for_timeout(300)
            pg.fill('#ob-bname', 'Bistro Zuid'); pg.fill('#ob-bcity', 'Utrecht'); pg.locator('#ob-next').click(); pg.wait_for_timeout(300)
            mail = f'lotte.{breed}@bistrozuid.nl'
            pg.fill('#ob-yname', 'Lotte Visser'); pg.fill('#ob-ymail', mail); pg.locator('#ob-next').click(); pg.wait_for_timeout(500)
            code = code_uit(pg, '[data-testid="ob-mail-code"]')
            for i, ch in enumerate(code): pg.fill(f'#ob-otp .au-d[data-i="{i}"]', ch)
            pg.wait_for_timeout(600)
            pg.locator('#ob-next').click(); pg.wait_for_timeout(400)
            t(f'{label}: de aanmelding eindigt met een samenvatting', pg.locator('#ob-open').is_visible())
            pg.locator('#ob-open').click()
            pg.wait_for_url(re.compile(r'reserveringen\.html'), timeout=8000); pg.wait_for_timeout(1000)
            t(f'{label}: het nieuwe restaurant opent het prototype', in_app(pg))
            t(f'{label}: de vestiging heet Bistro Zuid', pg.evaluate("S.venue.name") == 'Bistro Zuid')
            t(f'{label}: Lotte Visser is eigenaar', pg.evaluate("S.user.name") == 'Lotte Visser' and pg.evaluate("S.user.role") == 'Eigenaar')
            t(f'{label}: een nieuw restaurant begint bij Aan de slag', pg.evaluate("S.nav") == 'setup')
            t(f'{label}: een nieuw restaurant begint zelfstandig, zonder kassa', pg.evaluate("!posAan() && !canNav('pos')") is True)
            slug = pg.evaluate("S.google.slug")
            t(f'{label}: een nieuw restaurant krijgt meteen een eigen, unieke reserveringslink', slug.startswith('bistro-zuid') and slug != 'tatsu-haarlem-1', slug)
            gp = ctx.new_page(); gp.goto(BASIS + 'boek/' + slug + '?ref=google'); gp.wait_for_timeout(900)
            t(f'{label}: die link toont Bistro Zuid, niet de demozaak', gp.locator('.g-publiek .g-brand', has_text='Bistro Zuid').is_visible())
            gp.close()
            if breed > 820:
                t(f'{label}: de kopbalk toont de proefperiode', 'Proefperiode' in pg.locator('.topbar').inner_text())
            pg.evaluate("GR_ACCOUNT.uitloggen()"); pg.wait_for_timeout(800)

            t(f'{label}: geen JavaScript-fouten', not fouten, fouten[:3])
            ctx.close()
        b.close()
finally:
    srv.terminate()
print(f'\nsite: {ok}/{ok + fout}')
sys.exit(1 if fout else 0)
