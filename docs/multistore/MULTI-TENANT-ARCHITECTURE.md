# Multi-tenant and multi-store

Version 2.0 (2026-11-11): Guestit Reservations owns its organisations and
locations in its own database (ADR 0013). Restaurants get there through three
channels (decision B4); HQ users may act across their group (decision B8).

## Hierarchy

```mermaid
flowchart TD
  O[Organisation / HQ] --> L1[Location A]
  O --> L2[Location B]
  L1 --> S1[Services / shifts]
  S1 --> C1[Channels: online / counter]
  C1 --> R1[Reservations]
  O --> G[Guests — organisation-wide]
  G -.link.- R1
```

A single restaurant is an organisation with one location. A group ("restaurant
group" in decision B8) is an organisation with several locations, dozens to
hundreds. There is no separate "single store" mode: one location is the trivial
case of the same model.

## How an organisation comes into existence (decision B4)

Three channels, all through one onboarding service in the Onboarding module, so
the rules (validation, duplicate detection, owner membership, audit) exist once:

1. **Guestit Admin creates it** in the Guestit Admin console (`organisation.create`)
   — available first (block B27).
2. **The restaurant registers itself** online with a verified email address and
   starts a 30-day trial (FEAT-002, B5) — after the core works and before public
   marketing (block B28).
3. **Imported and linked from the third-party restaurant system**, once its API
   is verified (register DR-02): a Guestit Admin verifies each link (decision B6,
   block B34).

Possible duplicates (same name and town, same external record, same owner
address) are detected in all three channels; the user is offered an invitation
or a link to the existing organisation instead of a second one.
Since block B04 the service is `OnboardingService`
(`apps/api/src/modules/onboarding/`), the only code that creates an
organisation (`npm run tenancy:check`). It creates the organisation and its
first location in one transaction; the three duplicate signals are pluggable
sources (register DR-37).

## Scope per entity — and why

Not everything blindly gets a `locationId`. The deliberate choice per entity:

| Entity | Scope | Why |
|---|---|---|
| Organisation | — (root) | the tenant itself |
| Location | `organisationId` | a location belongs to one organisation |
| User | global (identity) | the same person can work for several organisations; identity is not tenant-bound |
| Membership | `userId` + `organisationId` (+ optional `locationId`) | links a person to a tenant and sets the scope of roles |
| Role / Permission | `organisationId` for custom roles; platform for standard roles | HQ may create its own roles without touching other tenants |
| Session | `userId` (+ active `organisationId`) | the session belongs to the person; it carries the active tenant |
| Service (week service) | `locationId` | opening hours differ per location |
| ServiceException | `locationId` | a closure applies to one location |
| Zone, Table, TableCombination | `locationId` | the physical room |
| Reservation | `locationId` (+ derived `organisationId`) | a guest sits in one room; organisation reporting goes through the location |
| Guest | `organisationId` | a group's guest may be recognised in every location (HQ-005) |
| GuestLocationData (notes, attributes per location) | `organisationId` + `locationId` | one location's preferences are not automatically relevant elsewhere |
| Setting | `organisationId` (default) and/or `locationId` (override) | inheritance, see below |
| Offer, EmailTemplate | `locationId`, optionally inherited from `organisationId` | HQ can standardise, a location may deviate |
| ImportJob / ImportRecord | `organisationId` + `locationId` | an import touches one location, but HQ wants oversight |
| AuditEvent | `organisationId` + `locationId` (nullable for HQ actions) | HQ actions have no location |
| Notification | `locationId` | sent on behalf of a location |
| TrustedDevice | `locationId` | a shared device belongs to one room |
| TrialState | `organisationId` | the trial is per customer |
| ExternalRestaurantLink | `organisationId` + `locationId` | links a location to its record in the third-party system |
| PosConnection, PosEvent | `locationId` | a POS serves one room |
| ReservationAttachment | `organisationId` + `locationId` | files follow their reservation |
| BookingExperience, Redemption | `locationId` | experiences are per location |

**Rule:** every table with operational data has `location_id NOT NULL`; every
table with tenant-wide data has `organisation_id NOT NULL`. Tables with
neither (identity only) are named explicitly; a new table without scope
requires a decision in review.

**Global tables (block B05; register DR-43).** A user may belong to several
organisations and signs in before any tenant is chosen, so the identity tables
are global: `user_`, `password_credential`, `staff_pin`, `session`,
`one_time_token`, `pin_failure`, `auth_attempt`, plus `email_outbox` and
`platform_audit_event`. They carry no tenant scope and no tenant policy; the
application role cannot delete from them and the audit and outbox tables are
insert-only. `scripts/check_tenancy.py` and the schema test list them exactly,
so a new unscoped table fails until it is reviewed. `trusted_device` and
`audit_event` are tenant tables with row-level security. Block B06 adds the
global, read-only catalogue `permission`, `role` and `role_permission` (an
organisation's own roles are visible only inside it) and `platform_membership`
(Guestit roles, read-only until block B27); `membership` is a tenant table with
row-level security.

## Enforcing isolation (not "remembering" it)

1. **Request context.** Every request carries an authenticated `userId`, an
   active `organisationId` and, where applicable, a `locationId` from the
   path. The context is built once and passed through the whole call chain.
   Since block B04 the global `AccessGuard` builds it
   (`apps/api/src/modules/tenancy/`): every route declares `@Public()` or
   `@RequirePermission(...)` (a route scan proves it), the guard authorizes
   identity, scope and permission **before** the handler loads anything, and
   the frozen context reaches the handler through `@Ctx()`. Background jobs
   have no request: their data carries an explicit scope, and the worker
   refuses to start a job without one (`packages/backend/src/jobs/scoped-job.ts`,
   used by the job runtime since block B07).
2. **Repository layer.** All queries go through repositories that add scope
   automatically. Raw SQL without scope is forbidden and treated as a BLOCKER
   in review. Since block B04 every tenant repository extends
   `ScopedRepository`, which opens the transaction with the tenant context and
   adds the scope condition itself.
3. **Row Level Security** in PostgreSQL as the second lock: policies on
   `organisation_id` and `location_id`, driven by session variables. A
   forgotten `WHERE` still leaks nothing. Since block B03 the API sets
   `app.organisation_id` and `app.location_id` per transaction with
   `withTenantContext` (`packages/backend/src/database/tenant-context.ts`), and
   policies read them through `app_current_organisation_id()` and
   `app_current_location_id()` — NULL without a context, so nothing matches.
4. **Authorize before lookup.** On `/reservations/:id` the scope is determined
   first and the record loaded after; an id from another tenant returns
   **404**, not 403, so existence does not leak (IDOR/BOLA,
   `../security/THREAT-MODEL.md`).
5. **Tests.** Every module gets an isolation test: a user of organisation A
   gets 404/403 on B's data. Mandatory in B04 and repeated in B26.

## HQ access

- An HQ user has an organisation-level membership with a role carrying
  `scope = all organisation locations`
  (`../security/AUTHORIZATION-MATRIX.md`).
- HQ sees cross-location reporting (REP-004) and can set configuration at
  organisation level.
- HQ users with `reservation.group_manage` may **create, edit and cancel
  reservations at every location** of their organisation (decision B8). Each such action
  is audited with the HQ actor and the target location. Without that permission
  HQ only reads.

## Configuration: inheritance and override

```
organisation default  →  location override  →  effective value
```

- Inheritable: reservation rules (lead, horizon, maximum party), cancellation
  window, email templates, offers, widget styling, and default service
  templates.
- Never inheritable (always local): zones, tables, combinations, concrete
  opening hours and exceptions, and reservations themselves.
- An override is an explicit row (`ConfigOverride`), not a copied value: that
  keeps visible what comes from HQ and what was changed locally.
- For an inherited value the UI shows "from HQ" with the option to deviate
  locally and to fall back to HQ.
- *As built in block B22a (register DR-73, interpretation 2):* the
  organisation default is the `organisation_settings` row; a location's
  override is its own non-null value in its settings row (null = from HQ),
  and an organisation offer is switched off for one location with an
  `offer_location_off` row. Inherited in block B22a: lead, horizon, online
  maximum party, cancellation window, widget styling and offers; templates
  follow in block B22b.

## Cross-location

- **Reporting:** aggregatable across locations within one organisation
  (REP-004).
- **Guests:** organisation-wide; a guest who dines in Haarlem is recognised in
  Utrecht. Notes meant for one location only live in `GuestLocationData`.
- **Reservations across locations (decisions B8, B15):** a reservation always belongs to
  exactly one location. In V1:
  - the public booking page suggests the group's **other locations** with links
    (for example when a date is full);
  - authorised HQ staff create, edit and cancel reservations at any location of
    the group (above).
  Whether V1 also gets a **unified search across locations** is open (register
  DR-01); it is not built until decided.
- *As built in block B22c (register DR-75):* HQ's area in the staff app
  (Hoofdkantoor: Overview, Locations, Sibling links) for organisation-wide
  memberships. The overview is a read-only day list over every location with
  a week strip of covers (`GET /orgs/:o/reservations`, `…/week`); a booking
  opens in its location's workspace, where HQ acts through the normal routes
  and only with `reservation.group_manage`. Sibling links are on by default
  per organisation, each location can opt out, and the public page receives
  them from `GET /public/book/:slug` (shown from block B37). Archiving a
  location is not built yet (DR-75, open item).

## Auditing and tenancy

Every audit event carries `organisationId` and (where applicable)
`locationId`. HQ sees all events of its organisation; a location manager only
those of their location. Since block B22c each staff event also carries
`actorScope` — `organisation` marks a change HQ made at a location (register
DR-75 b); the reservation history shows it as "via het hoofdkantoor".

## Models, weights and decision logs (AI and optimizer)

| Component | Scope | Why |
|---|---|---|
| `OptimizerConfig` (weights, cutoff, mode) | `organisationId` as default, `locationId` as override | locations differ in layout and peak times |
| `OptimizerDecision` (decision log) | `organisationId` + `locationId` | operational evidence belongs to the location |
| `Prediction` and models | trained per organisation, applied per location | behaviour differs per location; other organisations' data must not leak in |
| `ImportJob` and derivatives | `organisationId` + `locationId` | an import touches one location |
| Mapping templates for a source | `organisationId` | a group often migrates every location from the same system |

**Organisation level:** shared configuration, default weights, mapping
templates and models trained on the organisation's own data.
**Location level:** stay duration, floor layout, peak times, no-show patterns,
opening hours and operational rules.

Data from different organisations is not combined uncontrolled. Learning across
restaurants uses only appropriately anonymised data, is **opt-in and off by
default** (decision B12). The AI interpretation layer receives
data from exactly one organisation and one location per call.
