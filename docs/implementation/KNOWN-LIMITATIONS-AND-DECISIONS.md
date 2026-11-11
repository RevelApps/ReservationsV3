# Known limitations and open decisions

Version 2.0 (2026-11-11). The thirteen open product decisions of version 1.0
(D1–D13) were answered on 2026-11-11; where each answer went is listed in
`../decisions/DECISION-REGISTER.md` § 3. Everything still open lives in that
register (DR-01 onwards), not here.

## Limits of the prototype (the specification source)

The prototype proves behaviour, not production. The full list is in
`../../prototype/docs/FINAL-STATUS.md`; the essentials:

- No backend: no storage, no concurrent use, no real authorization.
  Permissions in the prototype are UI-level only.
- Simulated: email, SMS, payments, publishing, integrations, exports and the
  guest manage link.
- DST is not simulated; concurrency and idempotency are proven by simulation.
- Only Chromium tested; Safari, Firefox and physical devices are not.
- Performance limits: list view ~1.1 s at 1,000 reservations; the "to be
  assigned" list shows at most 100 rows at a time.
- The reference demo (`reference-demo/` in the package) signs in with a
  simulated email code. Production signs in with email, password and PIN
  (decision B1); the demo is not a model for authentication.

## Scope of version 1 (decision B15 and master v1.1)

**In version 1**, although version 1.0 had left them out: personal **PIN quick
switching** on shared devices, and **cross-location bookings** in the form
decision B8 approves (links to the group's other locations; HQ staff acting on
any location of the group). The large-party booking request (RES-014) stays.

**Deferred — not built in version 1:**

| Item | Decision | Register |
|---|---|---|
| Recurring reservations | B15 | DR-13 |
| A service grid spanning two calendar days (overnight grid) | B15, T10 | DR-13 |
| Automatic replanning of existing bookings after a settings change | B15 | DR-13 |
| Import adapters for named reservation systems (AIMIG-014, IMPORT-010) | B15 | DR-13 |
| Additional POS brands | B16 | DR-13 |
| Online deposit payments, refunds, reconciliation (deposit-ready model only) | B19 | DR-12 |
| Booking inside Google or TheFork; HQ experience templates | B14 | DR-14 |
| POS-facing API of FEAT-008 (reservations and rewards offered to the POS) | B16, master v1.1 | DR-14 |
| Loyalty accounts or points | master v1.1 | DR-20 |

**Undecided:** a unified availability search across a group's locations
(DR-01) — not built until decided.

**Pending verification:** external restaurant data (DR-02), POS walk-in import
(DR-03), Google partner phases 2–3 (DR-05). Each is built against a simulated
counterpart and stays switched off in production until verified (ADR 0015).

## Limits of the new components

- **AI migration** is no guarantee: with an exotic or dirty file a larger
  share ends up in the review list. The pipeline still works, just more
  manually. Personal identifiers are masked before every external AI call
  (decision B12).
- **Predictions** start as historical baselines; without data they are no
  better than the current fixed duration. They are advisory: they never block,
  assign or add bookings (decision B11, DR-21).
- **The optimizer** is only as good as its weights. It only suggests; staff
  confirm every assignment (decision B11).
- **Explainability** covers optimizer decisions. For future ML predictions the
  explanation is limited to input features and uncertainty.
- Neither component is proven in the prototype: they are `CONTRACT ONLY` and
  must be demonstrated in their blocks.

## How open items are handled

- A block whose Definition of Ready depends on an open register item does not
  start until the item is resolved, or the product owner explicitly defers it
  and the block's scope says what is built without it.
- Claude Code adds newly found gaps to the register with an id, status, impact
  and owner; it never fills a gap by assumption.
