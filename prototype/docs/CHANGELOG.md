# Changelog

## Ronde 12 — één operationele dienst met kanaalvensters

Basis: `guestit-reserveringen-round11.html` (ongewijzigd in `original/`).

### Fout en oorzaak
- `dienstSleutel()` was `dienstdag|naam|begintijd` en `zelfdeDienst()` negeerde
  de eindtijd. Online 17:00–21:00 en balie 17:00–23:00 werden daardoor twee
  diensten met twee capaciteitspools, en een reservering om 22:00 paste ook
  onder het venster tot 21:00.
- De operationele weergave deelde in zonder kanaal, `serviceCap()` opnieuw
  mét kanaal: tien gasten om 19:00 en tien om 22:00 gaven om 20:00 online 10
  en aan de balie 20.
- Vastgelegd als falende regressie `t_dienstid` (26/32 op ronde 11).

### Oplossing
- Stabiele dienst-id (`normSvc`, `migreerDiensten`); identiteit per dag is
  `dag|id`. Naam en tijden zijn eigenschappen.
- Eén operationele dienst met kanaalvensters (`kanaalVenster`,
  `dienstenOperationeel`); het overzicht toont de dienst één keer met de
  envelop en het kanaalverschil.
- `serviceCap()` telt gedeeld, kanaalonafhankelijk; zone- en tafelcontrole
  blijven gescheiden.
- Indelen gebruikt ook gesloten diensten (`dienstenIndeling`), zodat een
  sluiting geen reserveringen uit hun dienst of telling haalt.
- Prioriteit bij overlap: vroegste start, kortste, dan stabiele id.
- "Deze dienst" koppelt via de id en meldt het als de dienst niet meer bestaat.
- Openingstijden- en uitzonderingeditor werken op het nieuwe model; de
  uitzondering toont de echte diensten in plaats van vaste namen.

### Bewust gewijzigde controles (productregel)
- Twee kanaalvensters geven één regel met de envelop in plaats van twee
  diensten (`t_diensten`).
- Bij twee gesloten kanalen blijft de dienst zichtbaar en meetellend in plaats
  van te verdwijnen (`t_diensten`).
- De prioriteitstest herschikt nu dezelfde diensten; alleen dan bestaat er een
  stabiele identiteit om op te beslissen (`t_diensten`).
- Model-leesregels in `e2e_middernacht` en `e2e_diensten` aangepast aan
  `{id, naam, f, t}`.

### Documentatie
- DECISIONS.md bevat één actuele beschrijving van dienstidentiteit,
  kanaalvensters, capaciteit en wijzigingsbeleid.
- IMPLEMENTATION-SUMMARY.md beschrijft alleen de actuele implementatie; de
  historische rondeoverzichten staan hieronder.

## Ronde 11 — consistente diensten

Basis: `guestit-reserveringen-round10.html` (ongewijzigd in `original/`).
Baseline vóór wijzigingen: 948 geslaagd, 0 mislukt.

### 1. Online sluiting verborg de baliedienst
- Oorzaak: `servicesFor(iso)` zonder kanaal paste álle uitzonderingen toe, en
  `dienstenVanDag()` gebruikte die aanroep. Een sluiting die alleen online
  gold, maakte de operationele dienstweergave leeg.
- Opgelost bij de bron: zonder kanaal geeft `servicesFor` nu de unie van
  beide kanalen (`dienstenSamen`), ontdubbeld en vast gesorteerd. Alle
  afnemers (dienstweergave, tijdmatrix, dayRange, tijdopties, rapportage)
  krijgen dezelfde lezing; validatie en widget blijven per kanaal streng.
- Reserveringen blijven zichtbaar en bewerkbaar; buiten elke dienst vallen ze
  onder de nieuwe groep "Buiten de diensten" en toont de editor het conflict.

### 2. Dienstcapaciteit bij overlappende diensten
- Oorzaak: `serviceCap()` telde op interval, terwijl `dienstOp()` toewijst.
  Tien gasten van zaterdag 00:30 (dienst Nacht) telden ook in Vroeg.
