# API contract

REST over HTTPS, JSON. All routes are location-scoped unless stated
otherwise. Functional rules: `../product/PRODUCT-DECISIONS.md`. The frontend
in this repository consumes exactly this contract; nothing is validated only
client-side.

## Common

- **Authentication:** session cookie (httpOnly, SameSite=Lax, Secure) for the
  apps; `Authorization: Bearer` for machine-to-machine. Public widget: no
  session, but location scope in the path and rate limiting.
- **Authorization:** every route names the required permission and scope
  (`../security/AUTHORIZATION-MATRIX.md`). The server always checks for
  itself.
- **Scope:** `/orgs/:orgId/locations/:locationId/...`. An id from another
  tenant returns **404**.
- **Idempotency:** mutations require `Idempotency-Key` (or a `requestId`
  field). The same key within 24 hours returns the same answer, with no second
  effect.
- **Concurrency:** `PATCH` requires `version`; a conflict returns `409`.
- **Uniform error structure:**

```json
{ "error": { "type": "validation|conflict|auth|not_found|rate_limit|server",
  "code": "service-cap",
  "message": "Dinner is at its limit of 20 guests (now 22).",
  "details": [{ "field": "partySize", "code": "too-large" }],
  "correlationId": "01J9..." } }
```

Codes are stable and English; messages are translatable. Validation errors
use the codes from the prototype (`service-cap`, `zone-cap`, `overlap`,
`outside-service`, `lead`, `horizon`, `too-small`, `no-table`, `no-zone`,
`maxpax`, `arrival-cap`, `offer-required`, `offer-invalid`, `no-offer`).
Conflicts: `CAPACITY_CHANGED`, `STALE_VERSION`, `CAPACITY_CONFLICT`,
`SERVICE_TIME_CONFLICT`, `TABLE_CONFLICT`, `ZONE_CONFLICT`,
`CONFIGURATION_CONFLICT`, `CANCEL_WINDOW_CLOSED`.

## Endpoints

| Method | Route | Auth | Permission / scope | Purpose |
|---|---|---|---|---|
| GET | `/me` | session | — | profile, memberships, effective permissions |
| POST | `/auth/request-link` | none | rate limited | request a magic link or OTP |
| POST | `/auth/verify` | none | rate limited | exchange token/OTP for a session |
| POST | `/auth/logout` | session | — | revoke the session |
| GET | `/auth/sessions` · DELETE `/auth/sessions/:id` | session | own | list and revoke devices |
| GET | `/orgs/:o/locations` | session | `location.read` (org) | locations the user may access |
| GET/PUT | `/orgs/:o/settings` | session | `settings.modify` (org) | HQ defaults |
| GET/PUT | `/…/locations/:l/settings` | session | `settings.modify` | local override |
| GET | `/…/:l/availability?date&pax&channel` | public/session | — | slots, indicative |
| GET | `/…/:l/availability/month?month&pax&channel` | public/session | — | day status per month |
| GET | `/…/:l/operational-day?businessDate` | session | `reservation.read` | services, totals, conflicts |
| GET | `/…/:l/reservations?businessDate&status&zone&q&unassigned` | session | `reservation.read` | list |
| POST | `/…/:l/reservations` | public (widget) or session | `reservation.create` | **authoritative** capacity check |
| GET | `/…/:l/reservations/:id` | session | `reservation.read` | detail + conflicts |
| PATCH | `/…/:l/reservations/:id` | session | `reservation.modify` (+ `.overbook` on override, `table.assign` on table change) | recomputes everything |
| POST | `/…/:l/reservations/:id/cancel` | session | `reservation.cancel` | idempotent |
| POST | `/…/:l/reservations/:id/visit` | session | `reservation.modify` | visit status |
| GET/POST | `/…/:l/waitlist` · POST `/…/waitlist/:id/offer` · `/answer` | session | `reservation.create` | waitlist |
| CRUD | `/…/:l/zones`, `/tables`, `/table-combinations` | session | `settings.modify` | floor |
| CRUD | `/…/:l/services`, `/service-exceptions` | session | `settings.modify` | services and channel policy |
| CRUD | `/orgs/:o/guests` | session | `guest.read` / `guest.modify` | guests (organisation-wide) |
| GET | `/…/:l/reports/*` · `?scope=org` | session | `report.read` | reporting |
| POST | `/…/:l/imports` · GET `/imports/:id` · POST `/imports/:id/map|validate|dry-run|commit|rollback` | session | `import.execute` | see `../ai/IMPORT-PIPELINE.md` |
| GET | `/orgs/:o/audit?entity&actor&from&to` | session | `audit.read` | audit log |
| POST | `/…/:l/imports` | session | `import.execute` | upload a file; starts the job |
| POST | `/…/:l/imports/:id/analyze` | session | `import.execute` | source analysis + schema discovery |
| POST | `/…/:l/imports/:id/map` | session | `import.execute` | record the AI mapping proposal or a manual mapping |
| GET | `/…/:l/imports/:id/exceptions` | session | `import.execute` | exceptions, grouped by cause |
| POST | `/…/:l/imports/:id/resolve` | session | `import.execute`, `guest.merge` | confirm merge decisions |
| POST | `/…/:l/imports/:id/dry-run` | session | `import.execute` | preview with figures and consequences |
| POST | `/…/:l/imports/:id/commit` · `/rollback` · `/resume` | session | `import.execute` | write, roll back, resume |
| GET | `/…/:l/imports/:id/report` | session | `import.execute` | validation and reconciliation report |
| POST | `/…/:l/assignments/feasible` | session | `table.assign` | valid assignments (constraint engine) |
| POST | `/…/:l/assignments/plan` | session | `table.assign` | plan for a service (advice) |
| GET | `/…/:l/assignments/recommendations?businessDate` | session | `table.assign` | recommendations with explanation |
| POST | `/…/:l/assignments/:id/apply` · `/lock` · `/unlock` | session | `table.assign`, `table.lock` | apply, lock, unlock |
| GET | `/…/:l/assignments/:id/explain` | session | `reservation.read` | candidates, discard reasons, score components |
| GET/PUT | `/…/:l/optimizer/config` | session | `optimizer.configure` | weights, cutoff, mode |
| GET | `/…/:l/optimizer/decisions?from&to` | session | `audit.read` | decision log |
| GET | `/…/:l/predictions?kind&date` | session | `prediction.read` | duration, demand, no-show (advisory) |
| GET | `/manage/:token` · POST `/manage/:token/cancel` | token | — | guest self-service |
| POST | `/…/:l/users/invite` · DELETE `/memberships/:id` | session | `user.manage` | team |

