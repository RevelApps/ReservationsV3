# Changelog

## Ronde 12 — één operationele service met channelWindows

Basis: `guestit-reservations-round11.html` (unchanged in `original/`).

### Fout en oorzaak
- `serviceSleutel()` was `servicedag|label|begintime` en `zelfdeService()` negeerde
  de eindtime. Online 17:00–21:00 en host stand 17:00–23:00 werden daardoor twee
  serviceen met twee capacityspools, en een reservation om 22:00 paste ook
  onder het window tot 21:00.
- De operationele weergave deelde in zonder channel, `serviceCap()` opnieuw
  mét channel: tien guests om 19:00 en tien om 22:00 gaven om 20:00 online 10
  en at the host stand 20.
- Vastgelegd als falende regressie `t_serviceid` (26/32 op ronde 11).

### Oplossing
- Stabiele service-id (`normSvc`, `migreerServiceen`); identiteit per day is
  `day|id`. Name en times zijn eigenschappen.
- Eén operationele service met channelWindows (`channelWindow`,
  `serviceenOperationeel`); the overview shows the service once met de
  envelop en het channelDifference.
- `serviceCap()` telt gedeeld, kanaalonafhankelijk; zone- en tablecontrole
  blijven gescheiden.
- Indelen gebruikt ook gesloten serviceen (`serviceenIndeling`), zodat een
  sluiting no reservations uit hun service of telling haalt.
- Prioriteit bij overlap: vroegste start, kortste, dan stabiele id.
- "Deze service" koppelt via de id en reportt het als de service niet meer bestaat.
- OpeningHours- en uitzonderingeditor werken op het new model; de
  uitzondering toont de echte serviceen in plaats van vaste namen.

### Bewust changede controles (productregel)
- Twee channelWindows geven één regel met de envelop in plaats van twee
  serviceen (`t_serviceen`).
- Bij twee gesloten channels blijft de service zichtbaar en meetellend in plaats
  van te verdwijnen (`t_serviceen`).
- De prioriteitstest herschikt nu dezelfde serviceen; alleen dan bestaat er een
  stabiele identiteit om op te beslissen (`t_serviceen`).
- Model-leesregels in `e2e_midnight` en `e2e_serviceen` aangepast aan
  `{id, label, f, t}`.

### Documentatie
- DECISIONS.md bevat één actuele beschrijving van serviceidentiteit,
  channelWindows, capacity en changesbeleid.
- IMPLEMENTATION-SUMMARY.md beschrijft alleen de actuele implementatie; de
  historische rondeoverzichten staan hieronder.

## Ronde 11 — consistente serviceen

Basis: `guestit-reservations-round10.html` (unchanged in `original/`).
Baseline vóór channo: 948 passed, 0 failed.

### 1. Online sluiting verborg de host standservice
- Oorzaak: `servicesFor(iso)` zonder channel paste álle uitzonderingen toe, en
  `serviceenVanDag()` gebruikte die aanroep. Een sluiting die alleen online
  gold, maakte de operationele serviceweergave leeg.
- Opgelost bij de bron: zonder channel geeft `servicesFor` nu de unie van
  beide channels (`serviceenSamen`), ontdubbeld en vast gesorteerd. Alle
  afnemers (serviceweergave, timematrix, dayRange, timeopties, rapportage)
  krowgen dezelfde lezing; validatie en widget blijven per channel streng.
- Reservations blijven zichtbaar en bewerkbaar; buiten elke service vallen ze
  onder de new party "Outside the services" en toont de editor het conflict.

### 2. Servicecapacity bij overlappende serviceen
- Oorzaak: `serviceCap()` telde op interval, terwijl `serviceOp()` toewijst.
  Tien guests van saturday 00:30 (service Nacht) telden ook in Vroeg.
- `serviceCap()` telt nu alleen guests met dezelfde toegewezen service
  (`serviceSleutel`/`serviceVan`). Table- and zoneoccupiedting rekenen unchanged
  op interval door.
- `serviceenRond()` sorteert vast (vroegste start, kortste, label), dus de
  uitkomst hangt niet meer af van de arrayfullgorde.