- `serviceCap()` telt nu alleen gasten met dezelfde toegewezen dienst
  (`dienstSleutel`/`dienstVan`). Tafel- en zonebezetting rekenen ongewijzigd
  op interval door.
- `dienstenRond()` sorteert vast (vroegste start, kortste, naam), dus de
  uitkomst hangt niet meer af van de arrayvolgorde.

### 3. "Deze dienst" bij toewijzen
- Nieuw periodefilter in "Nog toe te wijzen", inclusief aankomsten na
  middernacht. Vanuit de dienstweergave opent de knop "Toewijzen" het scherm
  met dienstdag en dienst al ingesteld; teller, lijst en filters gebruiken
  dezelfde selectie.

### 4. Tests en documentatie
- Nieuw: `t_diensten` (engine) en `e2e_diensten` (browser), plus scan 2j, 2k
  en 2l. Beide fouten zijn eerst als falende regressie vastgelegd.
- Dienstgedrag staat nu op één canonieke plek in DECISIONS.md; DATA-MODEL,
  OVERDRACHT, KNOWN-LIMITATIONS, NEXT-STEPS en START-HERE verwijzen ernaar.

## Ronde 10 — betrouwbare capaciteit, volledige datumkeuze, dienstweergave

Basis: `guestit-reserveringen-round9.html` (ongewijzigd in `original/`).
Baseline vóór wijzigingen: 826 geslaagd, 0 mislukt.

### 1. Capaciteitslek bij gemengde boekingen
- Oorzaak: zonecontrole alleen voor boekingen zonder tafel. Eerst een
  falende regressie (`t_capaciteit`: 11/21 op ronde 9), daarna het herstel.
- Nieuw: `zoneRuimte()` voor elke boeking; `zoneBelasting()` telt met én
  zonder tafel en rekent met omdektijd. Toewijzen verbruikt niets extra.
- `suggestSeats()` biedt geen tafel meer aan in een volle zone (bleek uit de
  screenshot: een geweigerde tafel werd als "Beste match" getoond).
- `serviceCap()` krijgt het kanaal mee; bij een online-uitzondering vond de
  balie voorheen geen dienst.
- Zonenaam en maatvelden renderden bij elke toetsaanslag (focusverlies); nu
  vastgelegd bij blur of Enter.

### 2. Datumkeuze voor de gast
- Oorzaak: `gDates()` stopte bij twaalf open dagen en zestig dagen. Eerst een
  falende regressie (`e2e_kalender`), daarna een maandkalender tot de horizon
  met vier dagstatussen, pijltjestoetsen, touch, gerichte en gecachte
  beschikbaarheid, een lege toestand zonder doodlopende knop, en als
  standaard de eerste boekbare dag.

### 3. Dag / Dienst
- Reserveringen kent nu "Dag" en "Dienst". De dienstweergave toont een dienst
  over middernacht als één lijst, met +1 en gepland vertrek; totalen, filters
  en "zonder tafel" volgen de dienst. Geen dubbele telling.

### 4. Tests en rapportage
- Nieuw: `e2e_capaciteit`, `e2e_kalender`, `e2e_dienst` (browser),
  `t_capaciteit` (engine); scan 2h en 2i.
- Runner: een suite met nul controles telt als mislukt; overgeslagen
  controles worden gemeten (regels `OVERGESLAGEN`); Playwright, Chromium en
  Node worden gemeten en een ontbrekende afhankelijkheid geeft "niet
  uitgevoerd"; eenheid is controles.
- `e2e_flows` §14 boekte een tafel in een al volle zone, wat alleen dankzij
  het lek kon; de tafel wordt nu vóór het vullen geboekt en de controle eist
  expliciet `overlap`.
- Screenshots in `docs/screenshots/`.

## Ronde 9 — operationele volledigheid

Basis: `guestit-reserveringen-round8-1.html` (ongewijzigd in `original/`).
Baseline vóór wijzigingen: 575 geslaagd, 0 mislukt, 0 overgeslagen.

### Fase 1 — combinaties: één canoniek model
- Model `{id, name, zoneId, tableIds, min, s, prio, online}`. `migreerCombo()`
  is het enige pad dat `zone`/`tables` leest en verwijdert ze daarna.
