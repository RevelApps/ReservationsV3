"""Eén plek die bepaalt welk HTML-bestand de tests openen.

Volgorde: eerste commandline-argument dat op .html eindigt, dan de
omgevingsvariabele GUESTIT_HTML, dan guestit-reservations-round13.html in
de map boven tests/. Geen vaste paden.
"""
import os, sys
NAAM = "guestit-reservations-round13.html"
def vind():
    kand = [a for a in sys.argv[1:] if a.endswith(".html")]
    kand += [os.environ.get("GUESTIT_HTML"),
             os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", NAAM)]
    for k in kand:
        if k and os.path.exists(k):
            return os.path.abspath(k)
    sys.exit(f"{NAAM} niet gevonden. Geef het pad mee als argument of zet GUESTIT_HTML.")
PAD = vind()
HTML = "file://" + PAD
