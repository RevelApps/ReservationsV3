# Architecture

## Principles

1. **The server decides.** Client-side availability is indicative; every
   capacity rule is re-checked server-side inside one transaction
   (PRODUCT-DECISIONS §8, `CONCURRENCY-AND-TIME.md`).
2. **One domain layer, several clients.** Reservation rules live in one place
   in the backend; the booking widget, the staff UI and future Guestit modules
   all speak to the same API.
3. **Modular, not microservices.** One deployable backend with strictly
   separated modules. That keeps transactions across module boundaries
   possible (reservation + capacity claim + audit in one commit).
4. **Tenant scoping is structural**, not improvised per query
   (`../multistore/MULTI-TENANT-ARCHITECTURE.md`).
5. **Backend before frontend.** Claude Code builds both, but the API must be
   correct and authoritative before a screen depends on it.

## Overview

```mermaid
flowchart LR
  subgraph Clients
    W[Booking widget<br/>public]
    A[Staff app<br/>desktop/tablet]
    H[HQ environment]
  end
  subgraph Backend
    API[API layer<br/>auth, validation, rate limiting]
    subgraph Modules
      ID[Identity]
      TEN[Tenancy<br/>organisations, locations]
      RES[Reservations]
      AVL[Availability]
      CAP[Capacity]
      SVC[Services/Shifts]
      TBL[Zones & Tables]
      GST[Guests]
      IMP[Imports<br/>Migration Service]
      AIL[AI Interpretation Layer<br/>proposals only]
      CON[Constraint Engine]
      OPTI[Table Optimization Engine]
      PRED[Prediction Service]
      NOT[Notifications]
      AUD[Audit]
      RPT[Reporting]
      SET[Settings]
    end
  end
  DB[(PostgreSQL)]
  Q[[Jobs/queue]]
  W --> API
  A --> API
  H --> API
  API --> Modules
  Modules --> DB
  NOT --> Q
  IMP --> Q
  IMP -->|proposal, untrusted| AIL
  AIL -.->|never writes| DB
  RES --> CON --> OPTI
  PRED -.advises.-> OPTI
  RES --> AUD
```

## Backend modules (bounded contexts)

| Module | Responsible for | Must not |
|---|---|---|
| Identity | users, sessions, magic links, OTP | know reservation business rules |
| Tenancy | organisations, locations, memberships, configuration inheritance | mutate reservations |
| Services | week services, channel policy, exceptions, businessDate | count capacity |
| Capacity | service, zone and table limits, overrides | present availability |
| Availability | compute slots and day status (read-only) | write |
| Reservations | reservation lifecycle, waitlist, walk-ins | invent its own capacity rules |
| Tables | zones, tables, combinations, assignment | create reservations |
| Guests | profiles, attributes, consent | reservation rules |
| Imports | upload, mapping, validation, jobs | write into domain tables outside the domain services |
| Notifications | email/SMS with delivery status | domain decisions |
| Audit | immutable events | domain logic |
| Reporting | read models and aggregates | write |
| Settings | configuration per location, with HQ inheritance | — |
| Constraint Engine | valid table assignments (`FeasibleSet`) | decide preference or scores |
| Table Optimization Engine | best plan within the valid set, recommendations, decision log | violate hard rules |
| Prediction Service | duration, demand, no-show, cancellation — with uncertainty | assign tables or block bookings |
| AI Interpretation Layer | propose meaning for unknown import data | write, validate or decide |

**Dependency direction:** Reservations → (Services, Capacity, Tables, Guests,
Audit). Availability reads from Services + Capacity + Tables. Nobody reads
back from Reporting. Optimizer → Constraint Engine → (Services, Capacity,
Tables); the optimizer optionally reads from Prediction. Imports → domain
services; the AI Interpretation Layer is a **leaf**: only the Migration
Service talks to it and nothing flows from there straight into the database
(`../ai/AI-MIGRATION-ARCHITECTURE.md`, `../ai/AI-GOVERNANCE.md`).

