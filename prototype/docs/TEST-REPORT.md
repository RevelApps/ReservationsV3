# Testrapport

Werkelijk uitgevoerde controles. De uitslag hieronder wordt door
`tests/alles.py` gegenereerd; de tekst eromheen is met de hand geschreven.

- Getest bestand: `guestit-reservations-round13.html`.
- Startcommando: `cd tests && python3 alles.py`.
- Eenheid: **controles (asserties)**. Een suite die nul controles uitvoert
  telt als mislukt. Overgeslagen controles worden geteld, niet aangenomen.
- Categorieën: **browser** (echte bediening: klikken, typen, tikken, toetsen),
  **gemengd** (opzet via state, actie via echte invoer), **engine** (interne
  functies) en **statisch** (syntax, zoekscan, pakketcontrole).
- De statische scan zoekt patronen; hij bewijst geen functionele correctheid.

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

## Ronde 13 — nieuwe controles

| Suite | Soort | Wat |
|---|---|---|
| `t_ronde13` | engine | kanaalbeleid en precedence, middernacht en businessDate, dienstcapaciteit per dienst, configuratiewijziging zonder stille reparatie, tafel en dienst archiveren, idempotency, gesimuleerd concurrency-conflict, locatiecontext |
| `e2e_ronde13` | browser | kanaalvensters en bovengrens via de diensteditor, datumuitzondering die het weekbeleid overschrijft, conflictcode in de editor na een tijdwijziging, dienst archiveren in plaats van verwijderen; met screenshots |
| `t_prestatie` | engine | rendertijden bij 100, 500 en 1000 reserveringen; DOM-omvang; zoeken |
| `controleer_pakket` | statisch | elk vereist opleverbestand aanwezig, niet leeg en leesbaar |

### Gemeten prestaties

Zie `KNOWN-LIMITATIONS.md` voor de tabel en de grenzen. Gevonden en verholpen
in deze ronde: het toewijsscherm rekende per rij een tafelvoorstel uit en
duurde bij 1000 reserveringen 4,2 s; met maximaal 100 zichtbare rijen (met
melding) is dat 0,8 s.

### Bewust gewijzigde controles

Geen. De ronde-13-wijzigingen zijn additief; bestaande tests zijn ongewijzigd
overgenomen uit ronde 12. Eerder gewijzigde controles (ronde 11 en 12, bij een
bewuste wijziging van de productregel) staan met toelichting in `CHANGELOG.md`
en in de tests zelf.

### Niet uitgevoerd in deze omgeving

Safari/WebKit, Firefox, fysieke tablets en telefoons en echte schermlezers:
niet beschikbaar, dus **niet getest**. Touch is geëmuleerd met Playwright.
Migratie van oude data, het concurrency-conflict en idempotency zijn als
enginetest bewezen: via de interface zijn die niet op te wekken zonder de
state te manipuleren.