### 3. "Deze service" bij assign
- Nieuw periodefilter in "To be assigned", inclusief arrivals na
  midnight. Vanuit de serviceweergave opent de button "Assign" het screen
  met servicedag en service al ingesteld; teller, itemList en filters gebruiken
  dezelfde selectie.

### 4. Tests en documentatie
- Nieuw: `t_serviceen` (engine) en `e2e_serviceen` (browser), plus scan 2j, 2k
  en 2l. Beide erroren zijn eerst als falende regressie vastgelegd.
- Servicegedrag staat nu op één canonieke plek in DECISIONS.md; DATA-MODEL,
  OVERDRACHT, KNOWN-LIMITATIONS, NEXT-STEPS en START-HERE verwijzen ernaar.

## Ronde 10 — betrouwbare capacity, fullledige datechoice, serviceweergave

Basis: `guestit-reservations-round9.html` (unchanged in `original/`).
Baseline vóór channo: 826 passed, 0 failed.

### 1. CapacityLeak bij gemengde bookings
- Oorzaak: zonecontrole alleen for bookings without table. Eerst een
  falende regressie (`t_capacity`: 11/21 op ronde 9), daarna het herstel.
- Nieuw: `zoneRoom()` for elke booking; `zoneBelasting()` telt met én
  without table en rekent met turnTime. Assign verbruikt niets extra.
- `suggestSeats()` biedt no table meer aan in een fullle zone (bleek uit de
  screenshot: een geweigerde table werd als "Beste match" getoond).
- `serviceCap()` krowgt het channel mee; bij een online-uitzondering vond de
  host stand forheen no service.
- Zonenaam en maatvelden renderden bij elke toetsaanslag (focusverlies); nu
  vastgelegd bij blur of Enter.

### 2. Datumkeuze for de guest
- Oorzaak: `gDates()` stopte bij twaalf open days en zestig days. Eerst een
  falende regressie (`e2e_kalender`), daarna een maandkalender tot de horizon
  met vier dagstatussen, pijltjestoetsen, touch, gerichte en gecachte
  beschikbaarheid, een lege toestand zonder doodlopende button, en als
  standaard de eerste bookable day.

### 3. Day / Service
- Reservations kent nu "Day" en "Service". De serviceweergave toont een service
  past midnight als één itemList, met +1 en gepland vertrek; totalen, filters
  en "without table" fullgen de service. No dubbele telling.

### 4. Tests en rapportage
- Nieuw: `e2e_capacity`, `e2e_kalender`, `e2e_service` (browser),
  `t_capacity` (engine); scan 2h en 2i.
- Runner: een suite met nul controles telt als failed; skipped
  controles worden gemeten (regels `Skipped`); Playwright, Chromium en
  Node worden gemeten en een ontbrekende afhankelijkheid geeft "niet
  uitgevoerd"; eenheid is controles.
- `e2e_flows` §14 boekte een table in een al fullle zone, wat alleen dankzij
  het lek kon; de table wordt nu vóór het vullen booked en de controle eist
  expliciet `overlap`.
- Screenshots in `docs/screenshots/`.

## Ronde 9 — operationele volledigheid

Basis: `guestit-reservations-round8-1.html` (unchanged in `original/`).
Baseline vóór channo: 575 passed, 0 failed, 0 skipped.

### Fase 1 — combinations: één canoniek model
- Model `{id, name, zoneId, tableIds, min, s, prio, online}`. `migreerCombo()`
  is het enige pad dat `zone`/`tables` leest en verwijdert ze daarna.
- `addCombo`, `addComboWith`, `comboZone`, filters, aanbevelingen,
  `seatOnline`, tonen en tellen lezen alleen nog `zoneId`/`tableIds`.
- Hersteld: na een geweigerde zonewissel toonde de dropdown de geweigerde
  zone. Keuzelijst "Zone of the combination" kreeg een toegankelijke label.

