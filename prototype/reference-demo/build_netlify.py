"""Bouwt de Netlify-map: index.html (aanmelden en inloggen) en reserveringen.html (het prototype).

Gebruik: python3 build_netlify.py
Bronnen:  door/            de toegangspagina (shell, css, js) — aangepast voor deze versie
          vendor/guestit-login   de module, ongewijzigd (or the directory in GUESTIT_LOGIN_DIR)
          proto/…html      het prototype met FEAT-003 t/m FEAT-009
          src/poort.js     de toegangspoort voor het prototype
Uitvoer:  site/  — sleep deze map (of de zip ervan) naar app.netlify.com/drop
"""
import os, pathlib, shutil, hashlib

HIER = pathlib.Path(__file__).resolve().parent
# Packaged for the development team: the module's two runtime files are vendored next to
# this script; GUESTIT_LOGIN_DIR points elsewhere if needed. The output is unchanged.
MOD = pathlib.Path(os.environ.get('GUESTIT_LOGIN_DIR') or (HIER / 'vendor' / 'guestit-login'))
DOOR = HIER / 'door'
PROTO = HIER / 'proto' / 'guestit-reservations-round13.html'
OUT = HIER / 'site'
if OUT.exists(): shutil.rmtree(OUT)
OUT.mkdir(parents=True)

def lees(p): return pathlib.Path(p).read_text(encoding='utf-8')
def veilig(js, wat):
    assert '</script' not in js.lower(), 'sluitende script-tag in ' + wat
    return js

mod_css, mod_js = lees(MOD / 'guestit-login.css'), veilig(lees(MOD / 'guestit-login.js'), 'guestit-login.js')

# ---- index.html: de deur ----
shell = lees(DOOR / 'shell.html')
for k, v in {'/*CSS_LOGIN*/': mod_css, '/*CSS_ONB*/': lees(DOOR / 'onboarding.css'),
             '/*JS_LOGIN*/': mod_js, '/*JS_ONB*/': veilig(lees(DOOR / 'onboarding.js'), 'onboarding.js')}.items():
    assert shell.count(k) == 1, k
    shell = shell.replace(k, v)
(OUT / 'index.html').write_text(shell, encoding='utf-8')

# ---- reserveringen.html: het prototype achter de poort ----
app = lees(PROTO)
kop = '<style>\n/* Guestit-login: tokens eerst, zodat de tokens van het prototype daarna gelden */\n' + mod_css + '\n</style>\n' \
      '<style>body:not(.gr-toegang) #app,body:not(.gr-toegang) #toast{visibility:hidden}</style>\n'
assert app.count('<style>') == 1
app = app.replace('<style>', kop + '<style>', 1)
staart = '<script>\n' + mod_js + '\n</script>\n<script>\n' + veilig(lees(HIER / 'src' / 'poort.js'), 'poort.js') + '\n</script>\n</body>'
assert app.count('</body>') == 1
app = app.replace('</body>', staart, 1)
(OUT / 'reserveringen.html').write_text(app, encoding='utf-8')

# ---- Netlify ----
(OUT / 'netlify.toml').write_text('''# Guestit Reserveringen — demo (prototype + aanmelden en inloggen)
# Statische site: geen build-stap; deze map is de publicatiemap.
[build]
  publish = "."

[[headers]]
  for = "/*"
  [headers.values]
    X-Content-Type-Options = "nosniff"
    X-Frame-Options = "SAMEORIGIN"
    Referrer-Policy = "strict-origin-when-cross-origin"
    # demo met gesimuleerde server en mailbox: niet in zoekmachines
    X-Robots-Tag = "noindex, nofollow"

# publieke reserveringspagina per vestiging (FEAT-009): /boek/<slug> toont de widget van die vestiging
[[redirects]]
  from = "/boek/*"
  to = "/reserveringen.html"
  status = 200
''', encoding='utf-8')
(OUT / 'robots.txt').write_text('User-agent: *\nDisallow: /\n', encoding='utf-8')

for f in sorted(OUT.iterdir()):
    print(f'{f.name:22} {f.stat().st_size:>9} bytes  sha256 {hashlib.sha256(f.read_bytes()).hexdigest()[:16]}')
