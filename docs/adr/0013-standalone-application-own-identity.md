# 0013 — Standalone application with its own identity

- **Status:** Accepted · **Date:** 2026-11-11 · **Owner:** Product Owner
- **Affects:** all blocks; especially blocks B01, B04, B05, B06, B16, B27, B28
- **Supersedes:** 0001

## Context
Version 1.0 assumed Reservations would live inside the existing Guestit
platform: block B01 inspected an existing backend, and ADR 0001 made Reservations
consume a shared Guestit Identity layer. On 2026-11-11 the product owner decided
that the existing .NET system is a third party that only provides restaurant
data through an API, and that Guestit Reservations has its own backend,
database, frontend and authentication.

## Decision
Guestit Reservations is a **standalone application**. It owns its users,
password credentials, sessions, personal PINs, trusted devices, memberships and
roles in its own PostgreSQL database. Staff sign in with email and password; on
trusted shared devices they switch user with a personal PIN; sessions expire
after 7 days without use and 30 days at most; sensitive actions require the
password again (step-up). Sessions are server-side and opaque, sent as
HttpOnly, Secure, SameSite cookies, with CSRF protection, rotation and central
revocation (decisions B1, B2, T7). Details: `../security/AUTHENTICATION.md`.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Shared Guestit Identity layer (ADR 0001) | the .NET platform is a third party; Reservations must not depend on it |
| Passwordless email code (FEAT-001, the Guestit Login module) | decision B1 chose email and password with PIN switching |
| External login service | adds a supplier for a flow (PIN switching, location choice) that is Guestit-specific |

## Consequences
**Positive:** independent releases and data ownership; one place to disable a
staff member within Reservations; PIN switching for busy host stands.
**Negative or cost:** a staff member who also uses other Guestit products has a
separate account here; Reservations owns security-critical code (password
hashing, PIN lockout, session handling), so those blocks get human review (B21).
**What this blocks or enforces:** no dependency on the third-party .NET system for sign-in;
FEAT-001 is superseded; block B01 is platform setup, not backend discovery.