### Fase 2 — serviceen past midnight
- Eén centrale berekening: `serviceInterval`, `serviceenRond`, `serviceOp`,
  `arrivalMinuten`. `serviceAt`, `isOpenOn`, `dayRange`, servicecapacity,
  tijdslots (widget en host stand), servicebanden in de matrix en rapportage gaan
  er doorheen.
- Hersteld: een service als 18:00–01:00 had no enkele geldige minuut.
- OpeningHours: times worden vastgelegd bij blur en gevalideerd (uu:mm);
  een ongeldige time wordt geweigerd. Een doorlopende service toont "(+1)".
  Hetzelfde for aangepaste times in uitzonderingen.

### Fase 3 — automatisch checkout over daggrenzen
- Absolute minuten; kijkt naar vandaag en de vorige kalenderday; idempotent.
- Hersteld: `S.today` schoof after midnight nooit door. Nieuw: `nuAbs()`
  (echte huidige moment for lead time en horizon) en `dayWissel()`.

### Fase 4 — "To be assigned"
- Nieuw screen in de hoofdnavigatie met teller. Filters op periode and zone,
  sortering op arrival, zone en partysgrootte.
- Acties: forstel assign, zelf een table of combination kiezen (alle
  zones), zone change, reservation open. Alles via `updateReservation()`.
- Reservationseditor: "Zone without table" kiezen, ook bij een new
  reservation. Audit "Zone changed" met zonenamen; een tablekeuze geeft één
  regel, niet ook een zoneregel.
- Hersteld: na een geweigerde zonewissel toonde de dropdown de geweigerde
  zone.

### Fase 5 — overbookMargin per zone
- `zone.overbookPct` (geheel 0–30) vervangt de vaste 15% en `zone.overbook`.
  Migratie: `true` → 15, `false` → 0, ongeldig → 0.
- Invoerveld per zone; ongeldige invoer wordt geweigerd met een message.
  Samenvattingen lezen hetzelfde veld.

### Fase 6 — online cancel door de guest
- Token van 128 bits for elke online reservation.
- Widget: "Reservation beheren" vanuit de confirmation en "Al gereserveerd?"
  op het startscreen. Kosteloos cancel tot en met precies `cancelHrs` uur
  foraf; daarna een verwijzing naar het restaurant, no verzonnen beleid.
- Audit "Cancelled by the guest (self-service)", `wie` = "Guest via
  selfservice", `soort` = `selfservice`. Eerlijk simulatielabel.

### Tests
- Nieuw, browser: `e2e_combinations`, `e2e_midnight` (vier klokken),
  `e2e_assign`, `e2e_overbooking`, `e2e_cancel`.
- Nieuw, engine: `t_midnight`, `t_ronde9`.
- `na_flow()` na iedere browserflow: erroren, dubbele tables, `seatId`/zone,
  legacyvelden. Ook toegevoegd aan de bestaande e2e-suites.
- `scan.py`: regels 2e (combinations), 2f (servicevensters), 2g (overbooking),
  3d/3e (runtime-legacy en percentages), 5b (no altime-slagende tests).
- Verwijderd uit bestaande tests: een `or True`-constructie en drie stukken
  dode `if False`-code. `a11y.py` controleert ook het new screen.

### Documentatie
- DECISIONS: de oude passage over `tbl` als spiegel herschreven; nieuw:
  kalenderdate en horecaservice, overbookMargin, guestannulering, toewijsscreen.
- Verouderde codecomment over "vier niet-geïmplementeerde settings"
  vervangen door een verwijzing naar de actuele itemList.

## Ronde 8.1 — reparatieronde

No new commerciële functies en no visueel herontwerp. Wel: waarheid,
koppelingen, dataintegriteit en eerlijke tests.

### P0 — één canoniek settingsmodel
- Vijf zichtbare settings schreven een ander veld dan de engine las.
  Gemigreerd naar `rules.requests`, `rules.offerReq`, `rules.extraNote`,
  `rules.marketing` en `rules.walkins`. De oude velden worden één keer
  omgezet (`normaliseerSettings`) en daarna deleted.
- New zichtbare schakelaar "Assign a table automatically" onder
  Reservationsregels → Online book.
