# API contract

Version 2.0 (2026-11-11). REST over HTTPS, JSON, served by the NestJS API. All
routes are location-scoped unless stated otherwise. Functional rules:
`../product/PRODUCT-DECISIONS.md`. The frontend in this repository consumes
exactly this contract; nothing is validated only client-side.

**Source of truth (T3):** the Zod schemas in `packages/contracts` are written
**before** the code of each block; the OpenAPI document and the typed frontend
client are generated from them, and CI fails when the implementation and the
generated contract differ. This page is the human-readable overview: route
groups, rules and the two central requests. Final paths and payloads are fixed
in the contract package during each block's schema design and review; where
they differ from this page, the reviewed contract wins and this page is
updated in the same pull request. Every mutation defines authentication, scope,
permission, idempotency, error responses, transaction boundary and audit.
Validation never replaces authorization or business rules.

## Common

- **Authentication:** opaque session cookie (HttpOnly, SameSite=Lax, Secure)
  plus a CSRF token header on every state-changing request for the apps;
  per-connection credentials or signatures for POS events and provider
  webhooks. Public booking pages: no session, location scope by public slug,
  rate limiting and adaptive captcha (decision B10).
- **Authorization:** every route names the required permission and scope
  (`../security/AUTHORIZATION-MATRIX.md`). The server always checks for
  itself.
- **Scope:** `/orgs/:orgId/locations/:locationId/...`. An id from another
  tenant returns **404**.
- **Correlation id:** every response carries `X-Request-Id` (block B02). A
  client or proxy may send its own value; it is kept when it matches
  `RequestId` in `packages/contracts` (8–128 characters from `A–Z a–z 0–9 . _ : -`)
  and replaced by a new id otherwise. The same value is the `correlationId` in
  logs and in the error envelope.
- **Idempotency:** mutations require `Idempotency-Key` (or a `requestId`
  field). The same key within 24 hours returns the same answer, with no second
  effect. Since block B04 a mutation without a valid key (8–128 characters
  from `A–Z a–z 0–9 . _ : -`) answers `400 IDEMPOTENCY_KEY_REQUIRED`. Since
  block B15 every tenant and public mutation stores its 2xx answer per
  organisation, caller and key for 24 hours; a replay returns it with
  `Idempotent-Replayed: true`. The same key with another request answers
  `409 IDEMPOTENCY_MISMATCH`, a repeat while the first still runs
  `409 IDEMPOTENCY_IN_PROGRESS`; a failed request releases the key (register
  DR-67).
- **Status codes (block B04):** no signed-in user → `401 UNAUTHENTICATED`;
  in scope without the permission → `403 FORBIDDEN`; outside the scope, or an
  id that is not a UUID → `404 NOT_FOUND` (the same answer as an unknown id);
  body validation → `422 VALIDATION_FAILED` with `details`; malformed JSON →
  `400 BAD_REQUEST`; unexpected failure → `500 INTERNAL` with no detail of the
  cause. Every error uses the envelope below, with the correlation id.
  Request bodies are strict: a field the client may not set (`id`,
  `organisationId`, `version` on create) is refused, not ignored.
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
`CONFIGURATION_CONFLICT`, `CANCEL_WINDOW_CLOSED`, `HOLD_EXPIRED`,
`HOLD_CONSUMED` (the hold already became a reservation; block B12),
`INVALID_TRANSITION` (a status change the current booking or visit status does
not allow, with `details` naming it, for example `no_show->cancelled` or
`visit-in-progress`; block B13, register DR-63),
`IDEMPOTENCY_MISMATCH` (same key, different body). Since block B12 a capacity
refusal that depends on other bookings (`service-cap`, `arrival-cap`,
`zone-cap`, `overlap`) is `409 CAPACITY_CHANGED` with those codes in
`details`; a refusal on the request itself (for example `too-small`,
`outside-service`, `no-table`, `table-offline`) is `422 VALIDATION_FAILED`
(register DR-61). Time validation (ADR 0016):
`nonexistent-local-time`, `ambiguous-local-time`; the latter carries both
readings in the optional `options` array of the envelope (`occurrence`
`first|second`, the UTC instant `at`, `offsetMinutes`) so the client can ask
which one is meant (block B09; register DR-55).

## Endpoints

**Auth routes (block B05).** The session is the `__Host-guestit_session`
cookie (HttpOnly, Secure, SameSite=Lax, Path=/); every state-changing request
of a signed-in client sends the session's CSRF token in `X-CSRF-Token` (from
the body of the answer that opened or rotated the session, or the readable
`__Host-guestit_csrf` cookie) — without it `403 CSRF_INVALID`. Sensitive
actions answer `403 STEP_UP_REQUIRED` until `POST /auth/step-up` (10 minutes);
`PUT /auth/pin` answers `403 PASSWORD_SESSION_REQUIRED` from a PIN session. A
failed sign-in is always `401 INVALID_CREDENTIALS`; limits answer
`429 RATE_LIMITED`; a used, expired or unknown link `400 TOKEN_INVALID`; a
weak password `422 PASSWORD_POLICY`; PIN switching `401 PIN_INVALID`,
`403 PIN_SWITCH_DISABLED` or `401 DEVICE_NOT_TRUSTED`. The `/auth/*` routes
take no Idempotency-Key (register DR-42). `GET /me` returns the profile, the
session and the memberships with their effective permissions (block B06).
`POST /auth/invitations/accept {token, password, name?}` accepts an invitation:
a new invitee sets a password, an existing account confirms its current one
(register DR-45); it answers like a sign-in and opens a session. Contracts:
`packages/contracts/src/auth/auth.ts`, `packages/contracts/src/authorization/`.