- `addCombo`, `addComboWith`, `comboZone`, filters, aanbevelingen,
  `seatOnline`, tonen en tellen lezen alleen nog `zoneId`/`tableIds`.
- Hersteld: na een geweigerde zonewissel toonde de keuzelijst de geweigerde
  zone. Keuzelijst "Zone van de combinatie" kreeg een toegankelijke naam.

### Fase 2 — diensten over middernacht
- Eén centrale berekening: `dienstInterval`, `dienstenRond`, `dienstOp`,
  `aankomstMinuten`. `serviceAt`, `isOpenOn`, `dayRange`, dienstcapaciteit,
  tijdslots (widget en balie), dienstbanden in de matrix en rapportage gaan
  er doorheen.
- Hersteld: een dienst als 18:00–01:00 had geen enkele geldige minuut.
- Openingstijden: tijden worden vastgelegd bij blur en gevalideerd (uu:mm);
  een ongeldige tijd wordt geweigerd. Een doorlopende dienst toont "(+1)".
  Hetzelfde voor aangepaste tijden in uitzonderingen.

### Fase 3 — automatisch uitchecken over daggrenzen
- Absolute minuten; kijkt naar vandaag en de vorige kalenderdag; idempotent.
- Hersteld: `S.today` schoof na middernacht nooit door. Nieuw: `nuAbs()`
  (echte huidige moment voor lead time en horizon) en `dagWissel()`.

### Fase 4 — "Nog toe te wijzen"
- Nieuw scherm in de hoofdnavigatie met teller. Filters op periode en zone,
  sortering op aankomst, zone en groepsgrootte.
- Acties: voorstel toewijzen, zelf een tafel of combinatie kiezen (alle
  zones), zone wijzigen, reservering openen. Alles via `updateReservation()`.
- Reserveringseditor: "Zone zonder tafel" kiezen, ook bij een nieuwe
  reservering. Audit "Zone gewijzigd" met zonenamen; een tafelkeuze geeft één
  regel, niet ook een zoneregel.
- Hersteld: na een geweigerde zonewissel toonde de keuzelijst de geweigerde
  zone.

### Fase 5 — overboekmarge per zone
- `zone.overbookPct` (geheel 0–30) vervangt de vaste 15% en `zone.overbook`.
  Migratie: `true` → 15, `false` → 0, ongeldig → 0.
- Invoerveld per zone; ongeldige invoer wordt geweigerd met een melding.
  Samenvattingen lezen hetzelfde veld.

### Fase 6 — online annuleren door de gast
- Token van 128 bits voor elke online reservering.
- Widget: "Reservering beheren" vanuit de bevestiging en "Al gereserveerd?"
  op het startscherm. Kosteloos annuleren tot en met precies `cancelHrs` uur
  vooraf; daarna een verwijzing naar het restaurant, geen verzonnen beleid.
- Audit "Geannuleerd door de gast (selfservice)", `wie` = "Gast via
  selfservice", `soort` = `selfservice`. Eerlijk simulatielabel.

### Tests
- Nieuw, browser: `e2e_combinaties`, `e2e_middernacht` (vier klokken),
  `e2e_toewijzen`, `e2e_overboeken`, `e2e_annuleren`.
- Nieuw, engine: `t_middernacht`, `t_ronde9`.
- `na_flow()` na iedere browserflow: fouten, dubbele tafels, `seatId`/zone,
  legacyvelden. Ook toegevoegd aan de bestaande e2e-suites.
- `scan.py`: regels 2e (combinaties), 2f (dienstvensters), 2g (overboeken),
  3d/3e (runtime-legacy en percentages), 5b (geen altijd-slagende tests).
- Verwijderd uit bestaande tests: een `or True`-constructie en drie stukken
  dode `if False`-code. `a11y.py` controleert ook het nieuwe scherm.

### Documentatie
- DECISIONS: de oude passage over `tbl` als spiegel herschreven; nieuw:
  kalenderdatum en horecadienst, overboekmarge, gastannulering, toewijsscherm.
- Verouderde codecomment over "vier niet-geïmplementeerde instellingen"
  vervangen door een verwijzing naar de actuele lijst.

