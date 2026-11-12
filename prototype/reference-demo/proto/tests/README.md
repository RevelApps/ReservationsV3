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
| `e2e_klantwensen.py` | browser | klantwensen 2026-11 (FEAT-003 t/m FEAT-006): reserveringstypes in widget en back-office, paperclip, bijlagen (kiezen, plakken met Ctrl+V, weigeren op inhoud en grootte, rechten), factuurgegevens; de klembordinhoud wordt vooraf in de testbrowser gezet; DEF-003: de editor scrolt op telefoon (390) en tablet (1024 en 1180); DEF-004: de kop van de editor op 390 px |
| `e2e_experiences.py` | browser | Booking Experiences (FEAT-007): de tien acceptatietests via de interface — inrichten, aanbod in de widget, bevestiging en beheerpagina, cadeau-icoon en verstrekken, ongeldige dag en uitgesloten datum, volle tijd, quotum en een aanbod dat vervalt tijdens het invullen, wijzigen, uitzetten, type + experience; rechten, rapportage, 390 px |
| `e2e_pos.py` | browser | Guestit Kassa × Reserveringen (FEAT-008): de twaalf acceptatietests via de interface — online boeking in de kassa, aanmaken in de kassa, wijziging gesynchroniseerd, inchecken en tafel koppelen, experience bij de tafel, gratis drankje één keer, korting bij verplaatsen, splitsen zonder dubbele korting, netwerkuitval en herstel zonder dubbelingen, zelfstandig (afspraken als één rustige regel, geen bron 'Kassa' om te kiezen); rechten en handheld 390 px |
| `e2e_google.py` | browser | Google Reservations (FEAT-009): unieke link per vestiging op de widgetroute, kopiëren naar het klembord en openen, stappen voor het Google-bedrijfsprofiel, bereikbaarheid; een gast boekt via de Google-link in een tweede tabblad (de werkplek speelt de server) en de boeking staat in Reserveringen, de kassa en Rapportage met herkomst Google; 'Verbonden' pas na die boeking; annuleren geeft capaciteit vrij; Booking Experience op de Google-pagina; pauzeren raakt de gewone link niet; onbekend adres; 390 px; testomgeving (feed, testupload, Booking Server, idempotent) |
| `tfase1/3/4/5/6/7.py` | gemengd | datumkiezer, focus, namen, toetsenbord, rich text, flows per formaat |
| `klem.py`, `a11y.py` | gemengd | layout op 14 breedtes; knoppen zonder naam of type |
| `t_ids.py`, `t_audit.py`, `t_rap.py`, `t_inst.py`, `t_widget8.py`, `t_aanbod.py`, `tregr.py`, `acc.py` | engine | regels en commandlaag |
| `t_ronde13.py` | engine | kanaalbeleid en precedence, businessDate, dienstcapaciteit, conflictcodes, archiveren, idempotency, concurrency, locatie |
| `t_experiences.py` | engine | Booking Experiences: aanbod en geldigheid, alleen engine-bewezen plaats, quotum bij twee gelijktijdige widgetsessies, bevroren voorwaarden, één keer verstrekken, Smart Optimization zonder voorspelling, boekingstermijn over de datumgrens, rechten |
| `t_pos.py` | engine | kassakoppeling: voordelenmodel, gebruik precies één keer, brug naar FEAT-007, rekening en btw, 40 willekeurige splitsingen, wachtrij en lokale bewaking, idempotente verwerking, conflictregels, dezelfde engine en rechten, korting als experience-beloning |
| `t_google.py` | engine | Google Reservations: status alleen uit feiten, route en herkomst (ref, rwg_token 30 dagen), boeken via dezelfde widgetbevestiging en engine, idempotent, drukte zonder dubbele tafel (Google en widget), pauze, Booking Experience, conversieverzoek zonder persoonsgegevens, merchant-, services- en availability feed en hun controle, Booking Server v3 (fouten, idempotentie, annuleringstermijn), Real-Time Updates, tijdzone en zomertijd, rapportage met echte kassa-omzet, kassa zonder token, rechten |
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
