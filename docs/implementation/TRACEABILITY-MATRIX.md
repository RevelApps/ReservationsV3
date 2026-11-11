# Traceability

Every feature from specification to merge. If a rule disappears during
implementation, it is visible here.

## The chain per feature

```
Feature ID → requirement → architecture (+ ADR) → data model → API → build block
          → GitHub issue → branch → commits → Pull Request → tests
          → Codex review → approval → merge commit → release
```

No orphan features (without a block), no orphan tests (without a feature), no
undefined blocks. The validator checks this automatically.

The last columns are filled in **during the build**: the builder updates the
row in the same PR that delivers the block. A feature without an issue and PR
reference after its block is finished is a review finding (MAJOR).

| Column | Filled in when | By whom |
|---|---|---|
| Feature ID through Build block | now (specification) | architect |
| GitHub issue | at the start of the block | implementation owner |
| Pull Request | when the PR opens | implementation owner |
| Tests | at delivery | implementation owner |
| Codex review | at `REVIEW STATUS: PASS` | automated loop |
| Approval and merge commit | at approval and merge | implementation owner |

Running record: `TRACEABILITY-RUNTIME.md`.

## Specification side

| Feature | Product decision (§) | Domain entity | API | UI | Permission | Security control | Block | Test (prototype → production) | Acceptance criterion |
|---|---|---|---|---|---|---|---|---|---|
| RES-001 | §4, §8 | Reservation | `POST /reservations` | Reservations → new | `reservation.create` | scope, validation, idempotency | B15/B17 | `acc`, `t_capaciteit` → contract + E2E | a booking above the service limit is refused with `service-cap` |
| RES-002 | §2, §4 | Reservation, Guest, CapacityHold | `POST /public/book/:slug/reservations` | Public booking page | public | rate limiting, adaptive captcha (decision B10) | B15/B37 | `e2e_instellingen`, `t_widget8` → E2E | a double click produces exactly one reservation |
| RES-003 | §4, §6 | Reservation | `PATCH /reservations/:id` | Editor | `reservation.modify` | optimistic locking | B17 | `t_capaciteit`, `acc` → contract | a refused change leaves the reservation byte-identical |
| RES-004 | §4 | Reservation | `POST /…/cancel` | Editor | `reservation.cancel` | idempotency | B17 | `t_dienstid` §I → contract | capaciteit is direct weer vrij |
| RES-005 | §4 | Reservation | `PATCH` | Editor | `reservation.cancel` | audit with the basis recorded | B17 | `e2e_flows` §9 → E2E | amount = fee × pax, recorded in the audit |
| RES-006 | §6 | Reservation | `POST /…/visit` | Editor, matrix | `reservation.service` | — | B13/B17 | `acc`, `tregr` → E2E | reverting is refused when the table is occupied |
| RES-007 | §5 | Reservation | job | — | system | idempotente job | B09/B22 | `t_middernacht` → integration | precies één statuswijziging en één auditregel |
| RES-008 | §4 | Reservation | `POST /reservations` | Walk-in | `reservation.create`, `table.assign` | scope | B18 | `e2e_instellingen` §4 → E2E | a walk-in occupies a table immediately |
| RES-009 | — | WaitlistEntry | `/waitlist/*` | Waitlist | `reservation.create` | — | B17 | `acc` §20/21 → E2E | an offer revalidates the table |
| RES-010 | — | Reservation | `GET /reservations` | Filters | `reservation.read` | scope | B16 | `acc` → E2E | filters tonen alleen eigen locatie |
| RES-011 | §5 | Reservation | `GET /reservations` | Dagweergave | `reservation.read` | — | B16 | `tfase7` → E2E | slepen respecteert capaciteit |
| RES-012 | §1, §5 | Service, Reservation | `GET /operational-day` | Service view | `reservation.read` | — | B09/B16 | `e2e_dienst`, `e2e_dienstid` → E2E | aankomst na middernacht staat in dezelfde dienst |
| RES-013 | §10 | Reservation (token) | `/manage/:token` | Guest manage page | token | hashed token, TTL, rate limit | B15/B37 | `e2e_annuleren` → contract | cancelling exactly at the deadline works, one minute later it does not |
| RES-014 | §2 | Reservation | `POST /reservations` | Widget | public | — | B15 | `e2e_instellingen` §1 → E2E | grote groep komt binnen als aanvraag met zone |
| CAP-001 | §4 | Service, Reservation | server-side | Arrival settings | `capacity.modify` | override geauditeerd | B12 | `t_dienstid`, `t_ronde13` §4 → unit | beide kanalen zien dezelfde telling |
| CAP-002 | §4 | Zone | server-side | Zone-instellingen | `capacity.modify` | — | B12 | `t_capaciteit` → unit | gemengde boekingen tellen samen |
| CAP-003 | §4 | Table | server-side | Tafelkeuze | — | exclusion constraint | B12/B10 | `t_capaciteit` → integration | dubbele bezetting onmogelijk, ook bij race |
| CAP-004 | §4 | Zone | `PATCH /zones/:id` | Floor | `capacity.modify` | validation 0–30 | B12 | `e2e_overboeken` → unit | the margin applies only without a table |
| CAP-005 | §4 | ArrivalWindow | `PATCH /services` | Arrival settings | `capacity.modify` | — | B12 | `t_inst` → unit | pacing refuses above the window |
| CAP-006 | §8 | — | `GET /availability` | Widget, host stand | public | caching, rate limit | B14 | `e2e_kalender` → contract | every date within the horizon is reachable |
| CAP-007 | §4 | AuditEvent | `POST /reservations` | Override prompt | `reservation.overbook` | reason mandatory | B12/B07 | `t_inst`, `e2e_ronde13` → contract | an override without permission is refused |
| SVC-001..003 | §1, §2, §3 | Service, ChannelPolicy | `PUT /services/:id` | Opening hours | `settings.modify` | mode validation | B09 | `t_ronde13` §1 → unit | a channel window does not create a second service |
| SVC-004 | §2 | ServiceException | `POST /service-exceptions` | Availability | `settings.modify` | — | B09 | `t_ronde13` §2 → unit | an exception beats the week policy |
| SVC-005 | §5 | — | `GET /operational-day` | everywhere | — | — | B09 | `t_middernacht` → unit | businessDate follows the service |
| SVC-006 | §7 | Service | `PUT /services/:id` | Diensteditor | `settings.modify` | — | B09 | `t_ronde13` §7 → integration | gearchiveerde dienst deelt nog in |
| SVC-007 | §4 | StayRule | `PUT /settings/stay` | Stay duration | `settings.modify` | — | B09 | `t_inst` → unit | omdektijd telt mee in bezetting |
| TABLE-001..003 | §7, §10 | Zone, Table, Combination | CRUD | Tables & zones | `settings.modify` | scope | B10 | `e2e_combinaties` → E2E | archiveren behoudt historie |
| TABLE-004/005 | §4 | Reservation | `PATCH /reservations/:id` | Assignment panel | `table.assign` | atomic | B18 | `e2e_toewijzen` → E2E | assigning costs no extra capacity |
| TABLE-006 | — | Zone, Table | `GET /floor` | Floor overview | `reservation.read` | — | B10 | `acc` → E2E | the status per table matches the reservations |
| GUEST-001..004 | §10 | Guest | CRUD `/guests` | Guests | `guest.*` | privacy, export audited | B08 | `t_ids`, `acc` → integration | matching on email/phone, never on name |
| SET-001..007 | diverse | Setting, Offer, Template | CRUD | Settings | `settings.modify` | validatie | B22 | `t_inst`, `t_aanbod` → E2E | elke zichtbare instelling verandert gedrag |
| REP-001..004 | §4 | — | `GET /reports/*` | Reporting | `report.read` | scope | B21 | `t_rap` → contract | cancelled does not count |
| AUTH-001..008 | — | User, Session, LoginToken | `/auth/*` | Login | — | `docs/security/AUTHENTICATION.md`, `docs/security/SECURITY-PLAN.md` | B05/B06 | new | gebruikt token faalt bij reuse |
| HQ-001..005 | — | Organisation, Location, ConfigOverride | `/orgs/*` | HQ | `location.manage` | isolatie | B04/B22 | new | override zichtbaar en terugdraaibaar |
| IMPORT-001..010 | — | ImportJob, ImportRecord | `/imports/*` | Data Import | `import.execute` | upload, dry run, rollback | B25 | new | dry run wijzigt niets |
| AUDIT-001..003 | §6 | AuditEvent | `GET /audit` | History | `audit.read` | append-only | B07 | `t_audit` → integration | an audit row cannot be mutated by the app |
| AIMIG-001..004 | — (new) | ImportJob, ImportSource, ImportMapping | `/imports/*` | Data Import | `import.execute` | AI output validated, PII masked, prompt injection (T17) | B23 | new: unit per format, schema validation of model output | an unknown target field is rejected |
| AIMIG-005..007 | — | EntityResolutionCandidate, Provenance | `/imports/:id/resolve` | Import → review | `import.execute`, `guest.merge` | no automatic merge below the threshold (T19) | B24 | new: resolution tests with fixtures | name similarity alone never leads to an automatic merge |
| AIMIG-008..013 | — | ImportRecord, AuditEvent | `/imports/:id/*` | Import → preview, commit | `import.execute` | dry run touches nothing; rollback; tenant scope | B24/B25 | new: dry-run and rollback tests | the same file twice warns, no duplicate data |
| AIMIG-014 | — | ImportMapping (origin=adapter) | `/imports/:id/map` | Data Import | `import.execute` | the same validation as the generic route | B25 (optioneel) | new: adapter tests per platform, plus a regression test that the generic route keeps working | an adapter replaces only the mapping step |
| OPT-001 | §4 | Table, Zone, Service | internalal | — | internalal | no AI in the validity decision (24-) | B11 | `t_capaciteit` → unit | the engine never returns an assignment validation would refuse |
| OPT-002..004 | §4 | TableAssignment, OptimizerConfig | `/assignments/*` | Floor overview | `table.assign` | deterministic, reproducible | B19 | new: scoring and planning tests | the same input + version gives the same plan |
| OPT-005..008 | §4, §6 | OptimizerDecision | `/assignments/recommendations` | Aanbevelingen | `table.assign` | no automatic change that affects the guest | B20 | new: E2E advice versus automatic | a locked assignment is never moved |
| OPT-009..011 | — | OptimizerDecision, OptimizerConfig | `/optimizer/*` | Settings, rapportage | `optimizer.configure`, `report.read` | tenant scope on models and logs | B20, B21 | new: decision-log completeness | every decision is traceable to its components |
| OPT-012 | §4 | TableBlock | `/table-blocks` | Tables & zones | `settings.modify` | — | B11 | new | a blocked table drops out of the solutions, the reservation stays |
| PRED-001..005 | §4 | Prediction | `/predictions/*` | Duurindicatie | `prediction.read` | advisory only; never overrides a confirmed booking | B21 | new: calibration tests | a no-show score never automatically changes a confirmed reservation |
| CAP-008 | §4 | Reservation | server-side | — | — | — | B12 | `t_capaciteit` → unit | capacity is correct without final tables |
| TABLE-007..009 | §4, §7 | Table, TableBlock | `/tables`, `/table-blocks` | Floor overview | `table.assign`, `settings.modify` | — | B11 | new | accessibility acts as a hard requirement |
| SYS-001..003 | — | Notification, JobRun | internalal | — | system | webhook-signature | B22/B26 | new | dubbele webhook = één update |
