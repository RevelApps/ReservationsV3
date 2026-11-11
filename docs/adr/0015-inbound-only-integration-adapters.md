# 0015 — Inbound-only integration adapters

- **Status:** Accepted · **Date:** 2026-11-11 · **Owner:** Product Owner + Architecture
- **Affects:** blocks B27, B34, B35, B36; FEAT-008, FEAT-009

## Context
Guestit Reservations exchanges data with systems it does not control: the
third-party .NET restaurant system (restaurant reference data, products,
revenue), POS systems (walk-ins) and later Google. Their endpoints,
authentication and data formats are not yet verified (register DR-02, DR-03,
DR-05).

## Decision
Every external system is reached through an **isolated adapter module** that
translates provider data into normalised internal models; provider fields never
reach the domain modules. Integrations are **inbound only** in V1: Guestit reads
and imports, and never writes to the .NET system or to a POS (decisions B6, B16,
T8, T9). Each adapter keeps encrypted credentials, a link table between internal
and external identifiers, sync or event logs, idempotency keys, retries with
backoff and monitoring. Restaurant links are verified by a Guestit Admin. A
provider capability that is not verified in a sandbox or contract test stays
switched off in production — it is never simulated there.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Calling provider APIs from feature modules | outages and format changes would spread through the domain |
| Two-way synchronisation | conflicts with systems Guestit does not control; not approved |
| The POS reading reservations through a Guestit API (FEAT-008) | moved to post-launch until the POS supplier commits (master v1.1) |

## Consequences
**Positive:** the core works with or without any integration; providers can be
replaced.
**Negative or cost:** some data is entered in Guestit even where another system
also holds it (tables, opening hours).
**What this blocks or enforces:** no write calls to external systems; production
switches only after verification.