## Ronde 8.1 — reparatieronde

Geen nieuwe commerciële functies en geen visueel herontwerp. Wel: waarheid,
koppelingen, dataintegriteit en eerlijke tests.

### P0 — één canoniek instellingenmodel
- Vijf zichtbare instellingen schreven een ander veld dan de engine las.
  Gemigreerd naar `rules.requests`, `rules.offerReq`, `rules.extraNote`,
  `rules.marketing` en `rules.walkins`. De oude velden worden één keer
  omgezet (`normaliseerInstellingen`) en daarna verwijderd.
- Nieuwe zichtbare schakelaar "Automatisch een tafel toewijzen" onder
  Reserveringsregels → Online boeken.
- Instellingen zonder gedrag aangesloten: `gen.tableRec` (beste match in de
  tafelkeuze), `gen.defaultPax` (beginwaarde; seed van "leeg" naar 2, gelijk
  aan het oude gedrag), `gen.quotedWait` (wenstijd op de wachtlijst),
  `gen.reminderDays` (wie een herinnering krijgt, zichtbaar in de historie).
- Periodeknoppen in het rapportagepaneel toonden alleen een melding; ze zijn
  nu gekoppeld aan `S.repDagen`.
- Dode velden zonder bediening verwijderd: `waitComm`, `rules.overbook`,
  `dur2/4/6`.
- Boekingsaanvragen werkten nooit (geen tijden, `maxpax`-fout). Het
  aanvraagpad is aangesloten: zonder tafel, met zone, zonecapaciteit hard.

### P0 — stabiele identiteit
- `seatId` is de enige waarheid; `tbl` is uit het runtime-model verwijderd.
  Het label komt uit `resTafel()` / `seatNaam()`. Alleen `migreerRes()` leest
  nog een naam, één keer.
- Engine, bezetting, matrix (`data-seat`), tafelkeuze, walk-in, wachtlijst,
  widget en vloeroverzicht werken op ids. Een patch met `tbl` geeft een fout.
- Combinaties koppelen alleen via `tableIds`; de namenspiegel is weg.
  Samenstelling of zone wijzigen is geweigerd zolang er komende reserveringen
  op staan.
- De migratie draait nu vóór de seed (was: erna).
- Twee achtergebleven `r.tbl`-weergaven (dashboard, widgetbevestiging)
  hersteld.

### P0 — capaciteit zonder tafel
- Elke reservering zonder `seatId` heeft een geldige `zoneId`. De engine kiest
  deterministisch (`kiesZone`) en de aanroeper slaat de zone op.
- `zoneBelasting` telt gelijktijdige gasten in plaats van de som van alle
  overlappers (was: 99 op 76 stoelen).
- De lijst "zonder tafel" toont de gekozen zone.

### P0 — no-showtarief en automatisch uitchecken
- No-show = `noShowFee × pax`, nooit meer `depositPer`. Bedrag, tarief en
  aantal gasten staan in de audit.
- Automatisch uitchecken gebruikt exact de gekozen 15, 30 of 60 minuten; de
  vaste marge van 10 minuten is weg. Eén auditregel, ook na meerdere timers.

### P0 — aanbiedingen
- Arrangementen en aanbiedingen samengevoegd tot één lijst; `ARR_LEGACY`
  migreert. Nieuw: `online`, `archived`. Vervallen: `when`, `used`,
  `verplicht`.
- De editor bestuurt het hele model: dagen, venster (ook over middernacht),
  groepsgrootte, periode, kanaal. De samenvatting en de teller worden
  afgeleid. Een aanbieding met ongeldige waarden kan niet aan.
- Engine: `no-offer`, `offer-invalid`, `offer-required`.

### P1 — audit en undo
- Elke auditregel ontstaat via `logAudit`, ook seed, systeem en wachtlijst.
- Eén actie is één regel: verplaatsen, en personen plus duur, worden gebundeld.
- Undo (verplaatsen, duur, veldwijziging) loopt opnieuw door de engine en kan
  geen dubbele boeking meer terugzetten.

### Interface
- Een tik met touch op een reserveringsblok opende niets; nu wel.
- Mobiele menuknop heette "Navigatie inklappen" terwijl hij opent. Nu heet hij
  "Menu openen" of "Menu sluiten", met `aria-expanded`.
