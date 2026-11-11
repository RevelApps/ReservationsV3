# Guestit Reserveringen — ronde 13 (finaal prototype)

## Wat dit is

`guestit-reservations-round13.html` is het definitieve zelfstandige
HTML-prototype: één bestand, geen build, geen server. Openen doe je door erop
te dubbelklikken of het naar een browser te slepen.

Ronde 13 voegt geen functionaliteit toe maar **bevriest het functionele
model**: kanaalbeleid structureel op de weekdienst, expliciete
override-semantiek, businessDate en tijdzone, locatiecontext, stabiele
conflictcodes, archiveren in plaats van verwijderen, en contracten voor
concurrency en idempotency. De ongewijzigde ronde-12-HTML staat in
`original/` als referentie.

## Eerst lezen

1. Dit bestand.
2. `docs/FINAL-STATUS.md` — wat is bewezen, wat is alleen contract, wat
   ontbreekt. Lees dit vóór je conclusies trekt.
3. `docs/PRODUCT-DECISIONS.md` — de bevroren functionele regels.
4. `docs/KNOWN-LIMITATIONS.md` — grenzen en niet-geteste onderdelen.

Ga je koppelen aan de bestaande backend, begin dan bij
`docs/MIGRATION-PLAN.md`, met `docs/PRODUCTION-CONTRACT.md`,
`docs/API-CONTRACT.md`, `docs/DOMAIN-MODEL.md` en `docs/TRACEABILITY.md`.

## Tests starten

    pip install playwright
    playwright install chromium
    cd tests
    python3 alles.py

Eén suite: `python3 alles.py --alleen=t_ronde13`. De tests vinden de HTML
zelf; `tests/README.md` beschrijft alle suites. `python3 controleer_pakket.py`
controleert of het opleverpakket compleet en leesbaar is.

## Uitslag

De tabel hieronder wordt door `tests/alles.py` gegenereerd. Hij is niet met de
hand ingevuld.

<!-- TESTUITSLAG:BEGIN -->
Laatste run: 2026-09-23 14:52 · vaste browserklok 2026-09-19T20:00:00
Afhankelijkheden (gemeten): Playwright ok · Chromium 141.0.7390.37 · Node v22.22.2
Niet beschikbaar en dus niet getest: Safari/WebKit, Firefox, fysieke tablets en telefoons.

Eenheid: controles (asserties). Een suite die nul controles uitvoert telt als mislukt.

| Categorie | Geslaagd | Mislukt | Overgeslagen (gemeten) | Suites niet uitgevoerd |
|---|---|---|---|---|
| browser | 601 | 0 | 0 | 0 |
| gemengd | 211 | 0 | 0 | 0 |
| engine | 369 | 0 | 0 | 0 |
| statisch | 49 | 0 | 0 | 0 |
| **totaal** | **1230** | **0** | **0** | **0** |

