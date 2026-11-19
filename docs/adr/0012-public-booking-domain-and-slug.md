# 0012 — Public booking domain and slug

- **Status:** Accepted (2026-11-17, product owner, with the merge of block B37, PR #29) · **Date:** 2026-11-17 · **Owner:** Product Owner
- **Affects:** blocks B04, B15, B22c, B33, B37
- **Supersedes:** —

## Context
Guests book on a public page without signing in (decision B17). FEAT-009
(open point O2) asked for one public domain, one route and a public slug that
is unique across the platform, because a link pasted on Google or a website
must lead to exactly one location and must not break. Decision B17 proposes
`https://reserve.guestit.com/book/<restaurant-name>` with readable slugs;
control of that domain is not verified yet (register DR-05). Blocks B04, B15
and B22c already store and resolve the slug: `location.public_slug` is unique
across the platform and checked by the database, the public API resolves it
before any tenant context exists, and the Locations screen fixes it once a
location exists (register DR-75, interpretation 4).

## Decision
- **Domain:** the public pages live on `reserve.guestit.com` (decision B17).
  Until control of the domain is verified (DR-05), every environment uses its
  own public address through `PUBLIC_BOOKING_BASE_URL`. Nothing claims the
  domain before that.
- **Routes:** `/book/<slug>` is the booking page of one location;
  `/manage/<token>` is the guest's own page for one reservation. Both are
  served by the public entry point of the web app (register DR-30), which
  contains no staff code. Optional query parameters on the booking page:
  `ref` (the marketing source, for example `?ref=google`), `date`
  (YYYY-MM-DD) and `pax` (party size) to preselect a date and a party.
- **Slug:** lowercase letters and digits in groups joined by single hyphens
  (`^[a-z0-9]+(-[a-z0-9]+)*$`), 3 to 63 characters, unique across the platform
  (database constraint `location_public_slug_key`). It is readable and never an
  internal id. The slug is the public address: it stays stable once the
  location exists.
- **Unknown, archived or malformed slug:** the API answers `404` without
  saying which. The page shows a neutral "this booking page does not exist"
  and never another restaurant.
- **Manage link:** a random 128-bit token; only its SHA-256 hash is stored, and
  the link ends with the planned end of the visit (register DR-67 b). The web
  route carries the token only in the path; the page sends no analytics and
  logs no token.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| `boek.guestit.nl` (prototype) | decision B17 chose an international domain and readable slugs |
| `/restaurant/<id>` (FEAT-009 specification) | exposes an internal id and is not readable; the baseline route `/book/<slug>` already exists |
| A slug unique per organisation | a public link must lead to exactly one location across the platform (FEAT-009 O2) |
| One domain per organisation | many certificates and DNS records; no requirement asks for it |

## Consequences
**Positive:** one link per location for websites, Google and printed
material; the slug is checked in one place (the database) and resolved in one
place (the public API).
**Negative or cost:** changing a slug breaks the links that use it, so the
staff screens do not offer it. An alias history that keeps an old slug
redirecting (FEAT-009 P1) is not built here; it belongs to block B33, when a
link can live on Google. *Block B33 (register DR-97 d):* not built there
either — no screen can change a slug, so a link on Google cannot break; the
alias history is built together with any future slug change.
**What this blocks or enforces:** the public bundle never imports staff code;
production goes live on `reserve.guestit.com` only after DR-05 is verified,
and only after a captcha provider is chosen (register DR-67 a).
