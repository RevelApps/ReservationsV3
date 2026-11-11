# Traceability

Version 2.0 (2026-11-11). Every feature from rule to test. If a rule
disappears during implementation, it shows here.

```
Feature → rule (product decisions, FEAT file) → block → pull request → test → merge
```

- **Where a feature is built** (UI, API, module, tables, permission, block):
  `../product/FEATURE-MATRIX.md`. It is not repeated here.
- **This table** names, per feature, the rule it comes from, the security
  control that must hold, the prototype test that becomes a production test,
  and **the acceptance criterion that a passing test must prove**. Block B26
  requires a passing test for every row.
- **During the build** the block's pull request fills in
  `TRACEABILITY-RUNTIME.md`. A finished block whose features have no test
  reference there is a review finding (MAJOR).

§ numbers refer to `../product/PRODUCT-DECISIONS.md`.

## Baseline features

| Feature | Rule | Security control | Test (prototype → production) | Acceptance criterion to prove |
|---|---|---|---|---|
| RES-001 | §4, §8 | scope, validation, idempotency | `acc`, `t_capaciteit` → contract, E2E | a booking above the service limit is refused with `service-cap`; with a valid override it is accepted and audited |
| RES-002 | §2, §4 | rate limiting, adaptive captcha (decision B10) | `e2e_instellingen`, `t_widget8` → E2E | a double click produces exactly one reservation |
| RES-003 | §4, §6 | optimistic locking | `t_capaciteit`, `acc` → contract | a refused change leaves the reservation unchanged |
| RES-004 | §4 | idempotency | `t_dienstid` § I → contract | capacity is free again immediately |
| RES-005 | §4 | audit with the basis recorded | `e2e_flows` § 9 → E2E | the amount is fee × party size, recorded in the audit |
| RES-006 | §6, §11 | `reservation.service` enforced by the server | `acc`, `tregr` → E2E | reverting a visit status is refused when the table is occupied |
| RES-007 | §5 | idempotent job | `t_middernacht` → integration | exactly one status change and one audit row, also across midnight |
| RES-008 | §4 | scope | `e2e_instellingen` § 4 → E2E | a walk-in occupies a table immediately |
| RES-009 | — | scope | `acc` § 20–21 → E2E | offering a table re-validates it |
| RES-010 | — | scope | `acc` → E2E | search and filters show only the user's own location |
| RES-011 | §5 | — | `tfase7` → E2E | dragging in the time matrix respects capacity |
| RES-012 | §1, §5 | — | `e2e_dienst`, `e2e_dienstid` → E2E | an arrival after midnight appears in the same service |
| RES-013 | §10 | hashed token, expiry, rate limit | `e2e_annuleren` → contract | cancelling exactly at the deadline works; one minute later it does not |
| RES-014 | §2, §11 | — | `e2e_instellingen` § 1 → E2E | a party above the online maximum arrives as a request with a zone and no table |
| CAP-001 | §4 | override audited | `t_dienstid`, `t_ronde13` § 4 → unit | both channels see the same count |
| CAP-002 | §4 | — | `t_capaciteit` → unit | bookings with and without a table count together |
| CAP-003 | §4 | exclusion constraint | `t_capaciteit` → integration | double occupancy is impossible, even under a race |
| CAP-004 | §4 | validation 0–30 | `e2e_overboeken` → unit | the margin applies only to bookings without a table |
| CAP-005 | §4 | — | `t_inst` → unit | pacing refuses arrivals above the window's limit |
| CAP-006 | §8 | caching never authoritative, rate limit | `e2e_kalender` → contract | every date within the horizon is reachable |
| CAP-007 | §4 | reason mandatory | `t_inst`, `e2e_ronde13` → contract | an override without permission is refused |
| CAP-008 | §4 | — | `t_capaciteit` → unit | capacity is correct without final tables |
| SVC-001 to SVC-003 | §1–§3 | mode validation | `t_ronde13` § 1 → unit | a channel window does not create a second service |
| SVC-004 | §2 | — | `t_ronde13` § 2 → unit | a date exception beats the week policy |
| SVC-005 | §5 | — | `t_middernacht` → unit | the business date follows the service |
| SVC-006 | §7 | — | `t_ronde13` § 7 → integration | an archived service still classifies its reservations |
| SVC-007 | §4 | — | `t_inst` → unit | turn time counts toward occupancy |
| TABLE-001 to TABLE-003 | §7, §10 | scope | `e2e_combinaties` → E2E | archiving keeps the history |
| TABLE-004, TABLE-005 | §4 | atomic with the capacity check | `e2e_toewijzen` → E2E | assigning costs no extra capacity |
| TABLE-006 | — | scope | `acc` → E2E | the status per table matches the reservations |
| TABLE-007 to TABLE-009 | §4, §7 | — | new | accessibility acts as a hard requirement |
| GUEST-001 to GUEST-004 | §10 | privacy; export audited | `t_ids`, `acc` → integration | matching uses email or phone, never the name alone |
| SET-001 to SET-007 | various | validation | `t_inst`, `t_aanbod` → E2E | every visible setting changes behaviour |
| REP-001 to REP-004 | §4 | scope | `t_rap` → contract | a cancelled reservation does not count |
| AUTH-001 to AUTH-010 | ADR 0013 | `../security/AUTHENTICATION.md` | new | unknown account and wrong password answer identically; a used reset link fails |
| HQ-001 to HQ-005 | §9 | isolation | new | an override is visible and can be reverted |
| IMPORT-001 to IMPORT-009 | — | upload limits, dry run, rollback | new | a dry run changes nothing |
| AUDIT-001 to AUDIT-003 | §6 | append-only | `t_audit` → integration | the application cannot change an audit row |
| AIMIG-001 to AIMIG-004 | — | AI output validated, identifiers masked, prompt injection | new | an unknown target field is rejected |
| AIMIG-005 to AIMIG-007 | — | no automatic merge | new | name similarity alone never merges |
| AIMIG-008 to AIMIG-013 | — | dry run touches nothing; rollback; scope | new | the same file twice warns; no duplicate data |
| OPT-001 | §4 | no AI in the validity decision | `t_capaciteit` → unit | the engine never returns an assignment validation would refuse |
| OPT-002 to OPT-004 | §4 | deterministic | new | the same input and version give the same plan |
| OPT-005 to OPT-008 | §4, §11 | advice only (decision B11) | new | nothing changes without a staff action; a locked assignment never moves |
| OPT-009 to OPT-011 | — | scope on models and logs | new | every decision is traceable to its components |
| OPT-012 | §4 | — | new | a blocked table leaves the solutions; its reservation stays, shown as a conflict |
| PRED-001 to PRED-005 | §4 | advisory only | new | a no-show score never changes a confirmed reservation |
| SYS-001 to SYS-003 | §11 | webhook signature | new | a notification failure never touches a reservation; a duplicate webhook gives one update |

