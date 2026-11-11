# Onafhankelijke zoekcontrole

Gegenereerd door `tests/scan.py`. Niet met de hand bewerken.

| Uitslag | Controle | Detail |
|---|---|---|
| OK | 1. geen oude dubbele instellingsvelden buiten de migratietabel | 0 voorkomens |
| OK | 1b. seed bevat geen oude velden |  |
| OK | 2. nergens 'tbl' als identiteit (alleen de eenmalige migratie) | 0 voorkomens |
| OK | 2b. geen opzoeken op naam (comboByName/tableByName) in runtimepaden | 0 voorkomens |
| OK | 2c. seatIdByName alleen in migreerRes | [(1736, 'if (!r.seatId && r.tbl) r.seatId = seatIdByName(r.tbl);')] |
| OK | 2d. combinaties zonder namenspiegel (.tables) |  |
| OK | 3. createReservation dwingt seatId óf geldige zone af |  |
| OK | 3b. runtime: elke reservering heeft een geldig seatId of een geldige zone | 0 ongeldig |
| OK | 3c. runtime: geen enkel reserveringsobject draagt nog 'tbl' | 0 |
| OK | 3d. runtime: geen legacyvelden op combinaties of zones (zone, tables, overbook) | 0 |
| OK | 3e. runtime: elke zone heeft een geldige overbookPct (0–30) | 0 ongeldig |
| OK | 2e. combo.zone / c.zone / combo.tables / c.tables alleen in migreerCombo() | 0 voorkomens |
| OK | 2f. dienstvensters alleen via dienstInterval()/dienstOp() | 0 voorkomens |
| OK | 2g. overboeken alleen via zone.overbookPct (geen vaste 15%, geen boolean) | 0 voorkomens |
| OK | 5b. geen testconstructies die altijd slagen (or True, vaste True, if False) | 0 voorkomens |
| OK | 2h. validatie toetst zonecapaciteit ook met tafel of combinatie (zoneRuimte) |  |
| OK | 2i. datumkeuze: geen vaste grens van 60 dagen; kalender tot rules.horizon |  |
| OK | 2j. servicesFor() zonder kanaal geeft de operationele dienst (envelop van de kanalen) |  |
| OK | 2k. serviceCap() telt gedeeld: dezelfde toewijzingsregel, zonder kanaal |  |
| OK | 2m. dienstSleutel gebruikt de stabiele dienst-id |  |
| OK | 2l. dienstenRond() sorteert vast (begintijd, eindtijd, naam) |  |
| OK | 4. auditregels ontstaan alleen in logAudit() | [(1622, 'r.log.push({')] |
| OK | 5. geen vaste paden in tests | 0 voorkomens |
| OK | 6. elk genoemd testbestand is meegeleverd | 40 genoemd, alle aanwezig |
| OK | 7. geen melding die een externe actie suggereert zonder 'simulatie' | 0 voorkomens |
| OK | 8. geen gebruikersinvoer geïnterpoleerd in inline JavaScript | alleen ids, getallen en vaste sleutels |
| OK | 8b. geen knoppen die alleen een melding tonen in plaats van iets te doen | 0 voorkomens |
| OK | 8c. elk label 'niet geïmplementeerd/gesimuleerd' hangt aan een bestaande rij | 3 labels |
| OK | 9. elke zichtbare instelling wordt ergens gelezen (of is expliciet gelabeld) |  |
| OK | 10. elk instellingsveld heeft een zichtbare bediening (of is expliciet informatief) |  |

Informatieve velden zonder eigen gedrag, met reden:

- `smsPrice` — tarief in de kostenraming, vaste prijs
- `recurring` — zichtbaar gelabeld als niet geïmplementeerd
- `screensaver` — zichtbaar gelabeld als niet geïmplementeerd