- Schakelaars in instellingenrijen erven de rijtitel als toegankelijke naam.
- Tafel- en combinatienamen worden vastgelegd bij blur of Enter, niet bij
  elke toetsaanslag.
- `gReset()` zet alle gastvelden terug.
- Meldingen over pdf en wachtlijst-sms zeggen nu "simulatie".

### Tests
- Vaste browserklok; `gpad.py` in plaats van vaste paden; één startcommando.
- Vier nieuwe suites met uitsluitend echte bediening, en `e2e_lib.py` met
  een alleen-lezen-bewaking.
- `check.js` en `scan.py` meegeleverd; de verwijzing naar de signature-suite
  is geschrapt.
- Elf controles die altijd slaagden zijn aangescherpt; drie testfouten die
  daardoor zichtbaar werden zijn hersteld.
- Uitslag per categorie, automatisch in de docs geschreven.

## Ronde 8

Uitgangspunt: `original/guestit-reserveringen(6).html`.

### Toegevoegd

- Stabiele ids voor zones, tafels, combinaties, gasten, reserveringen,
  kenmerken en medewerkers, met migratie bij het opstarten.
- `seatId` op reserveringen en `tableIds` op combinaties.
- Gedelegeerde eventafhandeling via `data-*` attributen (`DATA_ACTIES`).
- Archiveren van tafels (`gearchiveerd`) met herstelmogelijkheid.
- Controles op dubbele tafel- en combinatienamen.
- Zonecapaciteit (`zoneCapaciteit`, `capaciteitVrij`) met foutcode `zone-cap`.
- `autoUitchecken(nuMin)` met minuuttimer en losse aanroep.
- `vraagtAanbetaling` en `risicoRedenen` — deterministische risicoregel.
- `geldigeAanbiedingen(iso, m, pax)` — tijdgebonden aanbiedingenmodel.
- `zoekGasten` en `koppelGast` — gastkoppeling op e-mail of telefoon.
- `keurBestand` en `menuPubliceerbaar` — uploadvalidatie.
- `tekstBewerk`, `tekstCommit`, `tekstAfronden` — auditdebounce.
- `maskeer` — maskering van telefoon en e-mail in auditregels.
- `NIET_GEIMPLEMENTEERD` — zichtbare labels bij instellingen zonder gedrag.
- Widgetvelden: extra opmerkingen, marketingtoestemming, aanbiedingskeuze.
- `rules.autoAssign`, `rules.requests`, `rules.offerReq`, `rules.extraNote`,
  `rules.marketing`, `rules.walkins`, `rules.waitComm`.

### Gewijzigd

- `seatsOf()` gaat via ids, met terugval op naam.
- `logAudit()` legt medewerker-id, datum en soort vast; limiet 40 → 400.
- `kpis()` volledig herzien met expliciete populaties en noemers.
- Rapportagelabels: "Gemiddelde bezetting" → "Geplande bezetting",
  "Gasten" → "Gekomen gasten".
- `dropTable`, `dropZone`, `dropCombo`, `tblSet`, `comboSet` controleren nu
  op gebruik en dubbele namen.
- `comboAdd`, `comboDrop`, `addComboWith` werken op tafel-ids.
- `resTagToggle`, `guestTagToggle` werken op kenmerk-ids.
- `suggestSeats` slaat gearchiveerde en uitgesloten tafels over.
- `menuToggle` weigert publiceren zonder geldig bestand en naam.
- `walkIn`, `placeWalkin`, `addWait`, `offerWait` respecteren hun schakelaar.
- Aanbiedingen hebben `dagen`, `from`, `to`, `minPax`, `maxPax`, `van`, `tot`.

### Verwijderd

- Alle interpolatie van gebruikersdata in inline JavaScript (13 plekken).
- Vaste conclusieteksten in de rapportage ("Zaterdag draagt bijna een derde",
  "De piek rond 20:00 belast je keuken het zwaarst").
- Succesmeldingen die suggereerden dat er iets extern gebeurde.

### Ongewijzigd