## POST /reservations — in full

**Request**
```json
{ "requestId":"01J9…", "date":"2026-09-26", "time":"00:30", "partySize":4,
  "seat": {"type":"table","id":"tbl_…"} ,
  "guest": {"name":"…","email":"…","phone":"…","marketingConsent":false},
  "note":"…", "tags":["birthday"], "offerId":null,
  "channel":"counter", "override": {"codes":["service-cap"],"reason":"owner approved"} }
```

**Response 201**
```json
{ "reservation": { "id":"res_…", "businessDate":"2026-09-25",
  "service": {"id":"svc_…","name":"Diner"}, "bookingStatus":"confirmed",
  "visitStatus":"expected", "version":1, "manageUrl":"…" } }
```

**Errors:** `422` with validation codes · `409 CAPACITY_CHANGED` when
capacity disappeared between looking and writing · `403` without permission ·
`404` for a location or table outside the scope.
**Override:** only `outside-service`, `arrival-cap` and `service-cap` are
overridable, with `reservation.overbook` and a mandatory reason; table and
zone limits never.
**Audit:** `reservation.create` (and `capacity.override` on an override).

## PATCH /reservations/:id — in full

Request: `{ "requestId", "version", "patch": { … } }`. Any change touching
date, time, duration, party size, table or zone runs the full check. On a
`version` mismatch: `409 STALE_VERSION` with the current state so the client
can redraw. A refused change leaves the reservation entirely intact
(PRODUCT-DECISIONS §6). Audit: `reservation.update` with before/after.

## Import endpoints — behaviour

- `analyze` and `map` write only into import tables, never into domain
  tables.
- `map` returns `{targetField, confidence, level, origin}` per column; a
  proposal with a field outside the allowlist is refused with `422`
  `invalid_mapping`.
- `dry-run` returns exactly the figures from
  `../ai/AI-MIGRATION-ARCHITECTURE.md` §8 and is repeatable.
- `commit` is idempotent on `Idempotency-Key` **and** on `importJobId`; the
  same source file (equal hash) returns `409 DUPLICATE_IMPORT` unless
  `confirmDuplicate: true` is sent.
- `rollback` expects a `reason`; the answer states what was cancelled and
  archived.

## Optimization endpoints — behaviour

- `feasible` and `plan` are **read actions**: they change nothing.
- `apply` moves an assignment within the same reservation; it never touches
  time, party size or service. A locked assignment returns
  `409 ASSIGNMENT_LOCKED`.
- `recommendations` returns per item: reservation, from-table, to-table,
  reason in plain language, expected effect and the score components.
- If the optimizer fails or exceeds its time budget,
  `plan`/`recommendations` return `503 OPTIMIZER_UNAVAILABLE`; the UI shows
  ordinary manual assignment (`../architecture/ARCHITECTURE.md` §Failure
  modes).
- New conflict codes: `ASSIGNMENT_LOCKED`, `DUPLICATE_IMPORT`,
  `OPTIMIZER_UNAVAILABLE`, `MERGE_CONFIDENCE_TOO_LOW`.