- Settings zonder gedrag aangesloten: `gen.tableRec` (beste match in de
  tablekeuze), `gen.defaultPax` (beginwaarde; seed van "leeg" naar 2, gelijk
  aan het oude gedrag), `gen.quotedWait` (wenstime op de waitlist),
  `gen.reminderDays` (wie een reminder krowgt, zichtbaar in de historie).
- Periodeknoppen in het rapportagepaneel toonden alleen een message; ze zijn
  nu gekoppeld aan `S.repDays`.
- Dode velden zonder bediening deleted: `waitComm`, `rules.overbook`,
  `dur2/4/6`.
- BookingRequests werkten nooit (no times, `maxpax`-error). Het
  aanvraagpad is aangesloten: without table, met zone, zonecapacity hard.

### P0 — stabiele identiteit
- `seatId` is de enige waarheid; `tbl` is uit het runtime-model deleted.
  Het label komt uit `resTable()` / `seatName()`. Alleen `migreerRes()` leest
  nog een label, één keer.
- Engine, occupiedting, matrix (`data-seat`), tablekeuze, walk-in, waitlist,
  widget en vloeroverzicht werken op ids. Een patch met `tbl` geeft een error.
- Combinations koppelen alleen via `tableIds`; de namenspiegel is weg.
  Samenstelling of zone change is geweigerd zolang er komende reservations
  op staan.
- De migratie draait nu vóór de seed (was: erna).
- Twee achtergebleven `r.tbl`-weergaven (dashboard, widgetbevestiging)
  hersteld.

### P0 — capacity without table
- Elke reservation zonder `seatId` heeft een geldige `zoneId`. De engine pickt
  deterministisch (`selectZone`) en de aanroeper slaat de zone op.
- `zoneBelasting` telt gelijktijdige guests in plaats van de som van alle
  overlappers (was: 99 op 76 seats).
- De itemList "without table" toont de gekozen zone.

### P0 — no-showtarief en automatisch checkout
- No-show = `noShowFee × pax`, nooit meer `depositPer`. Bedrag, tarief en
  aantal guests staan in de audit.
- Automatisch checkout gebruikt exact de gekozen 15, 30 of 60 minuten; de
  vaste marge van 10 minuten is weg. Eén auditregel, ook na meerdere timers.

### P0 — offers
- Arrangementen en offers samengevoegd tot één itemList; `ARR_LEGACY`
  migreert. Nieuw: `online`, `archived`. Vervallen: `when`, `used`,
  `verplicht`.
- De editor bestuurt het hele model: days, window (ook past midnight),
  partysgrootte, periode, channel. De samenvatting en de teller worden
  afgeleid. Een offer met ongeldige waarden kan niet aan.
- Engine: `no-offer`, `offer-invalid`, `offer-required`.

### P1 — audit en undo
- Elke auditregel ontstaat via `logAudit`, ook seed, systeem en waitlist.
- Eén actie is één regel: verplaatsen, en personen plus duur, worden gebundeld.
- Undo (verplaatsen, duur, veldchange) loopt opnieuw door de engine en kan
  no dubbele booking meer terugzetten.

### Interface
- Een tik met touch op een reservationsblok opende niets; nu wel.
- Mobiele menubutton heette "Navigatie inklappen" terwijl hij opent. Nu heet hij
  "Menu open" of "Menu close", met `aria-expanded`.
- Schakelaars in settingsrijen erven de rijtitel als toegankelijke label.
- Table- en combinatienamen worden vastgelegd bij blur of Enter, niet bij
  elke toetsaanslag.
- `gReset()` zet alle guestvelden terug.
- Messages over pdf en waitlist-sms zeggen nu "simulatie".

### Tests
- Vaste browserklok; `gpad.py` in plaats van vaste paden; één startcommando.
- Vier new suites met uitclosed echte bediening, en `e2e_lib.py` met
  een alleen-lezen-bewaking.
- `check.js` en `scan.py` meegeleverd; de verwijzing naar de signature-suite
  is geschrapt.