Vormgeving, navigatiestructuur, tijdmatrix, pointerbediening, focusstack,
mobiele lijst, datumkiezer, permissiemodel, rich-texteditor en de centrale
reserveringsvalidatie. Alle bestaande regressietests slagen nog.

---

# Historische implementatieoverzichten (verplaatst uit IMPLEMENTATION-SUMMARY.md)

## Ronde 11 in het kort

| Onderwerp | Wat | Kernfuncties | Bewijs |
|---|---|---|---|
| Kanaal | servicesFor zonder kanaal = unie van beide kanalen | `dienstenSamen`, `servicesFor` | `t_diensten`, `e2e_diensten`, scan 2j |
| Capaciteit | dienstlimiet telt per toegewezen dienst | `serviceCap`, `dienstSleutel`, `dienstVan` | `t_diensten`, scan 2k |
| Prioriteit | vaste sortering bij overlappende diensten | `dienstenRond` | `t_diensten`, scan 2l |
| Openingstijden | conflicten zichtbaar, niets stilzwijgend gewijzigd | `buitenDiensten` | `e2e_diensten` |
| Toewijzen | filter "Deze dienst" vanuit de dienstweergave | `S.twDienst`, `twLijst`, `twDienstOpen` | `e2e_diensten` |

Regels en prioriteit staan in DECISIONS.md, "Dienstidentiteit, prioriteit,
kanaal en gewijzigde openingstijden".


## Ronde 9 in het kort

| Fase | Wat | Kernfuncties | Bewijs |
|---|---|---|---|
| 1 | Combinaties alleen via `zoneId`/`tableIds` | `migreerCombo`, `seatInfo`, `comboZone`, `comboAdd`/`comboDrop` | `e2e_combinaties`, scan 2e/3d |
| 2 | Diensten over middernacht, één berekening | `dienstInterval`, `dienstenRond`, `dienstOp`, `aankomstMinuten` | `e2e_middernacht`, `t_middernacht`, scan 2f |
| 3 | Uitchecken over de daggrens, dagwissel | `autoUitchecken`, `nuAbs`, `dagWissel` | `e2e_middernacht`, `t_middernacht` |
| 4 | Werkscherm "Nog toe te wijzen", zone kiezen | `SCR.assign`, `twLijst`, `twToewijs`, `resZone` | `e2e_toewijzen`, `t_ronde9` |
| 5 | Overboekmarge per zone | `zoneCapaciteit`, `zoneOverPct` | `e2e_overboeken`, scan 2g/3e |
| 6 | Online annuleren door de gast | `nieuwToken`, `resOpToken`, `gastBeheerStatus`, `gastAnnuleer` | `e2e_annuleren`, `t_ronde9` |

Details: CHANGELOG.md; beslissingen: DECISIONS.md; model: DATA-MODEL.md.


## Ronde 8.1 in het kort

Ronde 8.1 herstelt wat in ronde 8 intern werkte maar niet aan de interface
vastzat, of de data kon laten afdrijven. De details staan in
`CHANGELOG.md` (wat), `DECISIONS.md` (waarom), `DATA-MODEL.md` (canonieke
velden, `seatId`/`zoneId`-garantie) en `COVERAGE-MATRIX.md` (per instelling
het bewijs).

Kernpunten:

- **Instellingen.** Per instelling is er één veld, en interface, samenvatting,
  widget, validatie en uitvoering lezen hetzelfde veld. Elke instelling heeft
  een browsertest die hem aan en uit zet en de flow uitvoert.
- **Identiteit.** Er is geen opgeslagen tafelnaam meer; alles gaat op
  `seatId`. De invariant "`seatId` óf `zoneId`" wordt in de commandlaag
  afgedwongen en na elke browserflow gecontroleerd.
- **Capaciteit.** Een zone wordt deterministisch gekozen, de belasting telt
  gelijktijdig aanwezige gasten, en boeken gaat exact tot de grens. Overboeken
  raakt alleen de zone, nooit een tafel.
- **Bedragen en tijden.** Het no-showbedrag is exact `noShowFee × pax`.
  Uitchecken gebeurt exact op de gekozen termijn.
