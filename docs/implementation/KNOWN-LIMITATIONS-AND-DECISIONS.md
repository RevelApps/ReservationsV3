# Known limitations and open decisions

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

## Deliberately not built (out of scope until decided)

Recurring reservations · PIN/screen lock · Google Reserve · a service matrix
spanning two calendar days · replanning assistance after a configuration
change · cross-location reservations · import adapters for specific vendors
(AIMIG-014).

## Limits of the new components

- **AI migration** is no guarantee: with an exotic or dirty file a larger
  share ends up in the review list. The pipeline still works, just more
  manually.
- **Predictions** start as historical baselines; without data they are no
  better than the current fixed duration.
- **The optimizer** is only as good as its weights. Set wrongly it produces
  unwanted moves; that is why it starts in advice mode.
- **Explainability** covers optimizer decisions. For future ML predictions the
  explanation is limited to input features and uncertainty.
- Neither component is proven in the prototype: they are `CONTRACT ONLY` and
  must be demonstrated in their blocks.

## DECISION REQUIRED

| # | Topic | Options | Consequence | Recommended default | Blocks |
|---|---|---|---|---|---|
| D1 | Magic link in another browser | (a) allow (b) always require the code | convenience versus account takeover | (b) require the code on another device/IP subnet | B05 |
| D2 | Session duration on host-stand devices | (a) 12 hours (b) 7 days with device binding | convenience versus theft risk | (b) with re-confirmation for sensitive actions | B05 |
| D3 | Store or derive `business_date` | (a) derive only (b) also store | consistency versus reporting speed | (b) store on write + recompute job | B09, B21 |
| D4 | Ambiguous local time at autumn DST | (a) first occurrence (b) second (c) refuse | rare but confusing | (a) first occurrence, flagged in the UI | B09 |
| D5 | Retention of reservation and audit data | 12 / 24 / 36 months | privacy versus reporting | 24 months, then anonymise | B07, B25 |
| D6 | Captcha on the public widget | (a) never (b) on anomalous behaviour (c) always | conversion versus bot abuse | (b) adaptive | B26 |
| D7 | Cross-location booking | (a) refer (b) central search (c) full availability | (c) touches the capacity model | (a) refer | B22 |
| D8 | May HQ mutate a location's reservations? | (a) no (b) yes with a separate permission | governance | (b) separate permission, audited | B22 |
| D9 | Import of dietary/allergy data | (a) no (b) with explicit opt-in | special category personal data | (b) opt-in per import job | B24 |
| D10 | Overbooking on a no-show prediction | (a) never (b) within the existing margin, per location | revenue versus an overfull room and guest experience | (a) never in v1; (b) only after proven calibration | B21 |
| D11 | Platform-wide model across organisations | (a) never (b) only aggregated and anonymised with consent | better predictions versus data separation | (b), off by default | B21 |
| D12 | Full PII to the AI provider during import | (a) never (b) opt-in per organisation | better mapping versus privacy | (a) masked, with (b) as the exception | B23 |
| D13 | Automatic replanning on or off by default | (a) advice (b) automatic before cutoff | convenience versus surprises for the team | (a) advice as default | B20 |

Resolve a decision before the block it blocks. Record the answer in
`../product/PRODUCT-DECISIONS.md` (or the relevant architecture document) and
remove the row here.

## Assumptions that must be checked

- The existing Guestit backend already has organisations, locations and guest
  data; B01 verifies this before new tables are built.
- The identity layer is shared with other Guestit modules; align the session
  model before B05 (ADR 0001).