- Elf controles die altime slaagden zijn aangescherpt; drie testerroren die
  daardoor zichtbaar werden zijn hersteld.
- Uitslag per categorie, automatisch in de docs geschreven.

## Ronde 8

Uitgangspunt: `original/guestit-reservations(6).html`.

### Toegevoegd

- Stabiele ids for zones, tables, combinations, guests, reservations,
  kenmerken en medewerkers, met migratie bij het opstarten.
- `seatId` op reservations en `tableIds` op combinations.
- Gedelegeerde eventafhandeling via `data-*` attributen (`DATA_ACTIES`).
- Archive van tables (`archived`) met herstelmogelijkheid.
- Controles op dubbele table- en combinatienamen.
- Zonecapacity (`zoneCapacity`, `capacityFree`) met errorcode `zone-cap`.
- `autoCheckout(nuMin)` met minuuttimer en losse aanroep.
- `vraagtAanbetaling` en `risicoRedenen` — deterministische risicoregel.
- `geldigeOffers(iso, m, pax)` — timegebonden aanbiedingenmodel.
- `zoekGuests` en `koppelGuest` — guestkoppeling op e-mail of telefoon.
- `keurBestand` en `menuPubliceerbaar` — uploadvalidatie.
- `tekstBewerk`, `tekstCommit`, `tekstAfronden` — auditdebounce.
- `maskeer` — maskering van telefoon en e-mail in auditregels.
- `NIET_GEIMPLEMENTEERD` — zichtbare labels bij settings zonder gedrag.
- Widgetvelden: extra opmerkingen, marketingtoestemming, aanbiedingskeuze.
- `rules.autoAssign`, `rules.requests`, `rules.offerReq`, `rules.extraNote`,
  `rules.marketing`, `rules.walkins`, `rules.waitComm`.

### Gewijzigd

- `seatsOf()` gaat via ids, met terugval op label.
- `logAudit()` legt medewerker-id, date en soort vast; limiet 40 → 400.
- `kpis()` fullledig herzien met expliciete populaties en noemers.
- Rapportagelabels: "Gemiddelde occupiedting" → "Geplande occupancy",
  "Guests" → "Gekomen guests".
- `dropTable`, `dropZone`, `dropCombo`, `tblSet`, `comboSet` controleren nu
  op gebruik en dubbele namen.
- `comboAdd`, `comboDrop`, `addComboWith` werken op table-ids.
- `resTagToggle`, `guestTagToggle` werken op kenmerk-ids.
- `suggestSeats` slaat archived en uitgesloten tables over.
- `menuToggle` weigert publiceren zonder geldig bestand en label.
- `walkIn`, `placeWalkin`, `addWait`, `offerWait` respecteren hun schakelaar.
- Offers hebben `days`, `from`, `to`, `minPax`, `maxPax`, `van`, `tot`.

### Verwijderd

- Alle interpolatie van gebruikersdata in inline JavaScript (13 plekken).
- Vaste conclusieteksten in de rapportage ("Saturday draagt almost a third",
  "De piek rond 20:00 puts the heaviest load on your kitchen").
- Succesmeldingen die suggereerden dat er iets extern gebeurde.

### Unchanged

Vormgeving, navigatiestructuur, timematrix, pointerbediening, focusstack,
mobiele itemList, datekiezer, permissiemodel, rich-texteditor en de centrale
reservationsvalidatie. Alle bestaande regressietests slagen nog.

---

# Historische implementatieoverzichten (verplaatst uit IMPLEMENTATION-SUMMARY.md)

## Ronde 11 in het kort

| Onderwerp | Wat | Kernfuncties | Bewijs |
|---|---|---|---|
| Channel | servicesFor zonder channel = unie van beide channels | `serviceenSamen`, `servicesFor` | `t_serviceen`, `e2e_serviceen`, scan 2j |
| Capacity | servicelimiet telt per toegewezen service | `serviceCap`, `serviceSleutel`, `serviceVan` | `t_serviceen`, scan 2k |
| Prioriteit | vaste sortering bij overlappende serviceen | `serviceenRond` | `t_serviceen`, scan 2l |
| OpeningHours | conflicten zichtbaar, niets silentzwijgend changed | `buitenServiceen` | `e2e_serviceen` |
| Assign | filter "Deze service" vanuit de serviceweergave | `S.twService`, `twList`, `assignServiceOpen` | `e2e_serviceen` |