- **Aanbiedingen.** De editor is de enige bron. Samenvatting en teller worden
  afgeleid.
- **Audit en undo.** Er is één auditvorm en één regel per actie. Undo loopt
  door de engine.

Hieronder volgt het overzicht van ronde 8, voor de volledigheid.

---

# Ronde 8

Per onderdeel: het oorspronkelijke probleem, de oorzaak, wat ik heb gedaan,
welke functies het raakt, en welke test het bewijst.

---

## 1. Stabiele identiteit

**Probleem.** Tafels en combinaties werden op hun zichtbare naam gekoppeld.

**Oorzaak.** `seatsOf(r)` zocht met `comboByName(r.tbl)` en viel anders terug
op `r.tbl` als tafelnaam. Hernoemen maakte reserveringen los van hun tafel.

**Oplossing.** Onveranderlijke ids voor zones, tafels, combinaties, gasten,
reserveringen, kenmerken en medewerkers. Reserveringen dragen `seatId`,
combinaties `tableIds`. `migreerNaarIds()` zet bestaande data om bij het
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

**Reproductie.** Een tafel hernoemen naar `Chef's table` en dan klikken gaf
`Failed to execute 'click': missing ) after argument list`. De bediening brak.
Bij 13 plekken.

**Oplossing.** Waarden staan in `data-*` attributen en worden door één
gedelegeerde handler uitgelezen. Kenmerken werken nu op `id` in plaats van op
naam.

**Functies.** `DATA_ACTIES`, de delegerende click-listener, `resTagToggle`,
`guestTagToggle`, `comboAdd`, `comboDrop`, `addComboWith`, `simToast`.

**Test.** `t_ids.py` met zeven invoeren: apostrof, dubbele quotes, `<script>`,
`onclick=`, `javascript:`, Unicode, 300 tekens. Geen enkele breekt de pagina
of voert code uit. Hernieuwde scan: **0 interpolatiepunten** (was 13).

---

## 3. Referentiële integriteit

**Probleem.** Verwijderen kon verweesde verwijzingen achterlaten.

**Oplossing.** Een tafel met reserveringen wordt **gearchiveerd** in plaats van
gewist en verdwijnt uit `suggestSeats`. Een tafel in een combinatie, een
combinatie met reserveringen en een zone met reserveringen zijn niet
verwijderbaar. Dubbele actieve tafelnamen binnen een zone worden geweigerd,
net als dubbele combinatienamen.

**Functies.** `tafelInGebruik`, `comboInGebruik`, `zoneInGebruik`,
`archiveerTafel`, `herstelTafel`, `naamVrijInZone`, `comboNaamVrij`,
`dropTable`, `dropZone`, `dropCombo`, `tblSet`, `comboSet`.

**Test.** `t_ids.py`. **7 scenario's, alle geslaagd.**

---

## 4. Instellingen met werkelijk gedrag

**Probleem.** Van de achttien onderzochte instellingen hadden er acht nul
verwijzingen in de code; de rest had er hoogstens drie.

**Oplossing per instelling.** Zie `COVERAGE-MATRIX.md`. Kort:

- **Niet automatisch aanbevelen** — `suggestSeats` slaat de tafel over;
  handmatig kiezen blijft toegestaan.
- **Overboeken** — `zoneCapaciteit()` geeft 15% extra ruimte, uitsluitend voor
  boekingen zonder tafel. Fysieke tafels blijven hard geblokkeerd.
- **Automatische tafeltoewijzing** — uit betekent: capaciteit reserveren,
  geen tafel claimen, en in de lijst "nog toe te wijzen".
- **Automatisch uitchecken** — `autoUitchecken(nu)` zet gezeten reserveringen
  na eindtijd plus tien minuten op vertrokken. Los aanroepbaar, dus testbaar
  zonder te wachten.
- **Verhoogd risico** — deterministische regel op drie factoren, met de
  redenen zichtbaar voor de gast.
- **Boekingsaanvragen** — grote groepen komen binnen als `aanv` in plaats van
  te worden geweigerd.
- **Aanbieding verplicht** — bevestigen wordt geblokkeerd tot er een geldig
  arrangement is gekozen.