## Features added in version 2.0

| Feature | Rule | Security control | Test | Acceptance criterion to prove |
|---|---|---|---|---|
| ONB-001 to ONB-008 | FEAT-002, decisions B4, B5, B9 | captcha, rate limits; deletion only with approval | `t_site` (demo) → E2E, clock-controlled | after the grace period every staff mutation is refused and public booking is closed |
| ADM-001 to ADM-003 | decisions B4, B6, T9 | step-up and audit on every action | new | only `platform_admin` converts a trial |
| RES-015 | FEAT-003, decision B13 | — | `e2e_klantwensen` (demo) → E2E | the confirmation email shows the type's name, never its colour |
| RES-016 | FEAT-004 | — | `e2e_klantwensen` (demo) → E2E | the paperclip shows exactly when there is a remark, an attachment or invoice details |
| RES-017 | FEAT-005, decisions B13, T12 | quarantine, fail-closed scan, short-lived links | `e2e_klantwensen` (demo) → integration | no file is downloadable before a clean scan |
| RES-018 | FEAT-006 | HQ access follows reservation access | `e2e_klantwensen` (demo) → E2E | no invoice is generated or sent |
| CAP-009 | decision T11 | — | new, concurrency | two holds never claim the same last capacity; an expired hold returns `HOLD_EXPIRED` |
| HQ-006, HQ-007 | decision B8 | `reservation.group_manage`, audited | new | an HQ user acts on every location of its own organisation and none of another |
| EXP-001 | FEAT-007, decision B14 | caps under concurrency (ADR 0008) | `e2e_experiences`, `t_experiences` (demo) → integration | two guests for the last cap unit: exactly one agreement |
| POS-001 | FEAT-008, decisions B16, T9 | per-connection authentication; replay-safe | `e2e_pos`, `t_pos` (demo) → integration | a replayed event creates no second walk-in; nothing is written to a POS |
| GGL-001 | FEAT-009 phase 1 | server refuses bookings while paused | `e2e_google`, `t_google` (demo) → E2E | a booking via `?ref=google` is stored with source detail `google` |
| EXT-001 to EXT-003 | decision B6, ADR 0015 | admin-verified links; encrypted credentials | new, against a simulated API | an unverified link is never synchronised |
| SYS-004 | decisions B7, T17 | — | new | every screen exists in Dutch and English; a guest who booked in English gets English messages |
| SYS-005 | decision B18 | — | new | the monthly SMS report equals the provider-reported segments |

Features **not built** in V1 (no row needed): HQ-008 (unresolved, DR-01),
POS-002 and GGL-003 (deferred), GGL-002 (pending Google), AIMIG-014 and
IMPORT-010 (deferred, decision B15).

"Demo" tests live in the reference demo of the delivery package
(`reference-demo/`), not in this repository.
