# 0001 — Reservations uses the Guestit Identity layer

- **Status:** Superseded by 0013 (2026-11-11) · **Date:** 2026-09-23 · **Owner:** Product Owner

> **Superseded.** Since 2026-11-11 Guestit Reservations is a standalone application with its own accounts and sessions (ADR 0013, decisions B1, B2 and T7). This record is kept for history; do not implement it.
- **Affects:** blocks B05, B06, B22

## Context
Reservations needs sign-in, sessions, roles and permissions. Guestit also
builds CMS, POS, KDS, HQ and support. Giving each system its own sign-in
mechanism produces several passwordless flows, several session models, and
several places where a staff member must be disabled when they leave.

## Decision
Reservations builds **no identity silo of its own**. It uses the shared
Guestit Identity layer: passwordless login (magic link or OTP), server-side
sessions, memberships per organisation and location, and capability-based
roles. Reservations consumes `GET /me` and the session cookie; identity logic
itself does not belong in this codebase. Whether that layer already exists is
established in B01; if it does not, it is built so other modules can adopt it.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Own auth inside Reservations | duplicate session models, disabling a staff member in two places, double security maintenance |
| External IdP without a Guestit layer | memberships and location scopes are Guestit-specific and do not belong in a generic IdP |

## Consequences
**Positive:** one place for sessions, revocation and auditing; other modules
can plug in.
**Cost:** a dependency on a shared component; B05 can only be finalised after
B01 discovery.
**Enforces:** no password storage in Reservations; roles and scopes come from
memberships.
