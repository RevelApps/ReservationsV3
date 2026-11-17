# External restaurant data (third-party .NET system)

Version 2.0 (2026-11-11). Decisions B4, B6, T8; ADR 0015. Build: block B34
(adapter), block B27 (linking screens in the Guestit Admin console). Status:
**PENDING VERIFICATION** — the provider's API is not documented to us yet
(register DR-02). Nothing below assumes its endpoints, authentication, data
formats or synchronisation abilities.

## What it does

A third-party .NET system holds data about restaurants. Guestit Reservations
**reads** three kinds of data from it and keeps its own copy, so it keeps
working when that system is unavailable. Nothing is ever written back.

| Data | Leading system | Use in Guestit | Feature |
|---|---|---|---|
| Restaurant and location reference data (name, address, phone, VAT and Chamber of Commerce numbers) | third-party | shown and used as the location's master record; read-only in Guestit while linked | EXT-001 |
| Product catalogue and product groups | third-party | Booking Experience rewards point to real products (FEAT-007) | EXT-002 |
| Revenue (per bill or table, per business date) | third-party | reports, Google as a channel (FEAT-009) | EXT-003 |
| Opening hours, services, tables, zones, capacity, guests, reservations, staff | **Guestit** | — never imported from this system | — |

## Linking a restaurant (admin-verified)

1. A Guestit Admin opens a location in the Guestit Admin console and searches
   the third-party system for the matching restaurant (or, once import-based
   onboarding is available, starts from the third-party record — decision B4).
2. The console shows both records side by side; the admin verifies the match
   (step-up, `external_link.verify`). The link is stored as
   `ExternalRestaurantLink` with status `verified`.
3. Only verified links are synchronised. Unlinking stops synchronisation; data
   already imported stays, marked as no longer synchronised.
4. Duplicate protection: one external record links to at most one location.

*Built in block B27b (register DR-79 c, interpretations 10–12):* the console's
**Restaurant links** page. Until the adapter exists, the admin enters the
external record by hand (identifier, name, town, address); the link is
`proposed`, compared side by side and `verified`, or `rejected` or later
`unlinked` with a written reason. No call to the third-party system is made.

## Synchronisation (worker, pg-boss)

- **Schedule:** per link and data kind, on a cadence set once the provider's
  limits are known (DR-02). Change notifications are used only if the provider
  offers them.
- **Checkpointing:** each run records where it stopped (`ExternalSyncRun`), so a
  failed run resumes instead of starting over.
- **Mapping:** provider fields are mapped inside the adapter to normalised
  internal models (`ExternalProduct`, `RevenueRecord`, location reference
  fields). Provider ids and internal ids are stored separately; provider fields
  never reach domain modules.
- **Idempotency:** writes are upserts keyed on `(link, external id)`; running a
  sync twice changes nothing the second time.
- **Errors:** validation failures are recorded per record and do not stop the
  run; transport failures retry with growing pauses; repeated failure raises an
  alert and shows the link as "sync failing" in the console.
- **Security:** credentials are stored encrypted, never in logs or the
  repository; calls go over TLS; least-privilege credentials if the provider
  supports scopes.

## What is unknown and must be verified (DR-02)

Endpoints and versions · authentication method · data formats and field
meanings · identifiers and their stability · rate limits · change
notifications · paging · uptime and support contact · test environment and test
data · processor agreement for any personal data. Until verified:

- block B34 builds the adapter against a **simulated API** that implements the
  normalised models;
- contract tests describe what Guestit expects; they are re-pointed at the real
  sandbox when it exists;
- the production switch (`reservations.external_data`) stays **off**.

## Acceptance criteria

1. Only a Guestit Admin can verify a link, with step-up; the action is audited.
2. An unverified link is never synchronised.
3. A second sync with unchanged source data changes no rows.
4. A failing run resumes from its checkpoint; its errors are visible per link.
5. Imported reference fields are read-only in Guestit while the link is active.
6. With the third-party system unreachable, every reservation function keeps
   working and the console shows the last successful sync time.
7. No code outside the adapter module calls the third-party API (static check).
8. Data of one organisation never lands in another (isolation test).

## Tests

Adapter unit tests on mapping and validation; integration tests against the
simulated API (sync, resume, idempotency, errors); isolation test; contract
tests ready for the real sandbox (T5).