Regels en prioriteit staan in DECISIONS.md, "Serviceidentiteit, prioriteit,
channel en changede openingHours".


## Ronde 9 in het kort

| Fase | Wat | Kernfuncties | Bewijs |
|---|---|---|---|
| 1 | Combinations alleen via `zoneId`/`tableIds` | `migreerCombo`, `seatInfo`, `comboZone`, `comboAdd`/`comboDrop` | `e2e_combinations`, scan 2e/3d |
| 2 | Serviceen past midnight, één berekening | `serviceInterval`, `serviceenRond`, `serviceOp`, `arrivalMinuten` | `e2e_midnight`, `t_midnight`, scan 2f |
| 3 | Checkout over de daygrens, daywissel | `autoCheckout`, `nuAbs`, `dayWissel` | `e2e_midnight`, `t_midnight` |
| 4 | Werkscherm "To be assigned", zone kiezen | `SCR.assign`, `twList`, `twToewijs`, `resZone` | `e2e_assign`, `t_ronde9` |
| 5 | OverbookMargin per zone | `zoneCapacity`, `zoneOverPct` | `e2e_overbooking`, scan 2g/3e |
| 6 | Online cancel door de guest | `nieuwToken`, `resOpToken`, `guestBeheerStatus`, `guestAnnuleer` | `e2e_cancel`, `t_ronde9` |

Details: CHANGELOG.md; beslissingen: DECISIONS.md; model: DATA-MODEL.md.


## Ronde 8.1 in het kort

Ronde 8.1 herstelt wat in ronde 8 intern werkte maar niet aan de interface
vastzat, of de data kon laten afdrijven. De details staan in
`CHANGELOG.md` (wat), `DECISIONS.md` (waarom), `DATA-MODEL.md` (canonieke
velden, `seatId`/`zoneId`-garantie) en `COVERAGE-MATRIX.md` (per setting
het bewijs).

Kernpunten:

- **Settings.** Per setting is er één veld, en interface, samenvatting,
  widget, validatie en uitvoering lezen hetzelfde veld. Elke setting heeft
  een browsertest die hem aan en uit zet en de flow uitvoert.
- **Identiteit.** Er is no opgeslagen tablenaam meer; alles gaat op
  `seatId`. De invariant "`seatId` óf `zoneId`" wordt in de commandlaag
  afgedwongen en na elke browserflow gecontroleerd.
- **Capacity.** Een zone wordt deterministisch gekozen, de belasting telt
  gelijktijdig aanwezige guests, en book gaat exact tot de grens. Overbooking
  raakt alleen de zone, nooit een table.
- **Bedragen en times.** Het no-showbedrag is exact `noShowFee × pax`.
  Checkout gebeurt exact op de gekozen termijn.
- **Offers.** De editor is de enige bron. Samenvatting en teller worden
  afgeleid.
- **Audit en undo.** Er is één auditvorm en één regel per actie. Undo loopt
  door de engine.

Hieronder fullgt het overzicht van ronde 8, for de volledigheid.

---

# Ronde 8

Per onderdeel: het oorspronkelijke probleem, de oorzaak, wat ik heb gedaan,
welke functies het raakt, en welke test het bewijst.

---

## 1. Stabiele identiteit

**Probleem.** Tables en combinations werden op hun zichtbare label gekoppeld.

**Oorzaak.** `seatsOf(r)` zocht met `comboByName(r.tbl)` en viel anders terug
op `r.tbl` als tablenaam. Hernoemen maakte reservations los van hun table.

**Oplossing.** Onveranderlijke ids for zones, tables, combinations, guests,
reservations, kenmerken en medewerkers. Reservations dragen `seatId`,
combinations `tableIds`. `migreerNaarIds()` zet bestaande data om bij het
opstarten en is idempotent.

