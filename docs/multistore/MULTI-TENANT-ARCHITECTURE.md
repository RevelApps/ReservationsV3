# Multi-tenant and multi-store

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

A single restaurant is an organisation with one location. A group has dozens
to hundreds. There is no separate "single store" mode: one location is the
trivial case of the same model.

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

**Rule:** every table with operational data has `location_id NOT NULL`; every
table with tenant-wide data has `organisation_id NOT NULL`. Tables with
neither (identity only) are named explicitly; a new table without scope
requires a decision in review.

## Enforcing isolation (not "remembering" it)

1. **Request context.** Every request carries an authenticated `userId`, an
   active `organisationId` and, where applicable, a `locationId` from the
   path. The context is built once and passed through the whole call chain.
2. **Repository layer.** All queries go through repositories that add scope
   automatically. Raw SQL without scope is forbidden and treated as a BLOCKER
   in review.
3. **Row Level Security** in PostgreSQL as the second lock: policies on
   `organisation_id` and `location_id`, driven by session variables. A
   forgotten `WHERE` still leaks nothing.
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
- HQ **cannot** simply mutate a location's reservations unless the role
  explicitly allows it; that is a separate permission, not an automatic right.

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

## Cross-location

- **Reporting:** aggregatable across locations within one organisation
  (REP-004).
- **Guests:** organisation-wide; a guest who dines in Haarlem is recognised in
  Utrecht. Notes meant for one location only live in `GuestLocationData`.
- **Reservations across locations:** not supported. A reservation belongs to
  exactly one location. **DECISION REQUIRED** (D7) if a group later wants
  "book with us at another location": options are (a) refer with a link,
  (b) a central search across locations, (c) full cross-location availability.
  Recommended default: (a), because it does not touch the capacity rules.
  Blocks: B22 only if it comes into scope.

## Auditing and tenancy

Every audit event carries `organisationId` and (where applicable)
`locationId`. HQ sees all events of its organisation; a location manager only
those of their location.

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

Data from different organisations is not combined uncontrolled. A
platform-wide model is allowed only on aggregated, anonymised data and with
explicit consent (open decision D11). The AI interpretation layer receives
data from exactly one organisation and one location per call.
