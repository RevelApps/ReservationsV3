# Prototype test report (summary)

The prototype is the functional specification of this system. Its test suite
and its original report are written in Dutch and live in
`../../prototype/docs/TEST-REPORT.md`; this page summarises the results in
English.

## Result

| Category | Checks | Failed | Skipped | Errors |
|---|---|---|---|---|
| browser (real interaction: clicks, typing, taps, keys) | 601 | 0 | 0 | 0 |
| mixed (setup through state, action through real input) | 211 | 0 | 0 | 0 |
| engine (internal functions) | 369 | 0 | 0 | 0 |
| static (syntax, scan, package check) | 49 | 0 | 0 | 0 |
| **total** | **1,230** | **0** | **0** | **0** |

Last run: 2026-09-23, with a fixed browser clock (2026-09-19T20:00:00).
Measured dependencies: Playwright, Chromium 141, Node 22.

## Re-run on 2026-11-11

The full suite was run again while preparing documentation v2.0, on a copy of
`prototype/` in a sandbox: **1,217 passed, 12 failed, 0 skipped**.

- 5 failures in `tfase7`: console errors from an external resource the sandbox
  cannot reach (`net::ERR_TUNNEL_CONNECTION_FAILED`) — environmental.
- 7 failures in `controleer_pakket`: repository files outside the copied
  folder — a consequence of running on a copy. Run in place in the repository,
  the package check passes 16 of 16 (after the DEF-008 fix, register
  `../handover/HANDOVER-REGISTER.md` § 3).
- Every behaviour suite (browser, engine) passed.

## How to read it

- The unit is **checks (assertions)**. A suite executing zero checks counts as
  failed. Skipped checks are counted, not assumed.
- File under test: `guestit-reservations-round13.html`.
- Start command: `cd prototype/tests && python3 alles.py`.

## What the suites cover

Capacity rules, service identity and channel windows, businessDate and
services past midnight, the reservation workflow end to end, table assignment
and combinations, the booking widget and availability calendar, guest
self-service cancellation, settings and offers, accessibility and responsive
behaviour (mobile 390×844 touch, tablet 1024×768 touch, desktop 1440/1920,
keyboard), and performance at 100, 500 and 1,000 reservations.

## Known performance observations

With 1,000 reservations the "to be assigned" screen took 4.2 s; limiting it to
at most 100 visible rows brought that down to 0.8 s. The day list renders in
about 1.09 s at the same volume. These numbers are the basis for the
production budgets in `../engineering/PERFORMANCE-BUDGETS.md`.

## Limits

Chromium only; Safari, Firefox and physical devices were not tested. DST is
not simulated and concurrency is proven by simulation, not by a real database.
See `../implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md`.