**Functies.** `nieuwId`, `tableById`, `comboById`, `zoneById`, `seatById`,
`seatIdByName`, `migreerNaarIds`, `seatsOf`, `comboSync`.

**Test.** `t_ids.py` — hernoemen naar `Chef's table` laat 119 verwijzingen
intact, vóór en na gelijk. **19/19.**

---

## 2. Veilige eventafhandeling

**Probleem.** Gebruikersdata belandde in inline JavaScript-strings.

**Oorzaak.** Patronen als `onclick="resSet('id','tbl','${esc(o.name)}')"`.
`esc()` escapet HTML, niet de JavaScript-stringcontext.

**Reproductie.** Een table hernoemen naar `Chef's table` en dan klikken gaf
`Failed to execute 'click': missing ) after argument list`. De bediening brak.
Bij 13 plekken.

**Oplossing.** Waarden staan in `data-*` attributen en worden door één
gedelegeerde handler uitgelezen. Kenmerken werken nu op `id` in plaats van op
label.

**Functies.** `DATA_ACTIES`, de delegerende click-listener, `resTagToggle`,
`guestTagToggle`, `comboAdd`, `comboDrop`, `addComboWith`, `simToast`.

**Test.** `t_ids.py` met zeven invoeren: apostrof, dubbele quotes, `<script>`,
`onclick=`, `javascript:`, Unicode, 300 tekens. No enkele breekt de pagina
of voert code uit. Hernieuwde scan: **0 interpolatiepunten** (was 13).

---

## 3. Referentiële integriteit

**Probleem.** Delete kon verweesde verwijzingen achterlaten.

**Oplossing.** Een table met reservations wordt **archived** in plaats van
gewist en verdwijnt uit `suggestSeats`. Een table in een combination, een
combination met reservations en een zone met reservations zijn niet
deletable. Dubbele actieve tablenamen binnen een zone worden geweigerd,
net als dubbele combinatienamen.

**Functies.** `tableInGebruik`, `comboInGebruik`, `zoneInGebruik`,
`archiveerTable`, `herstelTable`, `naamFreeInZone`, `comboNaamFree`,
`dropTable`, `dropZone`, `dropCombo`, `tblSet`, `comboSet`.

**Test.** `t_ids.py`. **7 scenario's, alle passed.**

---

## 4. Settings met werkelijk gedrag

**Probleem.** Van de achttien onderzochte settings hadden er acht nul
verwijzingen in de code; de rest had er hoogstens drie.

**Oplossing per setting.** Zie `COVERAGE-MATRIX.md`. Kort:

- **Not automatisch aanbevelen** — `suggestSeats` slaat de table over;
  handmatig kiezen blijft toegestaan.
- **Overbooking** — `zoneCapacity()` geeft 15% extra ruimte, uitclosed for
  bookings without table. Fysieke tables blijven hard geblokkeerd.
- **Automatische tabletoewijzing** — uit betekent: capacity reserve,
  no table claimen, en in de itemList "to be assigned".
- **Automatisch checkout** — `autoCheckout(nu)` zet seated reservations
  na eindtime plus tien minuten op departed. Los aanroepbaar, dus testbaar
  zonder te waiten.
- **Verhoogd risico** — deterministische regel op drie factoren, met de
  redenen zichtbaar for de guest.
- **BookingRequests** — grote partyen komen binnen als `aanv` in plaats van
  te worden geweigerd.
- **Offer verplicht** — confirmen wordt geblokkeerd tot er een geldig
  arrangement is gekozen.
- **Extra opmerkingen en marketing** — velden verschijnen alleen bij de
  setting en worden opgeslagen.
- **Waitlist en walk-ins** — uit blokkeert ook de directe functieaanroep.
- **No-showtarief** — bedrag wordt bij no-show vastgelegd en gelogd.
- **Widget-nudging** — wijst op een rustiger slot op basis van `arrivalsAt`.