- **Extra opmerkingen en marketing** — velden verschijnen alleen bij de
  instelling en worden opgeslagen.
- **Wachtlijst en walk-ins** — uit blokkeert ook de directe functieaanroep.
- **No-showtarief** — bedrag wordt bij no-show vastgelegd en gelogd.
- **Widget-nudging** — wijst op een rustiger slot op basis van `arrivalsAt`.

Vier instellingen zijn **niet** geïmplementeerd en dragen nu een zichtbaar
label: schermbeveiliging, terugkerende reserveringen, wachttijd communiceren
en sms bij vrijkomende tafel.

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
medewerker-id, naam, datum en tijd. Telefoon en e-mail worden gemaskeerd. Undo
krijgt `soort: 'undo'`. Limiet van 40 naar 400.

**Functies.** `logAudit`, `maskeer`, `tekstBewerk`, `tekstCommit`,
`tekstAfronden`, `resSet`, `closeSlide`.

**Test.** `t_audit.py` — negentien aanslagen geven één regel
(`Naam gewijzigd | Willems → Lange testnaam hier`). **6/6.**

---

## 6. Rapportage

**Probleem.** Cijfers waren niet gedefinieerd en deels onjuist.

**Oplossing.** Elke noemer staat expliciet in de code en in de interface:

- gekomen gasten tellen alleen bezoekstatus aangekomen, gezeten of klaar;
- no-show wordt gedeeld door **afgeronde** boekingen, niet door alles;
- geannuleerd wordt gedeeld door alle gemaakte boekingen;
- zittijd komt uit `seatedAt`/`leftAt` waar beschikbaar, anders heet het een
  schatting;
- bezetting heet "geplande bezetting";
- table turns per gebruikte tafel per dienst;
- herhaalbezoek op gast-id;
- de vaste conclusies zijn vervangen door berekende.

**Test.** `t_rap.py` met zeven handmatig narekenbare boekingen: 11 gasten,
no-show 1 van 5 = 20%, zittijd 90 min gemeten, herhaalbezoek 50% over 2
gasten. **11/12** — zie het testrapport voor de ene mislukking.

---

## 7. Aanbiedingen

**Probleem.** Een vrij tekstveld (`when`) was de enige bron voor geldigheid.

**Oplossing.** Echt model met `dagen`, `from`, `to`, `minPax`, `maxPax`,
`van`, `tot` en `verplicht`. `geldigeAanbiedingen(iso, m, pax)` filtert op
datum, tijdvenster, weekdag, groepsgrootte en looptijd. De widget toont alleen
wat werkelijk geldt, en bij meerdere geldige aanbiedingen krijgt de gast de
keuze in plaats van altijd de eerste.

**Test.** `t_inst.py` — juiste dag en tijd, buiten het venster, verkeerde dag,
groepsgrootte buiten bereik, uitgeschakelde aanbieding. **5/5.**

---

## 8. Uploadvalidatie

**Oplossing.** `keurBestand()` controleert extensie, MIME-type, grootte
(maximaal 10 MB) en lege bestanden. `menuPubliceerbaar()` blokkeert publiceren
zonder geldig bestand of naam. Het menu krijgt een interne `fileId`; de
aangeleverde naam is alleen een label. De melding zegt dat het bestand alleen
in de browsersessie bestaat.

**Test.** Zes bestandsgevallen inclusief apostrof en Unicode in de naam, plus
drie publicatiegevallen. **9/9.**

---

## 9. Gastidentiteit

**Oplossing.** `zoekGasten()` matcht op genormaliseerd e-mailadres of
telefoonnummer, nooit op naam. Eén treffer koppelt; meerdere treffers laten de
keuze aan de medewerker; geen treffer maakt een nieuw profiel. De naam op een
reservering wijzigen laat het gastprofiel ongemoeid.

**Test.** Twee gasten met dezelfde naam blijven gescheiden. **6/6.**

---

## 10. Eerlijke simulaties

**Oplossing.** Meldingen die deden alsof er iets verstuurd of gepubliceerd
was, dragen nu consequent het woord **simulatie**: e-mail, sms, reviewreactie,
menu publiceren, bestand openen, pincode mailen, testbericht.
