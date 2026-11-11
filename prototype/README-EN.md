# Reading the prototype — English guide

The prototype in this folder is **reference material**: it shows the approved
behaviour of the reservation screens. It is not production code, and it stays
in Dutch on purpose (decision T17).

## What it is

- `guestit-reservations-round13.html` — one self-contained HTML file. Open it
  by double-clicking; no build and no server.
- Frozen at "round 13" (September 2026). Its 1,230 automated checks passed in
  the last recorded run (2026-09-23, `docs/TEST-REPORT.md`).
- It proves behaviour: services and channel windows, capacity, tables and
  combinations, the reservation workflow, the booking widget, settings,
  midnight services, archiving, conflict codes.

## What it is not

- **No backend.** Nothing is stored on a server, there is no concurrency and no
  real authorization; permissions exist only in the screen.
- **Simulated:** email, SMS, payments, publishing, integrations and the guest
  manage link. Daylight-saving behaviour is not simulated.
- **Tested in Chromium only** — not Safari, Firefox or physical devices.
- **Not a model for sign-in.** Production uses email, password and a personal
  PIN (decision B1).

The **reference demo** in the delivery package (`reference-demo/`) is a later
copy of this prototype with the screens of FEAT-003 to FEAT-009 added and a
simulated sign-in in front. It is a demonstration for people, not a
specification: where it differs from the feature specifications, the
specifications win.

## Running its tests

```bash
pip install playwright
playwright install chromium
cd prototype/tests
python3 alles.py                      # all suites ("alles" = everything)
python3 alles.py --alleen=t_ronde13   # one suite ("alleen" = only)
```

One change was made to the suite in version 2.0: the package check
(`tests/controleer_pakket.py`) now expects `../FINAL-HANDOVER.md` instead of the
archived `../FINAL-HANDOVER-REPORT.md` (register DEF-008). No behaviour check
and no Dutch text was changed.

The latest results, including a re-run on 2026-11-11, are summarised in English
in `../docs/testing/PROTOTYPE-TEST-REPORT.md`.

## Where the prototype's own documents went

`PROTOTYPE-START-HERE.md` (Dutch) refers to documents that now live, in
English and updated, in the main documentation:

| Prototype reference | Now |
|---|---|
| `docs/PRODUCT-DECISIONS.md` | `../docs/product/PRODUCT-DECISIONS.md` |
| `docs/KNOWN-LIMITATIONS.md` | `../docs/implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md` |
| `docs/API-CONTRACT.md`, `docs/PRODUCTION-CONTRACT.md` | `../docs/api/API-CONTRACT.md` |
| `docs/DOMAIN-MODEL.md` | `../docs/database/DATA-MODEL.md` |
| `docs/TRACEABILITY.md` | `../docs/implementation/TRACEABILITY-MATRIX.md` |
| `docs/MIGRATION-PLAN.md` ("connecting to the existing backend") | obsolete: Guestit Reservations is a new, standalone application (ADR 0013); start at `../docs/implementation/BUILD-PLAN.md` |
| `original/` (round 12) | `../archive/prototype-round12/` |

## Why it is not translated

A mechanical translation was tried in version 1.0 and rejected: the 1,230
checks assert on exact Dutch texts, and identifiers in the code collide when
translated. Decision T17 settled it: the prototype stays as it is, and the
production application is built with Dutch and English language files from the
first screen (block B16).

## Dutch terms you will meet

| Dutch | English |
|---|---|
| reservering · gast · groep | reservation · guest · party |
| dienst · weekdienst · dienstcapaciteit | service · weekly service · service limit |
| kanaal · balie · widget | channel · counter (host stand, phone) · online booking widget |
| zone · tafel · combinatie · blokkade | zone (area) · table · table combination · block |
| toewijzen · nog toe te wijzen · voorstel | assign · to be assigned · suggestion |
| overboeken · overboekmarge | overbooking · overbooking margin |
| verblijfsduur · omdektijd | stay duration · turn time |
| aankomst · gearriveerd · geplaatst · vertrokken | arrival · arrived · seated · finished |
| bevestigd · aanvraag · geannuleerd · no-show | confirmed · request · cancelled · no-show |
| uitchecken · inloop · wachtlijst | check out · walk-in · waitlist |
| aanbieding · aanbod · aanbetaling | offer · offers · deposit |
| annuleren · termijn | cancel · deadline (cancellation window) |
| instellingen · openingstijden · uitzondering | settings · opening hours · exception |
| middernacht · daggrens · datumwissel | midnight · day boundary · date change |
| kenmerken · fasen · rapportage | attributes · phases · reporting |
| locatie · vestiging · hoofdkantoor | location · branch · HQ |
| controle · geslaagd · mislukt · overgeslagen | check · passed · failed · skipped |
| ronde · uitslag | round · result |

## Test suites in plain English

| Suite | What it checks |
|---|---|
| `e2e_instellingen` | every setting on and off through the interface |
| `e2e_aanbod`, `t_aanbod` | offers: editor, widget effect, engine rules |
| `e2e_flows` | no-show, check-out, changing tables, renaming, capacity, double click, deposit |
| `e2e_apparaten` | phone, tablet (touch), desktop, keyboard |
| `e2e_combinaties` | table combinations |
| `e2e_middernacht`, `t_middernacht` | services past midnight |
| `e2e_toewijzen` | the "to be assigned" list and table assignment |
| `e2e_overboeken` | overbooking margin per zone |
| `e2e_annuleren` | guest self-cancellation, exactly at the deadline |
| `e2e_capaciteit`, `t_capaciteit` | zone and table capacity with mixed bookings |
| `e2e_kalender` | the booking calendar up to the horizon |
| `e2e_dienst`, `e2e_diensten`, `e2e_dienstid`, `t_diensten`, `t_dienstid` | the service view, channel windows, service identity |
| `e2e_ronde13`, `t_ronde13` | round-13 rules: channel policy, precedence, business date, conflict codes, archiving, idempotency |
| `tfase1`–`tfase7` | date picker, focus, accessible names, keyboard, rich text, flows per screen size |
| `klem`, `a11y` | header layout at 14 widths; buttons without a name or type |
| `t_ids`, `t_audit`, `t_rap`, `t_inst`, `t_widget8` | ids and integrity, audit, reports, settings, widget settings |
| `acc`, `tregr`, `t_ronde9` | acceptance scenarios, regression conditions, round-9 migrations |
| `t_prestatie` | performance at 100, 500 and 1,000 reservations |
| `check`, `controleer_pakket`, `scan` | script syntax, package completeness, a pattern scan |

How these suites become production tests: `../docs/testing/TEST-STRATEGY.md`.
