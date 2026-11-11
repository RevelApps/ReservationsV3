# Tests — Guestit Reserveringen ronde 13

## Starten

    pip install playwright
    playwright install chromium
    python3 alles.py

`alles.py` meet eerst de afhankelijkheden (Playwright, Chromium, Node), draait
dan alles, telt de OK-, FOUT- en OVERGESLAGEN-regels (eenheid: controles; een
suite met nul controles telt als mislukt) en schrijft de uitslag in
`resultaat.json`, `../START-HERE.md` en `../docs/TEST-REPORT.md`. Onderdelen
apart draaien kan met `--alleen=suite1,suite2`; optellen met `--samenvoegen`.

## Welk bestand

`gpad.py` bepaalt welk HTML-bestand wordt geopend, in deze volgorde:

1. het eerste argument dat op `.html` eindigt;
2. de omgevingsvariabele `GUESTIT_HTML`;
3. `../guestit-reservations-round13.html`.

Er staan geen vaste paden in de tests.

## Vaste klok

`klok.py` zet de browserklok van elke nieuwe pagina op zaterdag 19 september
2026, 20:00. Een e2e-sessie kan een eigen moment kiezen (`Sessie(p, tijd=...)`). Een ander moment: `GUESTIT_CLOCK=2026-09-22T17:45:00`. De
systeemklok gebruiken: `GUESTIT_CLOCK=systeem`; verwacht dan rood op gesloten
dagen.

## Bestanden

| Bestand | Categorie | Wat |
|---|---|---|
| `e2e_lib.py` | hulp | echte bediening: `naar`, `rij`, `schakel`, `kies`, `stepper`, widgetstappen, `open_blok`, `meer_actie`; `lees()` weigert mutaties |
| `e2e_instellingen.py` | browser | iedere instelling aan en uit, met de bijbehorende flow |
| `e2e_aanbod.py` | browser | aanbieding via de editor; effect in de widget |
| `e2e_flows.py` | browser | no-show, uitchecken, tafel wijzigen, hernoemen, capaciteit, dubbelklik, aanbetaling |
| `e2e_apparaten.py` | browser | mobiel, tablet (touch), desktop, toetsenbord |
| `e2e_combinaties.py` | browser | combinaties: aanmaken, tafels, zone, gebruiken, hernoemen, wijzigen met reserveringen, verwijderen |
| `e2e_middernacht.py` | browser | dienst over middernacht, widget en balie, sluiting, uitchecken en dagwissel; vier klokken |
| `e2e_toewijzen.py` | browser | "Nog toe te wijzen": filters, sortering, toewijzen, zone, volle zone, mobiel en tablet |
| `e2e_overboeken.py` | browser | overboekmarge per zone, ongeldige invoer, grens, fysieke tafel |
| `e2e_annuleren.py` | browser | gast annuleert zelf: termijngrens op de minuut, codes, dubbelklik, capaciteit |
| `e2e_capaciteit.py` | browser | zonecapaciteit bij gemengde boekingen, met screenshot |
| `e2e_kalender.py` | browser | kalender tot de horizon, met screenshot |
| `e2e_dienst.py` | browser | weergave Dag/Dienst over middernacht, met screenshot op tablet |
| `e2e_diensten.py` | browser | kanaalsluitingen, gewijzigde openingstijden, "Deze dienst" bij toewijzen; met screenshots |
| `e2e_ronde13.py` | browser | kanaalbeleid en bovengrens per weekdienst, precedence, conflict na configuratiewijziging, dienst archiveren |
| `e2e_dienstid.py` | browser | één dienst met kanaalvensters: gedeelde limiet, sluiting, middernacht, hernoemen, "Deze dienst" |
| `tfase1/3/4/5/6/7.py` | gemengd | datumkiezer, focus, namen, toetsenbord, rich text, flows per formaat |
| `klem.py`, `a11y.py` | gemengd | layout op 14 breedtes; knoppen zonder naam of type |
| `t_ids.py`, `t_audit.py`, `t_rap.py`, `t_inst.py`, `t_widget8.py`, `t_aanbod.py`, `tregr.py`, `acc.py` | engine | regels en commandlaag |
| `t_ronde13.py` | engine | kanaalbeleid en precedence, businessDate, dienstcapaciteit, conflictcodes, archiveren, idempotency, concurrency, locatie |
| `t_prestatie.py` | engine | rendertijden bij 100, 500 en 1000 reserveringen |
| `controleer_pakket.py` | statisch | opleverpakket compleet, niet leeg, leesbaar |
| `t_dienstid.py` | engine | dienstidentiteit, kanaalvensters, gedeelde capaciteit, overlap, hernoemen, annuleren en toewijzen |
| `t_diensten.py` | engine | diensten per kanaal, operationeel overzicht, overlap, dienstcapaciteit en prioriteit |
| `t_capaciteit.py` | engine | capaciteitslek: beide volgordes, combinatie, groep, verplaatsen, zonewissel, omdektijd, middernacht, serviceCap per kanaal |
| `t_middernacht.py`, `t_ronde9.py` | engine | middernacht, uitchecken over de daggrens; migratie, atomaire toewijzing, tokens, annuleringsgrens |
| `check.js` | statisch | syntax van alle inline scripts (`node check.js`) |
| `scan.py` | statisch | onafhankelijke zoekcontrole; schrijft `../docs/SCAN-RAPPORT.md` |
| `meet.py` | meting | laadtijd en schermgegevens; telt niet mee in de uitslag |
| `gpad.py`, `klok.py` | hulp | pad en klok |

**browser** betekent: het gedrag wordt uitsluitend via zichtbare bediening in
gang gezet. De toestand wordt alleen gelezen om het resultaat te controleren.
Alleen deze categorie bewijst dat een zichtbare instelling werkt.
