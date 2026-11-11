# Existing Backend Compatibility & Mapping Review

> **HARD GATE.** This document must be filled in and approved **before** B03
> (database foundation) is built. The handover describes a *target*
> architecture; the Guestit backend already exists. Do not build new
> organisation, location, user, identity, guest or permission tables when
> comparable structures already exist.

## How to fill this in

1. Inventory the existing backend (B01).
2. Complete the tables below; leave nothing at "unknown".
3. Classify each item: **REUSE** · **EXTEND** · **ADAPT** · **REPLACE** ·
   **NEW**.
4. Present the result to the Product Owner and the independent reviewer. Only
   then is the final database implementation decided and may B03 start.

## A. Identity and tenancy

| Reservations requirement | Existing component | Where in the codebase | Coverage (full/partial/none) | Classification | Impact on the build plan |
|---|---|---|---|---|---|
| Organisation (tenant) | | | | | |
| Location | | | | | |
| User / identity | | | | | |
| Sessions | | | | | |
| Roles and permissions | | | | | |
| Membership (user × org × location) | | | | | |
| Audit log | | | | | |

## B. Domain

| Reservations requirement | Existing component | Coverage | Classification | Watch out for |
|---|---|---|---|---|
| Guest / customer | | | | shared with POS/CRM? |
| Reservation | | | | existing model versus `../database/DATA-MODEL.md` |
| Table / zone / area | | | | naming and identity |
| Opening hours / services | | | | channel windows present? |
| Availability | | | | server-side authoritative? |
| Notifications | | | | provider already connected? |
| Reporting | | | | existing KPI definitions |
| POS revenue data (for RevPASH) | | | | optional; see `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §9 |

## C. Frontend

| Reservations requirement | Existing component | Coverage | Classification | Watch out for |
|---|---|---|---|---|
| Frontend stack and build | | | | React/TypeScript? shared design system? |
| Authentication in the UI | | | | shared session handling |
| Existing reservation screens | | | | replace or keep in parallel |
| Design tokens / component library | | | | reuse over rebuilding |

## D. Infrastructure

| Topic | Existing | Classification | Note |
|---|---|---|---|
| Database (type, version, extensions) | | | `btree_gist` needed for table occupancy |
| Migration tooling | | | |
| Authentication/SSO | | | does passwordless fit? |
| Jobs/queue | | | needed for import and replanning |
| Event/telemetry | | | needed for the decision log |
| Monitoring and logging | | | |
| Deploy and environments | | | staging available? |

## E. Conflicts and risks

| # | Conflict between existing and target model | Impact | Proposal | Decision |
|---|---|---|---|---|

## F. Conclusion

- Which build blocks disappear or shrink because something already exists?
- Which blocks grow or are added?
- Which assumptions in `../database/DATA-MODEL.md` and
  `../api/API-CONTRACT.md` must be adjusted?
- Final order of B01–B26 after this review.

**Approval:** Product Owner · technical lead · date.