| Suite | Categorie | Wat | Geslaagd | Mislukt | Overgeslagen |
|---|---|---|---|---|---|
| `e2e_instellingen` | browser | Iedere instelling aan en uit via de interface, met de bijbehorende flow | 66 | 0 | 0 |
| `e2e_aanbod` | browser | Aanbieding volledig via de editor; effect in de widget | 27 | 0 | 0 |
| `e2e_flows` | browser | No-show, uitchecken, tafel wijzigen, hernoemen, capaciteit, dubbelklik, aanbetaling | 58 | 0 | 0 |
| `e2e_apparaten` | browser | Mobiel 390×844 touch, tablet 1024×768 touch, desktop 1440/1920, toetsenbord | 56 | 0 | 0 |
| `e2e_combinaties` | browser | Combinatie aanmaken, tafels, zone, gebruiken, hernoemen, wijzigen met reserveringen, verwijderen | 26 | 0 | 0 |
| `e2e_middernacht` | browser | Dienst 18:00–01:00 via de editor, widget en balie, sluiting, uitchecken over middernacht, vier klokken | 48 | 0 | 0 |
| `e2e_toewijzen` | browser | Nog toe te wijzen: filters, sortering, voorstel, zelf kiezen, zone, vol, annuleren, mobiel en tablet | 40 | 0 | 0 |
| `e2e_overboeken` | browser | Overboekmarge per zone: 0/15/30%, ongeldige invoer, hoofdschakelaar, grens, fysieke tafel | 27 | 0 | 0 |
| `e2e_annuleren` | browser | Gast annuleert zelf: termijn exact en één minuut erbinnen, codes, dubbelklik, capaciteit | 27 | 0 | 0 |
| `e2e_capaciteit` | browser | Zonecapaciteit bij gemengde boekingen: zone en tafel via de UI, weigering, toewijzen, annuleren | 18 | 0 | 0 |
| `e2e_kalender` | browser | Kalender tot de horizon: >60 dagen, laatste/verboden datum, jaarwisseling, sluiting, vol, toetsenbord, touch | 40 | 0 | 0 |
| `e2e_dienst` | browser | Dag/Dienst: dienst over middernacht, +1, vertrek, totalen, filters, dezelfde reservering, tablet, mobiel, dagwissel | 40 | 0 | 0 |
| `e2e_diensten` | browser | Kanaalsluitingen en dienstweergave, gewijzigde openingstijden, 'Deze dienst' bij toewijzen; tablet en mobiel | 55 | 0 | 0 |
| `e2e_dienstid` | browser | Eén dienst met kanaalvensters: gedeelde limiet, sluiting, middernacht, hernoemen, 'Deze dienst'; tablet en mobiel | 47 | 0 | 0 |
| `e2e_ronde13` | browser | Kanaalbeleid en bovengrens per weekdienst, precedence met datumuitzondering, conflict na configuratiewijziging, dienst archiveren | 26 | 0 | 0 |
| `tfase7` | gemengd | Browserflows per formaat; opzet deels via state | 82 | 0 | 0 |
| `tfase1` | gemengd | Datumkiezer | 14 | 0 | 0 |
| `tfase3` | gemengd | Focusstack en lagen | 27 | 0 | 0 |
| `tfase4` | gemengd | Toegankelijke namen | 4 | 0 | 0 |
| `tfase5` | gemengd | Toetsenbordbediening | 13 | 0 | 0 |
| `tfase6` | gemengd | Rich text en sanitizer | 29 | 0 | 0 |
| `klem` | gemengd | Kopbalk op 14 breedtes (DOM-meting) | 14 | 0 | 0 |
| `a11y` | gemengd | Knoppen zonder naam of type op 27 schermen (DOM-inspectie) | 28 | 0 | 0 |
| `t_ids` | engine | Stabiele ids, kwaadaardige invoer, integriteit | 19 | 0 | 0 |
| `t_audit` | engine | Auditlogging | 6 | 0 | 0 |
| `t_rap` | engine | Rapportage op vaste data | 12 | 0 | 0 |
| `t_inst` | engine | Instellingen in de engine | 26 | 0 | 0 |
| `t_widget8` | engine | Widgetinstellingen in de engine | 12 | 0 | 0 |
| `t_aanbod` | engine | Aanbiedingen in de engine | 40 | 0 | 0 |
| `tregr` | engine | Regressievoorwaarden | 15 | 0 | 0 |
| `acc` | engine | Acceptatiescenario's | 40 | 0 | 0 |
| `t_middernacht` | engine | Diensten over middernacht, overlap, dienstcapaciteit, sluiting, uitchecken over de daggrens | 33 | 0 | 0 |
| `t_ronde9` | engine | Migratie combinaties en overboeken, atomaire toewijzing, tokens, annuleringsgrens | 11 | 0 | 0 |
| `t_capaciteit` | engine | Capaciteitslek: beide volgordes, combinatie, groep, verplaatsen, zonewissel, omdektijd, middernacht, serviceCap per kanaal | 22 | 0 | 0 |
| `t_diensten` | engine | Diensten per kanaal, operationeel overzicht, overlappende diensten, dienstcapaciteit en prioriteit | 31 | 0 | 0 |
| `t_dienstid` | engine | Dienstidentiteit en kanaalvensters: gedeelde capaciteit, sluitingen, overlap, hernoemen, annuleren en toewijzen | 32 | 0 | 0 |
| `t_ronde13` | engine | Kanaalbeleid, precedence, businessDate en tijdzone, dienstcapaciteit, conflictcodes, archiveren, idempotency, concurrency, locatie | 46 | 0 | 0 |
| `t_prestatie` | engine | Prestatiemeting bij 100, 500 en 1000 reserveringen | 24 | 0 | 0 |
| `check` | statisch | Syntax van alle inline scripts (node) | 2 | 0 | 0 |
| `controleer_pakket` | statisch | Elk vereist opleverbestand aanwezig, niet leeg en leesbaar | 17 | 0 | 0 |
| `scan` | statisch | Onafhankelijke zoekcontrole; schrijft docs/SCAN-RAPPORT.md | 30 | 0 | 0 |
<!-- TESTUITSLAG:END -->

**browser** = uitsluitend echte bediening (klikken, typen, tikken, toetsen).
**gemengd** = opzet of controle deels via interne toestand.
**engine** = functies rechtstreeks aangeroepen; dit bewijst niet dat een
zichtbare instelling werkt.
**statisch** = syntax en zoekcontrole.

## Wat gesimuleerd is

Er is geen backend. E-mail, sms, betalingen, publiceren, uploads, integraties,
exports en pdf's doen intern iets, zodat de flows testbaar zijn, maar er gaat
niets naar buiten. Waar dat in de interface gebeurt, staat het woord
**simulatie** in de melding; `tests/scan.py` controleert dat.

**Herladen wist alles.** De demodag wordt steeds opnieuw opgebouwd uit een
vaste seed.

## Eindstatus

Per onderdeel geclassificeerd in `docs/FINAL-STATUS.md`: wat is aantoonbaar
getest, wat is alleen als contract vastgelegd, en wat vraagt nog backend-,
integratie- of apparaattests. Dit prototype is niet geschikt om zonder backend
in productie te nemen.
