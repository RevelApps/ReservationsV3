#!/usr/bin/env python3
"""Maakt tests/test.html (Nederlands) en tests/test_en.html, test_de.html, test_fr.html: de app zonder de toegangspoort,
zodat de controles zonder inloggen draaien. Gebruik: python3 tests/maak_testversie.py"""
import pathlib
T = pathlib.Path(__file__).resolve().parent
r = (T.parent / 'reserveringen.html').read_text(encoding='utf-8')
old = "(function () {\n  var DEUR = 'index.html';"
assert r.count(old) == 1, 'toegangspoort niet gevonden'
r = r.replace(old, "(function () {\n  document.body.classList.add('gr-toegang'); render(); return;\n  var DEUR = 'index.html';")
(T / 'test.html').write_text(r, encoding='utf-8')
i = r.index('<head>') + 6
for taal in ('en', 'de', 'fr'):
    (T / ('test_%s.html' % taal)).write_text(r[:i] + "<script>try{localStorage.setItem('gr_lang','%s')}catch(e){}</script>" % taal + r[i:], encoding='utf-8')
print('ok')