## The write path (critical)

```mermaid
sequenceDiagram
  participant C as Client
  participant API
  participant R as Reservations
  participant S as Services
  participant K as Capacity
  participant DB
  C->>API: POST /reservations (requestId, Idempotency-Key)
  API->>API: authentication, authorization, scope, validation
  API->>R: create(command)
  R->>DB: BEGIN
  R->>S: determine operational service (date+time → businessDate + serviceId)
  R->>K: check zone and table capacity + service limit
  K->>DB: SELECT ... FOR UPDATE (location + businessDate + service)
  R->>DB: INSERT reservation + claim + audit event
  R->>DB: COMMIT
  R-->>API: reservation
  API-->>C: 201 (or 409 CAPACITY_CHANGED)
```

## Frontend

Claude Code builds the frontend as part of the same repository and the same
rounds.

- **Structure:** React + TypeScript, Vite. Folders per domain
  (`features/reservations`, `features/tables`, …), shared `ui/` and `lib/`.
- **Routing:** location-scoped routes (`/l/:locationId/...`), HQ routes
  (`/org/...`) and the public widget (`/book/:locationSlug`).
- **State:** server data through a query layer with cache and invalidation
  (TanStack Query or equivalent); UI state local. No global store for server
  data.
- **API client:** one generated or hand-written layer typed from
  `../api/API-CONTRACT.md`, automatic `Idempotency-Key` on mutations, uniform
  error handling.
- **Auth state:** session cookie (httpOnly); the client only knows "signed in
  or not" plus profile and permissions from `GET /me`.
- **Caching:** availability cached briefly (seconds) and always invalidated
  after a mutation; configuration longer.
- **Validation:** the same rules as the server, as help for the user — never
  as security.
- **Error handling:** `422` shows field errors; `409` shows a clear message,
  refetches availability and offers alternatives.
- **Optimistic updates:** only for harmless, non-capacity actions (note,
  attribute, visit status). **Never** for create, move, assign table or
  cancel.
- **Loading and empty states:** every screen has skeleton, empty and error
  states.
- **Accessibility:** keyboard operation, focus restoration after closing
  panels, `aria-*` on switches and day cells — as proven in the prototype.
- **Responsive:** desktop, tablet (landscape, touch) and mobile; the host
  stand runs on an iPad in practice.
- **Performance:** virtualise long lists, compute availability per month, and
  avoid full re-renders.

## Key architecture decisions (short)

| Decision | Why |
|---|---|
| Modular monolith | reserving needs transactions across several concepts; microservices make that expensive without the scale demanding it |
| PostgreSQL | relational integrity, exclusion constraints on time ranges, transactions |
| Store local time plus timezone, not only UTC | "Saturday 19:00" must stay correct after an opening-hours change or DST (ADR 0007) |
| Capacity as its own module | three concepts that must stay separate (PRODUCT-DECISIONS §4) |
| Audit as its own module, append-only | changes must be provable |
| Import via jobs with dry run | an import must never touch production data uncontrolled |
| Frontend in the same repository | one PR per round can carry API and UI together, reviewed as one change |

## Failure modes and fallback

The reservation system keeps working without AI services. Full table:
`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §11 and
`../ai/AI-MIGRATION-ARCHITECTURE.md` §11.

| Component down | What stops | What keeps working | Fallback |
|---|---|---|---|
| AI Interpretation Layer | automatic import mapping | all reservation functions | manual mapping |
| Prediction Service | predicted duration and demand | booking, planning, assigning | historical baselines, then default duration |
| Table Optimization Engine | recommendations, replanning | booking, manual assignment | first-fitting-table |
| Constraint Engine | table assignment | reading, cancelling | **none**: refuse rather than assign an invalid table |
| Availability cache | speed | correctness (the server always computes) | direct computation |

Time limits: the optimizer runs synchronously with a hard deadline; exceeding
it triggers fallback. LLM calls sit outside the booking critical path
(`../ai/AI-GOVERNANCE.md`).