| Method | Route | Auth | Permission / scope | Purpose |
|---|---|---|---|---|
| GET | `/me` | session | — | profile, memberships, effective permissions |
| POST | `/auth/login` | none | rate limited | email + password → session |
| POST | `/auth/invitations/accept` | token | rate limited | accept an invitation → session (block B06) |
| POST | `/auth/logout` | session | — | revoke the session |
| GET | `/auth/sessions` · DELETE `/auth/sessions/:id` · DELETE `/auth/sessions` | session | own | list sessions; revoke one, or all others (block B05) |
| POST | `/auth/password/forgot` · `/auth/password/reset` · PUT `/auth/password` | none / token / session + step-up | rate limited | password reset and change |
| POST | `/auth/email/verify` | token | — | confirm an email address |
| PUT | `/auth/pin` | session (password) | own | set or change the personal PIN |
| PUT | `/auth/locale` | session | own | the user's own interface and email language (`nl`, `en`); 204; audited; no `Idempotency-Key`, last write wins (block B16, registers DR-50, DR-51) |
| POST | `/auth/devices` · DELETE `/auth/devices/:id` | session + step-up | `device.trust` | trust or untrust a shared device |
| GET | `/auth/devices/:id/staff` | trusted device | — | people who may PIN-switch on this device |
| POST | `/auth/pin-switch` | trusted device | rate limited | switch user with a PIN |
| POST | `/auth/step-up` | session | own | re-confirm the password for sensitive actions |
| GET · POST | `/onboarding/settings` · POST `/onboarding/registrations` · POST `/onboarding/registrations/:id/verify` · `/:id/access-request` · `/:id/provision` | none (public; no `Idempotency-Key`, no CSRF token) | rate limited, captcha | self-registration (block B28a; FEAT-002; ADR 0017; register DR-81). `GET /onboarding/settings` → `{captcha: {provider}, countries}`. POST `/onboarding/registrations` `{restaurantName, town, country (NL\|BE\|DE\|GB\|FR), name, email, password, locale}` always answers `202 {status: accepted}` — an address with an account gets an email instead of a link (no enumeration); a password against the policy `422 PASSWORD_POLICY`; a burst from one IP `403 CAPTCHA_REQUIRED` (repeat with `X-Captcha-Token`). The emailed link is `/signup/verify#id=…&token=…` (24 hours). POST `…/:id/verify` `{token}` answers `201` with the session (cookies set) and `{outcome: provisioned, organisationId, locationId, csrfToken, session}`, or `200 {outcome: duplicate, restaurantName, town, matches: [{organisationId, name, town}]}`. Then POST `…/:id/access-request` `{token, organisationId}` (a listed match) `202 {outcome: access_requested}` — emails the match's administrators, creates nothing — or POST `…/:id/provision` `{token, duplicateReason (5–500)}` `201` like a provisioned verify. Errors: a wrong, unknown or expired link `400 REGISTRATION_LINK_INVALID`; a completed registration `409 REGISTRATION_CLOSED`; an address that got an account meanwhile `409 REGISTRATION_ACCOUNT_EXISTS`; more than 3 restaurants from one IP in 24 hours `403 REGISTRATION_PROVISIONING_LIMIT`; per-IP limits `429 RATE_LIMITED` |
| GET · POST | `/admin/organisations` | session (platform); POST + step-up | `organisation.read` (list), `organisation.create` (create) | Guestit Admin console (block B27a; ADM-001; register DR-79). Platform routes: only a platform membership counts (none `404`, without the permission `403`). The list: `{id, name, slug, country, channel, createdAt, archived, locationCount, firstLocationId, town, owner: {email, status} \| null}`. POST `{organisation: {name, slug, country}, firstLocation, ownerEmail, duplicateReason?}` creates the organisation, its first location and the owner invitation (organisation_admin) through the onboarding service and answers `201 {organisationId, locationId}`. A suspected duplicate (same name in the same town, or an owner address that is already a member or invited somewhere) answers `409 ORGANISATION_POSSIBLE_DUPLICATE` with `duplicates: [{organisationId, name, town, signal}]` and creates nothing; with `duplicateReason` (5–500 characters) it is created anyway and `organisation.created` records the reason and `duplicateOf` (DR-79 a). Taken slugs `409 ORGANISATION_SLUG_TAKEN`, `PUBLIC_SLUG_TAKEN` |
| GET · POST | `/admin/support-access/mine` · `/admin/support-access` · POST `/admin/support-access/:id/end` · `/admin/support-access/:id/revoke` | session (platform); POST + step-up | `support.access` (open, own list, end own), `support.manage` (every access, revoke) | support access (block B27a; decision B5; DR-79 b): POST `/admin/support-access` `{organisationId, reason (5–500), minutes (15–480)}` answers `201` with `{id, organisationId, organisationName, user, reason, grantedAt, expiresAt, revokedAt, status: live\|expired\|revoked}`; a second live access to the same organisation `409 SUPPORT_ACCESS_LIVE`; an unknown or archived organisation `404`. Ending someone else's access with `end` is `404`; an access that has ended `409 SUPPORT_ACCESS_ENDED`. While live, the support role's other permissions apply in that organisation only. Audited `support.access_opened` (with the reason), `support.access_ended`, `support.access_revoked`; actions under the access carry `actorScope: platform` |
| POST | `/admin/organisations/:o/convert` | session (platform) + step-up | `trial.convert` | trial conversion (block B28a; decision B5; DR-11, DR-81). `{version}` → `200` with the organisation as in the list; the trial becomes `active` with `convertedAt`, audited `trial.converted`. A stale version `409 STALE_VERSION`; a customer or a deleted trial `409 TRIAL_NOT_CONVERTIBLE`; another organisation's role `404`; support `403`. Since block B28b a `deletion_scheduled` trial converts too (DR-83 interpretation 9). Since block B28a every organisation in `GET /admin/organisations` carries `trial: {state, trialEndsAt, graceEndsAt, deletionDueAt, convertedAt, duplicateReason, version}`, and `GET /me` lists the user's organisations still in a trial as `trials: [{organisationId, state, trialEndsAt, graceEndsAt}]` (absent for customers) |
| GET | `/orgs/:o/export` | session + step-up | `guest.export` (organisation-wide) | the organisation's data as a ZIP of CSV files (block B28b; decision B9; register DR-83 c): one file per table — locations and their settings, organisation settings, zones, tables, combinations, services and exceptions, reservation types, offers, tags, guests and their location data, consent events, reservations, waitlist — without hash, token, secret, password or match-key columns; UTF-8 with a byte-order mark; text starting with `= + - @` is prefixed with an apostrophe. `200 application/zip`, `Content-Disposition: attachment; filename="<slug>-<date>.zip"`, `Cache-Control: no-store`; nothing is stored; audited `organisation.exported` with row counts. A location grant `403`; another organisation `404`; open in read-only |
| — | trial lifecycle (block B28b) | — | — | register DR-83: when an organisation's trial is `read_only`, `deletion_scheduled` or `deleted`, every tenant mutation answers `403 TRIAL_READ_ONLY` after scope, permission and step-up (out of scope stays `404`), before the `Idempotency-Key` check; open are reads, the exports, `/auth/*`, `/me`, the PIN switch, invitation acceptance and the console. `GET /public/book/:slug` adds `bookingClosed` (true then); holds and reservations answer `403 PUBLIC_BOOKING_CLOSED`; `POST /manage/:token/cancel` stays open |
| GET · POST | `/admin/locations` · `/admin/external-links` · POST `/admin/external-links/:id/verify` · `/:id/reject` · `/:id/unlink` | session (platform); POST + step-up | `organisation.read` (locations), `external_link.verify` (links) | link a location to its third-party record (block B27b; ADM-002; decision B6; DR-79 c, interpretations 10–13). Entered by hand, no provider call until block B34 (DR-02). `GET /admin/locations`: `{id, organisationId, organisationName, name, town, address, phone, archived}`. POST `/admin/external-links` `{locationId, externalRestaurantId (1–100), externalName (1–200), externalTown?, externalAddress?}` answers `201` `{id, organisationId, organisationName, location: {id, name, town, address}, external: {id, name, town, address}, status: proposed\|verified\|rejected\|unlinked, verifiedAt, closedAt, closedReason, version, createdAt}`; a location with a proposed or verified link `409 EXTERNAL_LINK_OPEN`; a record verified for another location `409 EXTERNAL_RECORD_LINKED`; an unknown or archived location `404`. `verify` `{version}` (proposed → verified), `reject` and `unlink` `{version, reason (5–500)}` (proposed → rejected, verified → unlinked) answer `200`; a stale version `409 STALE_VERSION`, the wrong state `409 EXTERNAL_LINK_STATE`, a second verified link for the same record `409 EXTERNAL_RECORD_LINKED`. Audited `externallink.proposed`, `.verified`, `.rejected`, `.unlinked` (with the reason); never deleted |
| GET · POST | `/admin/external-records?q=` · POST `/admin/organisations/from-external` | session (platform); POST + step-up | `external_link.verify` (search), `organisation.create` (create) | the third-party restaurant system in the console (block B34; EXT-001, ADM-002; decision B4, third channel; register DR-98). Search `q` (2–100 characters) answers `{items: [{externalId, name, street, postcode, town, country, phone, vatNumber, cocNumber, linkedLocationId}]}` (at most 50 valid records; `linkedLocationId` when the record is verified for a location). POST `{externalRestaurantId, slug, publicSlug, timezone, ownerEmail, email?, duplicateReason?}` (strict) reads the record again on the server and creates the organisation, its first location (name, address, phone, VAT and Chamber of Commerce numbers from the record) and the owner invitation through the onboarding service (channel `external_import`, with the external record duplicate signal), stores the link `verified` and enqueues its first sync, in one transaction: `201 {organisationId, locationId}`. Errors as `POST /admin/organisations`, plus `409 EXTERNAL_RECORD_LINKED` and `422` for an unknown or invalid record (detail `externalRestaurantId`). With `EXTERNAL_DATA` off, no provider configured, or the provider unreachable: `503 EXTERNAL_DATA_UNAVAILABLE`. Since block B34 every link in `GET /admin/external-links` carries `sync: {state: not_synced\|never\|failing\|ok, lastSuccessAt, kinds: [{kind: reference\|products\|revenue, lastSuccessAt, lastRunAt, lastStatus, rejected, issues: [{externalId, field, code}], failure}], products, revenueRecords}`, and the list adds `syncEnabled`; `verify` enqueues a sync when it is on |
| GET · POST · DELETE | `/…/:l/pos-connections` · DELETE `/…/pos-connections/:id` · GET `/admin/pos-connections` | session; POST and DELETE + step-up | `integration.manage` (the console list on a Guestit role) | POS connection records (block B27b; ADM-003; decision T9; DR-79 c). POST `{provider (2–60)}` answers `201` `{id, organisationId, locationId, provider, mode: self_service\|admin_managed, status: pending\|removed, version, createdAt, removedAt, lastEventAt}`: `admin_managed` when the caller acts through a Guestit role, otherwise `self_service`; no credentials and no provider call (DR-03). The same provider twice at one location `409 POS_CONNECTION_EXISTS`. DELETE answers `200` with the record `removed` (kept, never deleted; since block B35 its secret is wiped); again `409 POS_CONNECTION_REMOVED`. `GET /admin/pos-connections` lists every record with `organisationName` and `locationName`. Audited `integration.pos_connection_created`, `integration.pos_connection_removed`. Since block B35 a record carries `secretIssuedAt` and the status `active` |
| POST · GET | `/…/:l/pos-connections/:id/secret` · `/…/:l/pos-events` | session; POST + step-up | `integration.manage` | the POS walk-in import (block B35; POS-001; DR-99). POST `{version}` (strict) issues or renews the signing secret: `200 {connection, secret, endpoint}` — the secret is shown this once, the connection becomes `active`, an earlier secret stops working; a stale version `409 STALE_VERSION`, a removed connection `409 POS_CONNECTION_REMOVED`. Audited `integration.pos_secret_issued` or `.pos_secret_rotated`, never with the secret. GET lists the location's last 100 events, newest first: `{items: [{id, connectionId, provider, eventId, occurredAt, receivedAt, partySize, tableRef, status, reason, code, issues, reservationId, seatLabel}]}`. With `POS_WALKINS` off or not configured, POST answers `503 POS_WALKINS_UNAVAILABLE` |
| POST | `/integrations/pos/:connectionId/events` | none: the connection's signature (headers `x-guestit-timestamp`, `x-guestit-signature: v1=<hex HMAC-SHA256 over "<timestamp>.<raw body>">`, at most 5 minutes off) | — (the connection decides the organisation and location) | a walk-in from the POS (block B35; DR-99). Body `{eventId (1–100), type: walk_in, occurredAt (ISO with offset), partySize (1–100), tableRef? (≤ 50)}`; no `Idempotency-Key` — the event id deduplicates. Every processed event answers `200 {eventId, status: seated\|unassigned\|refused\|rejected, reason, code, reservationId}`; a repeated delivery gets the first result. Seated on the named table if free, otherwise unassigned in a zone; refused when capacity refuses even that (nothing created); rejected when invalid, more than 2 hours old, more than 5 minutes ahead, or walk-ins are off. `401 POS_SIGNATURE_INVALID` (audited, nothing recorded), `404` unknown, inactive or removed connection, `409 POS_EVENT_IN_PROGRESS`, `422` without a usable `eventId`, `503 POS_WALKINS_UNAVAILABLE`. Nothing is ever sent to the POS |
| POST | `/integrations/pos/:connectionId/events` | connection credential or signature | — | inbound POS walk-in events (idempotent on event id) |
| POST | `/integrations/messaging/:provider/webhook` | none: the provider's signature with `MESSAGING_WEBHOOK_SECRET` (headers `x-guestit-timestamp`, `x-guestit-signature: v1=<hex HMAC-SHA256 over "<timestamp>.<raw body>">`, at most 5 minutes off; the POS scheme) | — (the reported message decides the tenant) | email and SMS delivery reports and SMS replies (block B36; SYS-001, SYS-005; DR-100). `:provider` is `simulated` until DR-06. Body, one event: `{id, type: delivery, channel: email\|sms, messageId, status: delivered\|failed, occurredAt, segments? (1–50), errorCode? (short class)}` or `{id, type: inbound, channel: sms, from (E.164), text (≤ 1600), occurredAt}`; no `Idempotency-Key` — the event id deduplicates. Answers `200 {eventId, outcome: applied\|duplicate\|ignored, reason: unknown_message\|not_newer\|not_opt_out\|no_guest\|already_opted_out\|null}`. A report sets the message `delivered` or `undelivered` when newer and adds an SMS's segments to the month's ledger once; an opt-out reply (STOP) withdraws SMS consent for the number's guest profiles. `401 MESSAGING_SIGNATURE_INVALID` (audited, nothing recorded), `404` another provider, `422` not a valid event (no value echoed), `503 MESSAGING_UNAVAILABLE` without a provider or secret. Never touches a reservation |
| GET | `/admin/sms-usage?month=YYYY-MM` | session | `trial.convert` (a Guestit role: `platform_admin`) | the monthly SMS usage report (block B36; SYS-005; DR-100 c): `200 {month, status: open\|closed, items: [{organisationId, organisationName, locationId, locationName, messages, segments, closedAt}], totals: {messages, segments}}`; default the current UTC month; a month is closed from the 5th of the next month and never changes; `422` when `month` is not `YYYY-MM` |
| GET | `/public/book/:slug` · `/public/book/:slug/availability` · `/public/book/:slug/availability/month` · POST `/public/book/:slug/holds` · POST `/public/book/:slug/reservations` | none | rate limited, captcha when suspicious (block B15: `429 RATE_LIMITED`, `403 CAPTCHA_REQUIRED`, header `X-Captcha-Token`; the server chooses the table; a party above the online maximum books a request; `409 DUPLICATE_RESERVATION`; `409 HOLD_EXPIRED` with `offers`; answers `{reservation}` with a one-time `manageUrl`; register DR-67) | public booking pages (decision B17, block B37) |
| GET | `/orgs/:o/locations` · `/orgs/:o/locations/:l` | session | `location.read` (org; matrix row pending, register DR-36) | locations the user may access (block B04) |
| POST | `/orgs/:o/locations` · PUT `/orgs/:o/locations/:l` (with `version`) | session | `location.manage` (org) | create a location, replace its editable fields (block B04; `LOCATION_SLUG_TAKEN`, `PUBLIC_SLUG_TAKEN`, `STALE_VERSION`). Since block B34 a location carries `vatNumber`, `cocNumber` (read-only, from the import) and `externallyOwned`; while it is `true` a change to `name`, `address.line`, `address.postalCode`, `address.town` or `phone` is refused with `409 EXTERNALLY_OWNED` (detail: the field, code `externally_owned`); the same values are accepted (DR-98 b) |
| GET/PUT | `/orgs/:o/settings` | session | `settings.modify` (org) | HQ defaults (block B22a; register DR-72 b): lead, horizon, online maximum party, cancellation window, widget style, accent, headings and corners; `version` 0 while the built-in defaults apply; PUT with `version` (`409 STALE_VERSION`); audited `settings.update` |
| GET/PUT | `/…/locations/:l/settings` | session | `settings.modify` | the location's settings (block B22a): each inheritable value as `{value, source, organisation}`; PUT the full set — `overrides` (a value, or null = from HQ) and the local values (group requests, no-show fee, deposit, waitlist, walk-ins, widget fields) with `version` |
| GET/POST · PUT/DELETE | `/orgs/:o/offers` · `/orgs/:o/offers/:id` | session | `settings.modify` (org) | HQ offers for every location (block B22a; SET-004) |
| GET · POST · PUT/DELETE | `/…/:l/offers` · `/…/:l/offers/:id` | session | `reservation.read` (list), `settings.modify` (changes) | the location's own offers and HQ's, each with `enabledHere` and `usage`; an HQ offer is read only here (`404`); an offer ever booked is archived, delete answers `409 OFFER_IN_USE` (register DR-73 c, interpretation 4) |
| PUT | `/…/:l/offers/:id/state` | session | `settings.modify` | `{enabled}`: switch an HQ offer on or off for this location |
| GET · POST · PUT/DELETE · PUT | `/…/:l/phases` · `/…/:l/phases/:id` · `/…/:l/phases/order` | session | `reservation.read` (list), `settings.modify` (changes) | the phase catalogue (block B22a; SET-006; labels only); names unique per location (`422 name taken`); a phase on a reservation answers `409 PHASE_IN_USE` on delete |
| GET · POST · PUT/DELETE · PUT | `/…/:l/reservation-types` · `/…/:l/reservation-types/:reservationTypeId` · `/…/:l/reservation-types/order` | session | `reservation.read` (list), `settings.modify` (changes) | reservation types (block B29; RES-015; FEAT-003; register DR-78): `{id, name, colour, active, position, usage, version}`; names unique per location, case-insensitive (`422 name taken`); colour `#RRGGBB`, stored upper case; PUT with `version` (`409 STALE_VERSION`); the order names every type once (`422 ids every_type_once`); a type a reservation carries answers `409 RESERVATION_TYPE_IN_USE` on delete and is switched off instead; audited `reservationtype.create`, `.update`, `.delete`, `.reorder` |
| GET | `/…/:l/reports/reservation-types?from&to` | session | `report.read` | bookings per type over business dates `from`–`to` (at most 90 days; block B29; FEAT-003 P6; DR-78 a): every type of the location in its order, then `reservationTypeId: null` for the bookings without a type, plus `total`; cancelled bookings are not counted. The Reporting card arrives in block B21 |
| — | reservation writes and the public booking (block B29) | — | — | staff `POST`/`PATCH /…/:l/reservations` take an optional `reservationTypeId` (a uuid or null; `422 reservationTypeId unknown` for a type of another location, `inactive` for a switched-off type; a change is audited as `reservation.type_changed` with the old and the new value); `GET /…/:l/reservations?type=<id>\|none` filters. `widgetAskReservationType` in the location settings cannot be switched on without an active type (`422 reservation_type_needed`). While it is on and an active type exists, `GET /public/book/:slug` adds `reservationTypes: [{id, name}]` (names only, never a colour) and `POST /public/book/:slug/reservations` requires `reservationTypeId` (`422 required`; a type switched off after the guest chose it is accepted); while it is off the key is absent and a type is `422 unknown`. `GET /manage/:token` adds `reservation.reservationType` (the name, or null). The `{type}` placeholder fills the confirmation, request and reminder messages; its line is left out without a type |
| — | invoice details and the paperclip facts (block B31; RES-016, RES-018; FEAT-006, FEAT-004; register DR-93) | session | `reservation.read` (read), `reservation.modify` / `reservation.create` (write) | staff `POST`/`PATCH /…/:l/reservations` take an optional `invoiceDetails` (`InvoiceDetailsInput`: `name`, `address`, `email`, `attn`, `vatNumber`, `kvkNumber`, `description`, each optional, trimmed, empty = none; only `email` is checked); in a PATCH it replaces the whole set and `null` (or all fields empty) removes it; written in the reservation's transaction and version, audited `reservation.invoice_details_changed` with field names only. Every `Reservation` carries `invoiceDetails` (or null), `hasInvoiceDetails` and `attachmentCount` (files neither deleted nor purged); `GET /…/:l/reservations?q` also matches the invoice name and description, `invoice=true\|false` filters. The public booking refuses `invoiceDetails` (`422`); the public answer, the manage page and e-mails never carry them. The HQ day list (`/orgs/:o/reservations`) carries `hasRemark`, `attachmentCount` and `hasInvoiceDetails` per booking, never the values |
| PUT | `/orgs/:o/guests/:g/invoice-details` | session + `Idempotency-Key` | `guest.modify` (any location of the guest the caller reaches) | the invoice details saved on the guest (block B31; FEAT-006 P4; register DR-93): `{version, invoiceDetails: InvoiceDetailsInput \| null}` → `Guest` (with `invoiceDetails`); `null` or all fields empty removes the copy; the same set again changes nothing; `409 STALE_VERSION`, `409 GUEST_NOT_LIVE`; audited `guest.invoice_details_changed` with field names only. `GET /orgs/:o/guests/:g` (`guest.read`) returns the copy; the guest `PUT` never changes it |
| GET · POST · GET/PUT/DELETE · POST | `/…/:l/booking-experiences` · `/…/:l/booking-experiences/:experienceId` · `/…/:l/booking-experiences/:experienceId/activate` · `…/pause` | session + `Idempotency-Key` on changes | `settings.modify` | Booking Experiences (block B32; EXP-001; FEAT-007 S5, P1, P15, P16; register DR-95): the list answers `{enabled, today, items}` — the master switch, the location's calendar date and each `BookingExperience` with `usage {today, total, ever}` (live agreements booked for today, over the campaign, and every agreement ever) and `smart {available, limitation}` (`no_tables`: Smart Optimization works as manual). A new experience starts `paused`; `PUT` with `version` (`409 STALE_VERSION`) cannot leave an active experience without a name or an alternative time; `activate` refuses an incomplete one (`422 EXPERIENCE_INCOMPLETE`, details `name` or `fixedTimes` `required`); one an agreement ever referred to answers `409 EXPERIENCE_IN_USE` on delete and is paused instead. Cross-field rules are refused, never corrected (`422`: `maxParty` below `minParty`, window end before start, `validUntil` before `validFrom`, a fixed time outside the window). Audited `bookingexperience.create`, `.update`, `.activate`, `.pause`, `.delete` with the experience before and after (no personal data) |
| GET · POST | `/public/book/:slug/experiences?date&time&pax` · `/public/book/:slug/experience-events` | public, rate limited (`availability`; `experience_event`, 120 per IP) | — | the booking page's offer (block B32; FEAT-007 P3, P4, P13; DR-19): **indicative** `{chosenTime, offers[≤2]}` — each `{experienceId, alternativeTime, occurrence, durationMinutes, title, text, reward {label, basis, quantity}, conditions}`, only for a time the same availability check would honour with the experience's duration; empty while the switch is off, without a published experience, for a large-party request (`partyRoute` not `book`) or while the booking page is closed. The signal `{sessionId, experienceId, date, chosenTime, alternativeTime, partySize, kind: shown \| selected}` answers `202` and counts once per widget session (a repeat changes nothing); an unknown experience is `422`; no personal data. `GET /public/book/:slug` adds `bookingExperiences` (true while the switch is on and an experience is published); `POST /public/book/:slug/holds` takes an optional `experienceId` (the hold uses its duration) |
| — | booking with an offer, the agreement and its rewards (block B32; FEAT-007 P2, P5–P8, O2; decision B16; ADR 0008; DR-95 b) | — | — | `POST /public/book/:slug/reservations` takes an optional `experience {id, originalTime}`; under the experience row lock the server repeats the offer rule and refuses with `409 EXPERIENCE_UNAVAILABLE` (`details[0] {field: experience, code: inactive \| not_valid \| cap_reached \| capacity \| lead_time \| time_mismatch}`) — never booking the time without the reward. A staff booking that names an experience is `422`. The frozen agreement is written in the reservation's transaction and audited `reservation.experience_attached`; the public result and `GET /manage/:token` add `reservation.experience` (`title`, `rewardLabel`, `rewardBasis`, `rewardQuantity`, `total`, `conditions`, `originalTime`, `active`) and the confirmation's `{experience}` line. Every staff `Reservation` carries `experience` (the agreement with `total`, `used`, `open` and its redemptions, or null), `hasExperience` (a live agreement) and `experienceIssued` (a live agreement with nothing open). A `PATCH` that moves a reservation with a live agreement to another date or time needs `experienceDecision: keep \| drop` (`422 experienceDecision required`; `not_applicable` without such a move; `409 EXPERIENCE_REDEEMED` to drop a reward partly given), audited `reservation.experience_kept` or `.experience_dropped`; a dropped agreement holds no cap place. Restoring a cancelled or no-show reservation re-checks the caps |
| POST | `/…/:l/reservations/:id/redemptions` · `/…/:l/reservations/:id/redemptions/:redemptionId/reverse` | session + `Idempotency-Key` | `reservation.service` (record) · `reservation.modify` (reverse) | the reward's uses (block B32; FEAT-007 v1.1 P7; DR-95 b; DR-20): `{version}` records one redemption for everything still open (`201` → `Reservation`; the same key again answers the same; `409 EXPERIENCE_ALREADY_ISSUED` when nothing is open, `409 EXPERIENCE_DROPPED`, `409 RESERVATION_NOT_LIVE` on a cancelled or no-show reservation); `{version, reason (3–300)}` sets a back-office redemption to `reversed` with who, when and why — never deleted (`409 REDEMPTION_IN_POS` is reserved for FEAT-008). The open quantity follows the current party size per person and never drops below what was used (decision B16). Audited `reservation.experience_reward_issued`, `.experience_reward_corrected` |
| GET · PATCH · POST | `/…/:l/integrations/google` · `/…/:l/integrations/google/reachability` | session + `Idempotency-Key` on changes | `settings.modify` | Google Reservations, phase 1 (block B33; GGL-001; FEAT-009 P1–P4, P12; ADR 0011; registers DR-96, DR-97): `GoogleIntegration {locationId, state (active \| paused \| off), status, link, linkAddedAt, location {matchName, matchStreet, matchPostcode, matchLocality, matchPhone, mapsUrl, placeId}, check {ok, problems[], checkedAt}, evidence {firstAt, lastAt, thisMonth}, version}`. The `status` is derived on every read, in this order: `deactivated` (paused or off), `not_set_up` (problems `no_online_table` or `no_service`), `sync_problem` (`booking_closed`), `connected` (at least one online guest booking with `source = google` and detail `link` — or `google` from block B37; never a staff-marked one), `awaiting_google` ("I added the link"), `link_available`. `link` is the public booking page with `?ref=google`. `PATCH {version, state?, linkAdded?, location?}` (version 0 before the first save; `409 STALE_VERSION`; `422` for a Maps link or Place ID in the wrong format, or nothing to change; resending the same values changes nothing). `POST …/reachability` runs the link check now — an internal check, no outgoing call (DR-97 a) — and records `checkedAt`. Audited `google.link_added`, `.link_removed`, `.location_updated`, `.paused`, `.off`, `.on`, `.link_checked` with the record before and after (business listing data only) |
| — | Google on the public booking path (block B33; FEAT-009 P2, P4; DR-96) | — | — | `POST /public/book/:slug/reservations` with `ref: google` stores `source = google`, `source_detail = link`; while the location's Google is paused or off it is refused with `409 GOOGLE_PAUSED` (nothing booked) and the plain link still books. `GET /public/book/:slug` adds `google: open \| paused` (the page shows the phone number to visitors with `?ref=google` while paused); no listing or partner data reaches the public page. Staff `POST /…/:l/reservations` and `PATCH /…/:l/reservations/:id` refuse `sourceDetail` `link`, `business_link`, `e2e` or `google` (`422`, detail `sourceDetail` / `patch.sourceDetail` `reserved`), so a staff-marked Google booking reads "Google · channel unknown" and is never evidence |
| GET | `/…/:l/reports/booking-experiences?from&to` | session | `report.read` | Booking Experiences in the reports (block B32; FEAT-007 P12; at most 92 days): per experience `shown`, `selected` (indicative, P13), `booked` (live agreements for a date in the period), `bookedOtherTime`, `issued` (pieces in applied redemptions) and `estimatedCost` (issued × the unit cost frozen in each agreement); per evening the window, `firstRound` (live arrivals inside it), `withExperience` and `turns` (the *Table turns* rule; null without tables). No revenue |
| GET | `/…/:l/reports/channels?source=google&from&to` | session | `report.read` | Google as a channel (block B33; FEAT-009 P11; at most 366 days; only `source=google`): `origins[]` for `link` and `unknown` (staff-marked) with `reservations` (not cancelled), `guests` (confirmed and requested), `cancellations` and `noShows`; `weekdays[7]` and `hours[24]` (guests by ISO weekday and by arrival hour in the location's zone); `allReservations` (every reservation of the period that is not cancelled, for the share); `revenue` is always null — no till data exists yet (FEAT-009 O12). No commission or conversion estimates |
| POST | `/…/:l/reservations/:id/phase` | session | `reservation.service` | `{phaseId \| null, version}`: set a reservation's phase; never changes the visit status; `422` for an unknown or inactive phase, `409` for a cancelled or no-show reservation; audited `reservation.phase` |
| GET | `/orgs/:o/reservations?businessDate` · `/orgs/:o/reservations/week?from` | session | `reservation.read` (org) | HQ's combined day list (block B22c; HQ-006; register DR-75 c): every non-archived location of the organisation by name, each with its bookings of the date (local time, party, guest name, statuses, table or combination; never contact details) and totals (`reservations` and `covers` of confirmed and requested bookings, `requests`, `unassigned`); the week strip gives seven dates of counts and covers per location. A location membership is `403`. HQ acts on a booking in the location's own workspace with the normal routes |
| GET/PUT | `/orgs/:o/sibling-links` (PUT with `version`) | session | `settings.modify` (org) | sibling links (block B22c; HQ-007; DR-75 d): `{enabled, locations[{locationId, name, town, shown}], version}`; PUT `{enabled, hidden: [locationId], version}` — an id outside the organisation is `422 hidden`; shares the version of `/orgs/:o/settings` (`409 STALE_VERSION`); audited `settings.siblings` |
| — | reservation writes at a location | — | — | block B22c (register DR-75 a): a reservation write (`reservation.create`, `.modify`, `.cancel`, `.overbook`, `.service`, `table.assign`, `table.lock`) held only through an organisation-wide membership also needs `reservation.group_manage` there (`403` otherwise); a membership at the location or a Guestit grant is enough on its own. Every staff audit event carries `actorScope` (`location`, `organisation`, `platform`) |
| — | `GET /public/book/:slug` | — | — | block B22c: also `siblings` — `[{name, publicSlug, town}]` of the organisation's other suggested locations (empty when switched off); shown on the public page from block B37 |
| — | `GET /public/book/:slug` · `GET /manage/:token` | — | — | block B37 (register DR-77): the location also answers `publicBooking` (`open` or `closed`) and `captcha: {provider}` (`unconfigured` or `test`, from `CAPTCHA_PROVIDER`); the manage view's `location` adds `timeZone`. Used by the public booking pages `/book/<slug>` and `/manage/<token>` (ADR 0012) |
| GET · PUT/DELETE | `/orgs/:o/notification-templates` · `/orgs/:o/notification-templates/:key/:locale` | session | `settings.modify` (org) | HQ's e-mail texts (block B22b; SET-005; register DR-74 g): every message in Dutch and English with its `source` and the built-in text as `inherited`; PUT `{subject, body, version}` (version 0 creates; `409 STALE_VERSION`; a placeholder the message does not offer answers `422 unknown_placeholder`); DELETE goes back to the built-in text; audited `template.update` / `template.revert`; an unknown key or locale answers `404` |
| GET · PUT/DELETE | `/…/:l/notification-templates` · `/…/:l/notification-templates/:key/:locale` | session | `settings.modify` | the location's e-mail texts: own text, else HQ's, else the built-in text (`source` `location`, `organisation` or `default`); the same PUT and DELETE rules |
| GET | `/…/:l/notifications?reservationId&status&before&limit` | session | `reservation.read` | the notification log (block B22b; DR-74 f): newest first, `limit` 1–200 (default 50), `next` is the `before` of the next page; the recipient masked, a send error as a short class, never a text or an address. Since block B36 a message can be `undelivered`, `skipped` with `opted_out`, and carries `deliveredAt` (the provider's report time) |
| — | `GET/PUT /…/:l/settings` | — | — | block B22b: also `smsEnabled` (default false), `reminderEnabled`, `reminderMinDays` (1, 2, 3, 7), `cancellationEmailEnabled`, `waitlistOfferEmailEnabled`. Waitlist entries (`POST`/`PATCH /…/:l/waitlist`) take an optional `email` and a `language` (DR-74 i) |
| GET · POST · PUT/DELETE | `/…/:l/tags?kind` · `/…/:l/tags/:id` | session | `reservation.read` (list), `settings.modify` (changes) | reservation attributes and guest characteristics (block B22a); a rename rewrites the stored names in one transaction; a name in use answers `409 TAG_IN_USE` on delete |
| — | `POST`/`PATCH /…/:l/reservations`, `POST /public/book/:slug/reservations` | — | — | block B22a: an optional `offerId`, checked by the server (day, window, party, period, active, online for the public channel) — `422 offerId` with the reason; the public booking needs a phone while `widgetAskPhone` is on (`422 guest.phone required`) |
| GET | `/…/:l/availability?date&pax&channel` | session | `reservation.read` | **indicative** bookable times of a calendar date: day status, `partyRoute` (`book`, `request`, `too-large`), each time with the stay offered (block B14; register DR-65). Never a confirmation: booking re-checks under the capacity lock and may answer `CAPACITY_CHANGED`. The public route `/public/book/:slug/availability` calls the same service (block B37). No guest data |
| GET | `/…/:l/availability/month?month&pax&channel` | session | `reservation.read` | **indicative** day status per date (`bookable`, `closed`, `full`, `outside`), the location's today and, online, the last date within the horizon (block B14) |
| GET | `/…/:l/operational-day?businessDate` | session | `reservation.read` | services, totals, conflicts. Since block B09: the services of the business date (default: the location's current business date, `today`) in priority order (earliest start, shortest, id), each with its `serviceKey` (`businessDate|serviceId`), local times and UTC instants in the location's zone, capacity mode, and per channel the window after exceptions and week policy with its `source` (`exception|policy|service|inactive`) and `clamped`. Archived services are left out. Totals and conflicts are added in blocks B12 and B13 (register DR-55) |
| GET | `/…/:l/reservations?businessDate&status&zone&q&unassigned` | session | `reservation.read` | list (block B15). Block B18: also `from`/`to` (at most 14 business dates) or `businessDate` plus `serviceId` (arrivals after midnight included) — the "to be assigned" work list with `unassigned=true`; every reservation carries `assignment` (`id`, `state`, `locked`, `origin`) or `null` (register DR-71) |
| POST | `/…/:l/reservations` | public (widget) or session | `reservation.create` | **authoritative** capacity check; block B15: answers `ReservationResult` (`reservation`, `overridden`, `guestLink`); contact, note and tags; links the guest profile only on a clean match (DR-67) |
| GET | `/…/:l/reservations/:id` | session | `reservation.read` | detail (conflicts arrive in block B17; DR-67) |
| PATCH | `/…/:l/reservations/:id` | session | `reservation.modify` (+ `.overbook` on override, `table.assign` on table change) | recomputes everything; body `{version, patch}`; stale version `409 VERSION_CONFLICT` (block B15) |
| POST | `/…/:l/reservations/:id/cancel` | session | `reservation.cancel` | idempotent |
| POST | `/…/:l/reservations/:id/no-show` | session | `reservation.cancel` | block B17 (human review #2): a confirmed reservation whose visit has not started; frees the table and records the no-show fee (nothing is charged, RES-005); answers `Reservation` |
| POST | `/…/:l/reservations/:id/restore` | session | `reservation.cancel` | block B17: a cancellation or no-show back to confirmed after the full check; `409 CAPACITY_CHANGED` leaves it as it was; answers `ReservationResult` |
| POST | `/…/:l/reservations/:id/confirm` | session | `reservation.modify` (+ `table.assign` naming a table, `.overbook` on override) | block B17: confirm a request (RES-014) with the full check, optional `seat` and `override`; answers `ReservationResult` |
| POST | `/…/:l/reservations/:id/visit` | session | `reservation.service` | visit status: arrived, seated, done (Floor Staff may) |
| POST | `/…/:l/reservations/:id/redemptions` | session | `reservation.service` | record a reward as used (FEAT-007) |
| POST | `/…/:l/holds` · DELETE `/…/:l/holds/:id` | session | `reservation.create` | short-lived hold while booking (T11). Since block B12: `POST` with `date`, `time` (+ `occurrence`), `partySize`, `channel`, exactly one of `seatId` (table or combination) and `zoneId` (without a table), optional `durationMinutes` and `requiredAttributes`; runs the full capacity check under the lock and answers `201` with `expiresAt` (now + the location's hold length, default 10 minutes), or `409 CAPACITY_CHANGED`. `DELETE` releases: `204`, also for an expired or released hold; `409 HOLD_CONSUMED` once it became a reservation (register DR-04, DR-60, DR-61) |
| GET/PUT | `/…/:l/capacity-settings` | session | `capacity.modify` | the location's capacity settings (block B12; register DR-60): `serviceCap` (the limit of services with capacity `inherit`), `arrivalSlotMinutes`, `arrivalMaxPerSlot`, `arrivalWindows` (per weekday, both ends inclusive, no overlaps), `overbookingEnabled` (the CAP-004 master switch), `holdMinutes`; `PUT` with `version` (0 while the defaults apply), audited as `capacity.settings_updated`. Defaults: every limit off, overbooking off, holds of 10 minutes. Changing them never moves or cancels a reservation |
| GET | `/…/:l/waitlist?businessDate` | session | `reservation.read` | open waitlist entries, priority first then longest waiting (block B17; DR-68) |
| POST | `/…/:l/waitlist` · PATCH `/…/waitlist/:id` (with `version`) | session | `reservation.create` | put a guest on the list (wanted time defaults to now plus the quoted wait or 30 minutes); change it (block B17) |
| POST | `/…/waitlist/:id/offer` · `/answer` · `/convert` · `/remove` | session | `reservation.create` (+ `table.assign` for an offer) | offer the best free table now (recorded only, no message until block B22; needs a phone); the answer — `accepted` books now with the guest seated, on another table when the offered one was taken, or `lapsed`; `declined`/`expired` withdraw the offer; convert books at the wanted time; remove keeps the entry (block B17; DR-68) |
| CRUD | `/…/:l/zones`, `/tables`, `/table-combinations`, `/table-blocks` | session | `settings.modify` | floor. Since block B10: `GET` (`?zoneId&includeArchived`), `POST`, `PUT /:id` with `version` (`archived: true` archives) and `DELETE /:id`. Delete is refused with `409 ZONE_IN_USE`, `TABLE_IN_USE` or `COMBINATION_IN_USE` while something refers to the object. Tables: `seats`, `minParty`, `shape` (`round|square|rectangle`), `excluded` (not proposed automatically), `attributes` from `window|wheelchair|quiet`; a table in a combination cannot change zone (`409 TABLE_IN_COMBINATION`). Combinations: at least two live tables of the combination's zone, linked only through `tableIds`. Blocks: `from` and `until` as local moments in the location's zone (`422 nonexistent-local-time` / `ambiguous-local-time`), stored as UTC instants; overlapping blocks of one table are `409 BLOCK_OVERLAP`; `GET ?from&to&tableId`, from the location's today by default (register DR-56, DR-57) |
| PUT | `/…/:l/zones/:id/overbooking` | session | `capacity.modify` | the zone's overbooking margin, whole percent 0–30, for bookings without a table, with `version` (block B10; CAP-004; register DR-56) |
| GET | `/…/:l/floor?date&includeArchived` | session | `reservation.read` | the floor model in one call: zones, tables, combinations and the blocks overlapping the local date (default: the location's today) (block B10; register DR-57) |
| CRUD | `/…/:l/services`, `/service-exceptions` | session | `settings.modify` | services and channel policy. Since block B09: `GET` (`?includeArchived=true`), `POST` and `PUT /services/:id` with `version`. A service has an explicit `capacity` (`inherit|own|unlimited`) and a policy per channel (`inherit|own|closed`); a window outside the service is `422 outside_service`. `active: false` closes the service on every channel; `archived: true` archives it, and nothing is deleted. Exceptions: `kind` `close|amend`, the channels they apply to, at most 366 days; in an `amend` each service is `inherit|override|closed`, and a service that is not listed is closed. `GET ?from&to&includeArchived` lists them, from the location's calendar date by default. `409 STALE_VERSION` (register DR-54, DR-55) |
| GET/PUT | `/…/:l/service-settings` | session | `settings.modify` | stay duration and turn time (SVC-007): the default stay, min–max per party size, custom rules per party size, weekdays and time window; the auto-checkout margin (0 = off). The defaults come with `version: 0` until the first save; `PUT` replaces everything with the version last read (block B09; register DR-54) |
| GET/POST | `/orgs/:o/guests?q&limit&cursor` · GET/PUT `/orgs/:o/guests/:id` | session | `guest.read` / `guest.modify` (per location) | guests, organisation-wide (HQ-005): a grant at any location reaches the organisation's guests, location data only for the reached locations; search on part of the name, the start of the email or phone digits, keyset cursor; the email is unique per organisation (409 `GUEST_EMAIL_EXISTS`), the phone is normalised to E.164 with the organisation's country (422 `invalid_phone`) and may be shared — more than 3 live guests = `phoneShared`; PUT with `version` (409 `STALE_VERSION`, `GUEST_NOT_LIVE`) (block B08; register DR-26, DR-52, DR-53) |
| POST | `/orgs/:o/guests/:id/consent-events` | session | `guest.modify` (per location) | consent or opt-out as a new event; the state is derived, events never change (block B08) |
| POST | `/orgs/:o/guests/:id/merge` · `/orgs/:o/guest-merges/:mergeId/undo` | session | `guest.merge` (per location) | merge another profile into this one with a `reason`; version-checked on both; undo from the audit record, refused once the survivor changed (409 `MERGE_CHANGED_SINCE`, `MERGE_ALREADY_UNDONE`) (block B08) |
| POST | `/orgs/:o/guests/:id/export` | session | `guest.export` (per location) | data-subject export of one guest as JSON (profile, merged profiles, consent history) with a `reason`, audited (block B08; DR-52) |
| GET | `/…/:l/reports/*` · `?scope=org` | session | `report.read` | reporting. Block B21a (register DR-88): `GET /…/:l/reports/summary?from&to` (business dates, at most 366 days) answers `LocationReport {locationId, from, to, figures, guestsPerWeekday, arrivals, sources, days: [{date, booked, expectedGuests, guests, noShows, cancellations, occupancy, services: [{serviceId, name, reservations, guests, occupancy, turns}]}]}`; `figures` gives each rate with its count and denominator (`{count, of, rate}`, `rate` null without a denominator), the stay with its source (`measured`\|`planned`), planned occupancy in seat-hours, turns and repeat visits. No revenue figure is part of the answer (DR-02). The organisation scope is the organisation route `GET /orgs/:o/reports/summary?from&to` (report.read at organisation scope; a location membership `403`), answering `OrganisationReport {organisationId, from, to, locations: [{locationId, name, figures}], total}`; `to` before `from` or more than 366 days `422`. Block B21b (DR-88 c, DR-89): `GET /…/:l/reports/optimizer?from&to` (report.read) answers `OptimizerKpis {locationId, from, to, seatUtilization, fragmentation, turnEfficiency, rejectedDemand, capacityUtilization, durationError, acceptance, overrides, capacityUnlocked, noShowCalibration: {predictions, buckets: [{from, to, predictions, predicted, actual}]}, modelVersions}`, the same period rules and `422` |
| POST | `/…/:l/imports` · GET `/imports/:id` · POST `/imports/:id/map|validate|dry-run|commit|rollback` | session | `import.execute` | see `../ai/IMPORT-PIPELINE.md` |
| GET | `/orgs/:o/audit?entity&actor&locationId&from&to&limit&cursor` | session | `audit.read` (per location) | audit log, newest first; organisation-wide `audit.read` sees every event, location-level only its locations' events; window ≤ 366 days (default 30), pages of 50 (≤ 200), keyset cursor (block B07; register DR-48, DR-49) |
| GET/POST/PATCH | `/orgs/:o/reservations` (with `locationId`) | session | `reservation.group_manage` (org) | HQ actions across locations (decision B8) |
| POST | `/…/:l/imports` | session | `import.execute` | upload a file; starts the job |
| POST | `/…/:l/imports/:id/analyze` | session | `import.execute` | source analysis + schema discovery |
| POST | `/…/:l/imports/:id/map` | session | `import.execute` | record the AI mapping proposal or a manual mapping |
| GET | `/…/:l/imports/:id/exceptions` | session | `import.execute` | exceptions, grouped by cause |
| POST | `/…/:l/imports/:id/resolve` | session | `import.execute`, `guest.merge` | confirm merge decisions |
| POST | `/…/:l/imports/:id/dry-run` | session | `import.execute` | preview with figures and consequences |
| POST | `/…/:l/imports/:id/commit` · `/rollback` · `/resume` | session | `import.execute` | write, roll back, resume |
| GET | `/…/:l/imports/:id/report` | session | `import.execute` | validation and reconciliation report |
| POST | `/…/:l/assignments/feasible` | session | `table.assign` | valid assignments (constraint engine). Block B18: body `{reservationId}`, read only (Idempotency-Key as every POST), answers `FeasibleList` — the seats free at the reservation's own time, best first (`best`, `excluded`, `belowMinimum`, `spare`) and the reasons when there are none; `409` for a cancelled, no-show or finished reservation |
| POST | `/…/:l/assignments/plan` | session | `table.assign` | plan for a service (advice). Block B19: body `{date, serviceId}`, read only (Idempotency-Key as every POST), answers `Plan` — `planId`, `optimizerVersion`, `cutoffAt`/`cutoffPassed`, the `weights` used, `score`/`current`/`firstFit` (each a `PlanScore`), `moves`, `unchanged`, `fixed` (`locked`/`final`/`cutoff`) and `unseated`; `422 no-service` when the service does not run that date; `503 OPTIMIZER_UNAVAILABLE` beyond the hard time budget |
| POST | `/…/:l/assignments/plan/apply` | session | `table.assign` | block B19: applies the moves staff accepted from a plan, in one transaction — body `{planId, optimizerVersion, date, serviceId, moves: [{reservationId, reservationVersion, assignmentId, toSeatId}]}` (1–500), answers `ApplyPlanResult {planId, applied, reservations}`; any deviation `409 STALE_PLAN` with details, nothing moved |
| GET | `/…/:l/assignments/recommendations?date` | session | `table.assign` | recommendations with explanation. Block B20 (register DR-86): computed on demand from the block B19 plan of each service that runs on `date`, answers `RecommendationList {date, services: [{serviceId, name, planId, cutoffPassed, trigger {kind, at, reservationId}, recommendations: [{id, planId, optimizerVersion, date, serviceId, moves, reason, effect {total, components}}], ignored, lockCost, unavailable}]}`; a service beyond the time budget answers `unavailable: true` (the list itself still answers `200`); read only |
| POST | `/…/:l/assignments/recommendations/ignore` | session | `table.assign` | block B20: records an ignored suggestion — body `{planId, optimizerVersion, date, serviceId, trigger, moves: [{reservationId, reservationVersion, toSeatId}]}` (1–50), answers `{ignored}`; a decision-log entry per move and audit `optimizer.recommendation_ignored`; hidden until the plan changes (DR-86 c); an unknown reservation `404` |
| POST | `/…/:l/assignments/:id/lock` · `/unlock` | session | `table.lock` | lock, unlock (block B20: a suggestion is applied through `POST …/assignments/plan/apply` with its moves and `trigger`, not a separate `/:id/apply` — register DR-86). Block B18 builds lock and unlock: body `{version}` (the reservation's), answers `Reservation`; lock makes the assignment final; audited `reservation.lock`/`reservation.unlock`; a change that would re-seat a locked reservation answers `409 ASSIGNMENT_LOCKED` (register DR-71 b) |
| GET | `/…/:l/walk-ins/options?partySize` | session | `reservation.read` | block B18: the free seats now for a walk-in, best first (at most six), with the arrival time and stay; `422 walkins/off` when the setting is off (register DR-71 d) |
| POST | `/…/:l/walk-ins` | session | `reservation.create` (+ `table.assign`) | block B18: a walk-in seated now — `partySize`, optional `seat` (else the best free one), `guest` (a phone needs a name), `language`, `note`, `override`; answers `201 ReservationResult`; source `walkin`, channel counter, a final staff assignment |
| GET | `/…/:l/assignments/:id/explain` | session | `reservation.read` | candidates, discard reasons, score components. Block B20: answers `Explanation {assignmentId, reservationId, source: recorded\|now, decision, seat, origin, candidates, constraints, weights}` — the recorded decision, or for an assignment without one the analysis computed now; unknown or malformed id `404` |
| GET/PUT | `/orgs/:o/optimizer/config` | session | `optimizer.configure` (organisation) | block B19: the organisation's defaults (HQ) — `weights` (every component), `cutoffMinutes` (0–1440, default 120), `mode` `advice`, `components` (which are computed), `version`; PUT body `{weights, cutoffMinutes, version}`; a weight above 0 for a component not yet computed `422 component_unavailable`; `409 STALE_VERSION`; audited `optimizer.configure` |
| GET/PUT | `/…/:l/optimizer/config` | session | `optimizer.configure` | weights and cutoff; suggestions always need staff confirmation (decision B11). Block B19: each value as `{value, source: organisation|location, organisation}` (block B22a inheritance); PUT body `{overrides: {weights \| null, cutoffMinutes \| null}, version}` — null follows HQ; weights are overridden as one set |
| GET | `/…/:l/optimizer/decisions?from&to` | session | `audit.read` | decision log. Block B20: business dates `from`–`to` of the reservations, optional `reservationId`, `limit` (1–200, default 50), `cursor`; oldest first; answers `DecisionPage {items: OptimizerDecision[], nextCursor}`; `to` before `from` or a broken cursor `422`; no personal data |
| GET | `/…/:l/predictions?date&kind` | session | `prediction.read` | advisory predictions of one business date (block B21b; PRED-001..005; register DR-89): `Predictions {locationId, date, modelVersion, reservations: [{reservationId, partySize, duration: {minutes, source, samples, plannedMinutes}, noShow: {probability, source}, cancellation: {probability, source}}], demand: [{time, guests}], expected: {reservations, noShows, cancellations}, baseline: {historyFrom, historyTo, noShow, cancellation, durations}}`; `source` is `model`\|`baseline`\|`default`, a chance is null without history; `kind` (`duration`, `demand`, `no_show`, `cancellation`) narrows the answer; a bad date or kind `422`. Predictions never change availability or a booking (DR-89 a, b) |
| GET · POST | `/…/:l/reservations/:r/attachments` | session; POST + `Idempotency-Key` | `reservation.read` · `reservation.modify` | reservation attachments (block B30; FEAT-005; ADR 0018; register DR-91). GET answers `AttachmentList {items: [Attachment], limits: {perReservation, perLocationBytes, maxFileBytes}, locationBytes}`; `Attachment {id, reservationId, filename, contentType, sizeBytes, scanStatus, uploadedBy: {id, name} \| null, createdAt}`. POST takes the raw file bytes (`Content-Type` one of the four types or `application/octet-stream`, `?filename=`), answers `201 AttachmentUploadResult {attachment, duplicate: false}` or `200` with `duplicate: true` for the same bytes; `413 ATTACHMENT_TOO_LARGE`, `415 ATTACHMENT_TYPE` (bytes or declared type), `422 ATTACHMENT_EMPTY`\|`ATTACHMENT_MALFORMED`\|`ATTACHMENT_LIMIT_RESERVATION`\|`ATTACHMENT_LIMIT_LOCATION`; `503 ATTACHMENTS_UNAVAILABLE` without storage |
| GET | `/…/:l/attachments/:a/link` · `/…/:l/attachments/:a/content?token` | session | `reservation.read` | a 5-minute link for the signed-in user (`AttachmentLink {url, expiresAt}`; audited as a view) and the content behind it, served by the api with `nosniff`, `private, no-store` and a sandboxing CSP; only a `clean` file (`409 ATTACHMENT_SCANNING`\|`ATTACHMENT_BLOCKED`); a bad, expired or other user's token `404` (block B30) |
| DELETE | `/…/:l/attachments/:a` | session + `Idempotency-Key` | `reservation.modify` | soft delete, `204`, audited; hidden at once, never downloadable again (block B30; DR-91 d) |
| GET | `/manage/:token` · POST `/manage/:token/cancel` | token | rate limited | guest self-service (block B15): view and free cancellation up to and including `cancelHours` before arrival, else `409 CANCEL_WINDOW_CLOSED`; the link ends with the planned visit (`410 MANAGE_LINK_EXPIRED`); unknown token `404`; the token is never logged (DR-67) |
| POST | `/orgs/:o/users/invite` · DELETE `/memberships/:id` | session + step-up | `user.manage`; only roles you hold, within your scope (DR-46) | team: invite `{email, name, roleKey, locationId?}`, revoke (block B06; DR-45, DR-47) |

## POST /reservations — in full

**Request**
```json
{ "requestId":"01J9…", "date":"2026-09-26", "time":"00:30", "occurrence":null, "partySize":4,
  "holdId":null, "language":"nl", "reservationTypeId":null, "occasion":null,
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

Local date and time are interpreted in the location's IANA zone (ADR 0016): a
non-existent time returns `422 nonexistent-local-time`; an ambiguous time
without `occurrence` (`first|second`) returns `422 ambiguous-local-time` with
both options. A `holdId` is consumed atomically; an expired hold returns
`409 HOLD_EXPIRED` with fresh offers.

**Errors:** `422` with validation codes · `409 CAPACITY_CHANGED` when
capacity disappeared between looking and writing · `409 HOLD_EXPIRED` · `403`
without permission · `404` for a location or table outside the scope.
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
  Block B20: the reason is a code (`seat-unassigned`, `less-waste`,
  `fewer-combinations`, `less-fragmentation`, `keeps-capacity`,
  `preference`) that the screen turns into a sentence from the locale files.
- If the optimizer fails or exceeds its time budget,
  `plan` returns `503 OPTIMIZER_UNAVAILABLE` and `recommendations` marks the
  service `unavailable` (block B20; register DR-86); the UI shows
  ordinary manual assignment (`../architecture/ARCHITECTURE.md` §Failure
  modes).
- `apply` is always a staff action: the optimizer never applies a plan by
  itself, and a confirmed assignment is never moved silently (decision B11).
- New conflict codes: `ASSIGNMENT_LOCKED`, `DUPLICATE_IMPORT`,
  `OPTIMIZER_UNAVAILABLE`, `MERGE_CONFIDENCE_TOO_LOW`.

**Block B19 as built (register DR-85).** The score is an explicit sum of
weighted components, higher is better (a component to minimise counts
negatively); every `PlanScore` lists each component's `value`, `weight`,
`direction` and `contribution`. Units: `seatWaste` empty seat-hours
((seats − party) × stay in hours); `combinationCost` tables joined beyond the
first; `moveCount` reservations moved off their current table;
`fragmentation` idle hours on a table inside the service in gaps too short for
a new stay (shortest stay plus turn time); `futureValue` usable free hours per
table × its scarcity (1 / tables with the same seats); `guestPreference`
wanted attributes the seat offers. `seatUtilization`, `turnEfficiency`,
`walkInBuffer` and `serviceLoad` stay at weight 0 until block B21. The plan is
deterministic: the same input and `optimizerVersion` give the same plan and
`planId` (a name-based UUID of the input). It seats confirmed, expected
reservations of the service without a table and moves provisional, unlocked
ones before the cutoff; final, locked and (after the cutoff) provisional tables
are planned around and listed in `fixed`. Apply is stateless: the client sends
back the moves it accepts. Under the capacity lock it re-reads every
reservation and answers `409 STALE_PLAN` with one detail per deviation —
`optimizer-version`, `version`, `status`, `assignment`, `locked`, `final`,
`cutoff`, `service`, `seat`, `unchanged`, or the constraint engine's reason
(`occupied`, `attribute-missing`, …) for the whole new arrangement. Applied
tables carry origin `optimizer`, the `planId` and the `optimizerVersion`; they
are provisional before the cutoff and final after it. Each move is audited
`reservation.update`, the plan once `optimizer.plan_applied`; no personal data.
The time budget is 2 s soft (logged) and 5 s hard (`503`).

## Integration endpoints — behaviour (ADR 0015)

- **Inbound only.** No endpoint writes to the third-party .NET system or to a
  POS. Provider fields are mapped to internal models inside the adapter.
- **POS events:** authenticated per connection; replay-safe on
  `(connectionId, externalEventId)`; a walk-in event creates a local walk-in
  reservation (`source=walkin`, `sourceDetail=pos`); malformed or unknown events
  are rejected and logged. Event payloads are unverified (register DR-03): until
  verified in a sandbox, the endpoint stays disabled in production.
- **Messaging webhooks:** provider signature checked; idempotent on the
  provider's event id; update delivery status and the SMS usage ledger only.
- **External restaurant data:** fetched by the worker on a schedule; there is no
  inbound endpoint from the third-party system unless its documentation offers
  notifications (register DR-02).