Vier settings zijn **niet** geïmplementeerd en dragen nu een zichtbaar
label: schermbeveiliging, terugkerende reservations, waitingTime communiceren
en sms bij freekomende table.

**Test.** `t_inst.py` (26) en `t_widget8.py` (12), elk met een positief en een
negatief geval. **38/38.**

---

## 5. Auditlogging

**Probleem.** Tekstvelden logden per toetsaanslag; veertig tekens duwden de
hele historie weg.

**Oorzaak.** `oninput="resSet(...)"` riep bij elke aanslag `logAudit` aan, en
de limiet was 40 regels.

**Oplossing.** `tekstBewerk`/`tekstCommit` houden de beginwaarde vast en
committen op blur of na 1,2 s rust: één bewerking, één regel. Regels dragen
medewerker-id, label, date en time. Telefoon en e-mail worden gemaskeerd. Undo
krowgt `soort: 'undo'`. Limiet van 40 naar 400.

**Functies.** `logAudit`, `maskeer`, `tekstBewerk`, `tekstCommit`,
`tekstAfronden`, `resSet`, `closeSlide`.

**Test.** `t_audit.py` — negentien aanslagen geven één regel
(`Name changed | Willems → Lange testnaam hier`). **6/6.**

---

## 6. Rapportage

**Probleem.** Cijfers waren niet gedefinieerd en deels onjuist.

**Oplossing.** Elke noemer staat expliciet in de code en in de interface:

- gekomen guests tellen alleen visitStatus arrived, seated of klaar;
- no-show wordt gedeeld door **afgeronde** bookings, niet door alles;
- cancelled wordt gedeeld door alle gemaakte bookings;
- zittime komt uit `seatedAt`/`leftAt` waar beschikbaar, anders heet het een
  schatting;
- occupiedting heet "geplande occupancy";
- table turns per table used per service;
- repeat visits by guest id;
- de vaste conclusies zijn vervangen door berekende.

**Test.** `t_rap.py` met zeven handmatig narekenbare bookings: 11 guests,
no-show 1 van 5 = 20%, zittime 90 min gemeten, repeatVisit 50% over 2
guests. **11/12** — zie het testrapport for de ene mislukking.

---

## 7. Offers

**Probleem.** Een free tekstveld (`when`) was de enige bron for geldigheid.

**Oplossing.** Echt model met `days`, `from`, `to`, `minPax`, `maxPax`,
`van`, `tot` en `verplicht`. `geldigeOffers(iso, m, pax)` filtert op
date, timeWindow, weekday, partysgrootte en looptime. De widget toont alleen
wat werkelijk geldt, en bij meerdere geldige offers krowgt de guest de
choice in plaats van altime de eerste.

**Test.** `t_inst.py` — juiste day en time, buiten het window, verkeerde day,
partysgrootte buiten bereik, uitgeschakelde offer. **5/5.**

---

## 8. Uploadvalidatie

**Oplossing.** `keurBestand()` controleert extensie, MIME-type, grootte
(maximaal 10 MB) en lege bestanden. `menuPubliceerbaar()` blokkeert publiceren
zonder geldig bestand of label. Het menu krowgt een interne `fileId`; de
aangeleverde label is alleen een label. De message zegt dat het bestand alleen
in de browsersessie bestaat.

**Test.** Zes bestandsgevallen inclusief apostrof en Unicode in de label, plus
drie publicatiegevallen. **9/9.**

---

## 9. Guestidentiteit

**Oplossing.** `zoekGuests()` matcht op genormaliseerd e-mailadres of
telefoonnummer, nooit op label. Eén treffer koppelt; meerdere treffers laten de
choice aan de medewerker; no treffer maakt een nieuw profiel. De label op een
reservation change laat het guestprofiel ongemoeid.

**Test.** Twee guests met dezelfde label blijven gescheiden. **6/6.**

---

## 10. Eerlijke simulaties

**Oplossing.** Messages die deden alsof er iets verstuurd of gepubliceerd
was, dragen nu consequent het woord **simulatie**: e-mail, sms, reviewreactie,
menu publiceren, bestand open, pincode mailen, testbericht.
