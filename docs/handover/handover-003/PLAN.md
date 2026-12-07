# Handover-003 — gap analysis and plan

Written 2026-12-03 by Claude Code, steps 1 and 2 of `CLAUDE-CODE-PROMPT.md`.
**Nothing is built yet.** This plan waits for the product owner's approval; the
decisions it asks for are registered as DR-132 to DR-147 in
`../../decisions/DECISION-REGISTER.md`.

Basis: `main` at `2f8411c` (PR #61 merged), read-only inspection of the code,
migrations, contracts, tests and documents. Every status below names the file
that proves it. "Not found" means a search found nothing; it is not a guess.

## 0. Numbering (product owner, 2026-12-03)

The repository already uses FEAT-010 (external floor data, parked draft on
`docs/feat-010-external-floor`), FEAT-011 (staff design and responsive app) and
FEAT-012 (Guestit Book passwordless sign-in). The three handover features that
clash are renumbered; the other seven keep their number.

| Handover ID | Repository ID | Title |
|---|---|---|
| FEAT-010 | **FEAT-020** | Reservation type availability |
| FEAT-011 | **FEAT-021** | Booking widget editor with draft and publish |
| FEAT-012 | **FEAT-022** | Confirmation e-mail design |
| FEAT-013 … FEAT-019 | unchanged | |

Next free ID after handover-003: **FEAT-023** (the handover's own register says
FEAT-020). The rest of this plan uses the repository IDs.

## 1. Summary

| ID | Title | State today | Biggest gap | Blocked by |
|---|---|---|---|---|
| FEAT-019 | Four languages | **partly**: keyed catalogues, Intl formatting, guest language stored, per-user staff language, all for nl/en only | `nl`/`en` hard-coded in 30+ places and 8 database CHECK constraints; ~3,000 catalogue lines per language; no per-language restaurant texts | DR-132 (native review), DR-138 |
| FEAT-018 | Tablet = desktop layout, screen sizes | **missing**: tablets get an adapted layout (DR-122–127) | layout mode, "adapted tablet view" setting, CI screen audit | DR-143 |
| FEAT-017 | Phone version | **missing**: phone shows every module with a bottom bar (DR-129) | no Today and no Messages screen exist; top navigation, standalone detection, day strip, Calendar/Tables | DR-134, DR-142, DR-144, DR-145 |
| FEAT-020 | Type availability | **missing**: the one engine exists, but it does not know the reservation type | type rules in the engine; zone override | DR-139 |
| FEAT-013 | Zone management | **partly**: add, rename, archive, delete-when-empty; order as a field | automatic relocation and undo | DR-137, DR-140 |
| FEAT-016 | Activity log | **partly**: immutable audit with search API, panel History | Log tab, action filter, text search, names and values, CSV, index | DR-141 |
| FEAT-015 | Permission overrides | **missing** | override table, effective grants, Settings → Staff screen | DR-133 |
| FEAT-014 | Workspace refinements | **partly** (filters panel, panel tabs) | one toolbar, filters menu, Today, Guests, Messages reply | DR-142, DR-144, DR-145 |
| FEAT-021 | Widget editor | **partly**: a widget settings page with a static mock and four look settings | draft/publish, real preview, images, embed code | DR-146 |
| FEAT-022 | Confirmation e-mail | **partly**: one fixed HTML layout, editable texts, one manage link | own design, always-present Change and Cancel buttons; no guest change flow exists | DR-147 |
| CHG-003 | Domain `book.guestit.nl` | configuration: `PUBLIC_BOOKING_BASE_URL` (`.env.example:34`) | documents and tests still say `reserve.guestit.com` | — |
| CHG-004 | Google level 1 first | **implemented**: `googleLink()` (`packages/contracts/src/integrations/google.ts:191`, block B33) | documents only | — |

**Three screens the handover assumes do not exist**: Today, Guests and Messages.
The staff routes are reservations, assign, floor, waitlist, reports, settings,
account and hq (`apps/web/src/app/routes.tsx`). DR-95 (10) even says "no location
dashboard in v2.0". FEAT-014 items 4–7 and FEAT-017 depend on them, so they are
new screens, not refinements (DR-142, DR-144, DR-145).

## 2. Per feature

### FEAT-019 — Four languages (L)

What exists: `SUPPORTED_LOCALES = ['nl','en']` (`packages/contracts/src/common/locale.ts:4`);
web catalogues `apps/web/src/lib/i18n/locales/{nl,en}.json` (i18next); server
catalogues `packages/backend/src/email/locales` and `.../notifications/locales`;
key-parity tests `apps/web/src/lib/i18n/i18n.test.ts:12`, `used-keys.test.ts`,
`packages/backend/src/email/email.test.ts:12`, `notifications.test.ts:17`.

| Item | Status | Evidence / gap |
|---|---|---|
| 1 Staff switch in user menu, per user, location default | partly | switch in the top bar (`StaffLayout.tsx:169`), stored per user (`PUT /auth/locale`), keeps unsaved input (`staff.e2e.ts:107`); default is `nl`, no location default language exists |
| 2 Guest pages choice, `lang` param → browser → location | partly | `PublicShell.tsx:39` nl/en; browser then nl (`public/main.tsx:24`); no `lang` parameter, no location default |
| 3 Guest messages in the chosen language | partly | stored on reservation, waitlist entry, notification; the guest profile gets it only for a new guest (`guest-linker.ts:84-101`); no "change" or "review request" template exists (`notifications.ts:11-18`) |
| 4 Restaurant-authored translations | missing | single text columns: `reservation_type.name`, `offer.name/description`, `booking_experience.guest_*` |
| 5 Locale formatting | partly | `format.ts:8` nl/en only; hard-coded `'en-GB'` in `ReservationList.tsx:45`, `ReservationEditor.tsx:528`, `RecommendationPanel.tsx:195`, `sender.ts:430` |
| 6 Sign-in pages | partly | `AuthLayout.tsx:45`, nl/en |
| 7 CSV headers in staff language | missing | `hq/data-export.service.ts:62-80` uses column names |
| ICU plurals | not used | i18next `_one`/`_other` (144 keys), accepted at review #1 (DR-51) — see DR-138 |
| CI check for missing keys | partly | pairwise nl/en; generalise to N languages |
| AC-1…AC-5 | partly / missing | AC-4 met for two languages; AC-5 needs the master and register (B7, B18, T17, block B16) |

Touches: contracts (`locale.ts`; replace the separate `z.enum(['nl','en'])` in
reservation, guest, notifications, waitlist, imports), api services with
`'nl' | 'en'` types (reservation-records, guest, waitlist, auth, user,
membership, email-outbox, public-booking), backend renderers, web i18n,
LanguageSwitch, browser memory, public entry, settings editors.

Migrations (forward-only, safe on existing rows):
1. Replace the 8 CHECK constraints (`user_.locale`, `email_outbox.locale`,
   `guest.language`, `reservation.language`, `notification_template.locale`,
   `notification.language`, `waitlist_entry.language`, `registration.locale`)
   with `IN ('nl','en','de','fr')`, added `NOT VALID` then validated.
2. `location.default_language` (default `'nl'`).
3. Per-language texts for reservation types, offers and Booking Experiences:
   a `translations jsonb` column per table, falling back to the default language.

Risks: `as 'nl' | 'en'` casts the type checker will not catch; DE/FR texts from
the prototype glossary are keyed by Dutch text, not by key, and unreviewed
(DR-132); German labels at 390 px (top bar already tight, DR-70, DR-123).

### FEAT-018 — Tablet shows the desktop layout (M)

| Item | Status | Evidence / gap |
|---|---|---|
| 1 Desktop layout on tablets | missing | 561–1279 px gets the adapted layout: 104 px rail (DR-124), closed overlay page menu (`StaffLayout.tsx:35,44`, `responsive.css:411-446`), short language labels (DR-123) |
| 2 "Adapted tablet view" per device | missing | no layout mode; only `lib/session/browser-memory.ts` exists to build on |
| 3 Layout mode, not a forced viewport | complies | `apps/web/index.html` uses `width=device-width` |
| 4–5 Supported sizes, no overflow, 4 languages | partly | `apps/web/browser-checks/` covers 320/390/768/1024/1440/1600 in Dutch, not wired into CI; e2e covers 390/1024/1280/1440 |
| 6 No unlimited stretch | partly | settings capped at 880 px (`settings.css:12-15`); time grid not checked |
| AC-1 CI screen audit | missing | the product's own audit (not `reference-demo/tests/audit.js`) |
| AC-2 real iPad | manual, open | DR-25 |
| AC-3 switch keeps state | missing | |

Plan: a `layoutMode` (`desktop` | `touch`) chosen by the user per device
(browser memory), default `desktop` on every width ≥ 761 px; the 561–1279 px
tablet rules become the `touch` mode instead of a width rule. The audit runs the
sizes of item 4 × staff screens × 4 languages in Playwright and joins
`npm run ci:local`. No migration.

### FEAT-017 — Phone version (L)

| Item | Status | Evidence / gap |
|---|---|---|
| Scope: Today, Bookings, Messages, Reports; other deep links → Today | missing | every module is in the phone rail (`workspace-navigation.ts`); **Today and Messages do not exist** |
| 1 Top navigation in a browser, bottom tab bar standalone | missing, conflicts | bottom bar ≤ 560 px (`cms.css:505-526`, DR-129); no manifest, no `display-mode` detection |
| 2 Bookings: date row, +, 14-day strip, Calendar/Tables | partly | phone list cards and header exist (DR-129, DR-130); no strip, no switch |
| 3 Header scrolls away | partly | the page scrolls with the list ≤ 640 px (`responsive.css:502-511`) |
| 4 Full-screen panel, scroll position kept | partly | `.slideover` 100dvh (`reservations.css:2090`); no scroll restore |
| 5 Landscape not supported | missing, conflicts | DR-130 supports phone landscape |
| 6 Targets ≥ 44 px | partly | quick actions 36 and 32 px (`responsive.css:176,310`) |
| dvh / visualViewport / safe areas | partly | `100vh` left in `public.css:10`; bottom inset only |
| AC-2, AC-3 real iPhone | manual, open | DR-25, DR-NEW-3 → DR-134 |

Needs, besides the shell: a Today screen (DR-144) and a Messages screen with
inbound messages (DR-145). No migration for the shell; Messages needs one (see
FEAT-014 item 7).

### FEAT-020 — Reservation type availability (M) — handover FEAT-010

What exists: one engine for every channel — constraints
(`apps/api/src/modules/constraints/constraint-engine.ts`), capacity
(`capacity-rules.ts`), availability (`availability-rules.ts`); public booking
calls it with `channel:'online'` (`public-booking.service.ts:144,198`), staff
writes go through `capacity.lockAndCheck` (`reservations.service.ts:502,668,878`).
The engine has **no reservation type** in `Candidate` (`constraint-engine.ts:90-113`)
or in the availability queries (`contracts/src/availability/availability.ts:21`,
`public/public-booking.ts:142`).

| Item | Status | Evidence / gap |
|---|---|---|
| 1 Zones, weekdays, window per weekday | missing | `reservation_type` has none (`20261124090000_reservation_types.sql`) |
| 2 Every channel | ready | shared engine; type parameter missing |
| 3 Hard rules | missing | new codes, e.g. `TYPE_DAY`, `TYPE_TIME`, `TYPE_ZONE` |
| 4 Blocking message, override, audit | partly | override permission `reservation.overbook` with reason and `capacity.override` audit (`reservations.service.ts:1626`); only `outside-service`, `arrival-cap`, `service-cap` are overridable, zone limits never (`capacity-rules.ts:58`, `constraint-engine.ts:104`) — DR-139 |
| 5 Existing reservations untouched | by design | PRODUCT-DECISIONS § 6 |
| 6 Editor conveniences | missing | `ReservationTypesPanel.tsx` |
| AC-6 one engine | ready | add a test comparing public and staff results |

Weekdays follow the repository convention **1–7, Monday = 1**
(`packages/backend/src/time/time.ts:66`, `service_weekday_check`), not the
handover's 0–6; the spec itself says to follow the existing convention.

Migrations: `reservation_type_zone(organisation_id, location_id,
reservation_type_id, zone_id)` and `reservation_type_day(organisation_id,
location_id, reservation_type_id, weekday 1–7, arrival_from, arrival_until,
CHECK from < until)`, composite FKs, RLS; no rows = no restriction. The
availability cache fingerprint (`availability-records.ts`) gains the type.

### FEAT-013 — Zone management (M)

What exists: `zone.sort_order`, `archived_at`, `online_bookable`
(`floor.sql:31-47`); `PUT zones/:id`, `DELETE zones/:id` → `409 ZONE_IN_USE`
when tables exist (`floor.repository.ts:141-161`); zone lists sorted by
`sort_order` everywhere (`ReservationsPage.tsx:403`, `TimeMatrix.tsx:104`,
`FloorPage.tsx:53`, `AssignPage.tsx:71`). `reservation.zone_id` is NOT NULL with
`ON DELETE RESTRICT`.

| Item | Status | Evidence / gap |
|---|---|---|
| 1 Reorder (drag + up/down), rename, add, remove | partly | no reorder endpoint or controls (`ZonesPanel.tsx:187-251`) |
| 2 Order used everywhere | mostly | the public widget has no zone choice |
| 3 Inline impact count | missing | |
| 4 Automatic relocation | missing, **conflicts** | DR-137 |
| 5 Result and undo | missing | DR-140 (DR-NEW-6) |
| 6 Past keeps zone name | holds | FK RESTRICT keeps the zone row; removal = archive |
| 7 Audit "zone removed" | missing | |
| AC-4 exact previous state | not guaranteed | seats freed by the removal can be taken before an undo |
| AC-6 last zone | not found | add |

Migrations: none for reorder (`PUT zones/order`, like
`reservation-types/order`); for undo, if approved, a `zone_removal(id, zone_id,
snapshot jsonb, expires_at)` table. Removal archives the zone and its tables
instead of deleting rows (DR-56, DR-57). Relocation takes `capacity_lock` for
each service day in order (ADR 0003) and uses the one assignment write path
(`assignments/assignment.service.ts`), in one transaction.

### FEAT-016 — Activity log (M)

What exists: `audit_event`, monthly partitions, `REVOKE UPDATE, DELETE,
TRUNCATE` and its test (`audit.integration.test.ts:78`); search API
`GET /orgs/:o/audit` with `audit.read`, keyset paging (`audit-search.ts`); panel
History (`ReservationEditor.tsx:1247-1305`); formula-safe `csv()`
(`apps/api/src/common/csv.ts`).

| Item | Status | Evidence / gap |
|---|---|---|
| 1 Log tab in Reports | missing | `ReportsPage.tsx` has no tabs |
| 2 Every listed action | partly | create, update, cancel, no-show, restore, confirm, type change, override exist; a table change is a `seatId` diff inside `reservation.update`; no "relocated" |
| 3 Who, reservation, old → new | partly | ids only; History shows field names, never values — DR-68 (14), DR-141 |
| 4 Filters, search, open reservation | partly | period, actor, entity; no kind, no text search |
| 5 CSV | missing | |
| 6 Immutable | **implemented** | REVOKE and test |
| 7 Permission | missing | nearest is `audit.read` — DR-141 |
| 8 Retention, anonymisation | partly | report-only until DR-09; names come from the guest row by join, so they follow anonymisation |
| AC-6 p95 < 300 ms at 100k | at risk | no `(organisation_id, location_id, occurred_at)` or action index |

Migration: per-partition indexes `(organisation_id, location_id, occurred_at
DESC, id)` and `(organisation_id, action, occurred_at)`; a permission seed if
DR-141 chooses a new key. Display names (table label, staff name, guest name)
are resolved at read time, never stored in the audit row.

### FEAT-015 — Permissions per staff member (M)

| Item | Status | Evidence / gap |
|---|---|---|
| 1 Role is the default | implemented | `role_permission` (`20261113170000_authorization.sql`), matrix `docs/security/AUTHORIZATION-MATRIX.md` |
| 2–4 Overrides, editor, role change | missing | no override table; **no Settings → Staff screen** (`settings/sections.ts:12-15`: "arrive in later blocks"); memberships offer invite and revoke only |
| 5 Never more than the editor holds; B3 | partly | DR-46 "no more than you have" in `membership.service.ts` is reusable; DR-NEW-2 → DR-133 |
| 6 Audit | missing | only invite, accept and revoke events |
| 7 API uses the effective permission | ready | `app_user_grants()` read on every request without cache (DR-45 (7)) |

Migration: `staff_permission_override(membership_id, permission_key FK,
granted, updated_by, updated_at, PK(membership_id, permission_key))` with RLS;
`CREATE OR REPLACE FUNCTION app_user_grants()` to apply it; a check that refuses
platform-only and owner-only keys and Floor Staff `reservation.modify` /
`reservation.cancel` until DR-133 is decided. `/me` returns effective
permissions. Note: the spec's AC-1 example will not test anything — hosts
already hold `report.read`; the test uses Floor Staff.

### FEAT-014 — Workspace refinements (S → M)

| Item | Status | Evidence / gap |
|---|---|---|
| 1 One toolbar, counters out | missing, conflicts | Bookings `.planhead` (`ReservationsPage.tsx:320-473`) and Tables `.calbar` (`FloorPage.tsx:82-138`) differ; counters kept by DR-127 and DR-129 (2) |
| 2 All filters in one menu | partly | `#res-filters` holds status, visit, unassigned, invoice, type; zone is a separate segment; the type-chip row (`TypeBar`) still pushes the grid down; no Escape/focus return |
| 3 Sticky panel tabs | partly | tabs stay above the scrolling body (`reservations.css:920-930`), but they are General / Messages / Why this table / History — no Guest tab |
| 4 Today: vs. same weekday last week | missing | no Today screen (DR-144) |
| 5 Reservation button right of the date | missing | header redone 1–3 December and reverted (`b109bbf`) for this item |
| 6 New guest without reservation | missing (UI) | API `POST orgs/:orgId/guests` exists (`guests.controller.ts:51`); no Guests screen (DR-145) |
| 7 Messages reply | missing | inbound SMS handled as opt-out only (`messaging-webhook.service.ts:187`); no conversation store, no Messages screen (DR-145) |
| 8 Settings lists scroll | to verify | `.card.flush { overflow:hidden }` (`settings.css:103`) is the DR-125 class of bug |

### FEAT-021 — Widget editor (L) — handover FEAT-011

What exists: public pages `apps/web/book.html` → `features/public-booking/`
(`BookingPage`, `BookingFlow`, `DetailsForm`, `PublicShell`); look settings
style, accent, headings, corners in `organisation_settings` and
`location_widget_settings` (`20261121090000_settings.sql`); Settings → Widget
(`features/settings/WidgetPanel.tsx`) with a static mock preview.

| Item | Status | Evidence / gap |
|---|---|---|
| 1 Editor left, preview right, own scroll | partly | |
| 2 Tabs, visual thumbnails | missing | |
| 3 Device switch, real clickable component | missing | `PublicShell`/`BookingFlow` need a preview mode that never holds or books |
| 4 Design fields | partly | accent, corners, headings only |
| 5 Direct photo/logo editing | missing | no image storage outside reservations |
| 6 Draft, publish, restore | missing | immediate save with version |
| 7 Embed code on `book.guestit.nl` | missing, **conflicts** | DR-108 (a): not embeddable (`security-headers.conf:10,12`) — DR-146 |
| 8 Red border + text | partly | after submit only (`DetailsForm.tsx:108-117`) |
| 9 Packages from active types | partly | types have no description, photo or price |

Migrations: `widget_design(organisation_id, location_id, status draft|published,
design jsonb, updated_at/by, published_at/by)`, unique per location and status,
RLS, DELETE revoked; `widget_asset` for images (attachments require a
reservation today); `reservation_type` gains `description`, `photo_asset_id`,
`price_cents`. Public image delivery reverses ADR 0018 "no public path" for
published, scanned images only (DR-146).

### FEAT-022 — Confirmation e-mail design (M) — handover FEAT-012

| Item | Status | Evidence / gap |
|---|---|---|
| 1 Widget / e-mail switch | missing | |
| 2 Own logo settings | missing | the e-mail has no logo (`notifications/render.ts:89-123`) |
| 3 Custom texts, details, promotion card | partly | editable subject and body per template; no promotion card |
| 4 Change and Cancel always present | missing | one `{link}` that a custom text can drop; the manage page offers cancel only (`ManagePage.tsx`) — **no guest change flow exists** (DR-147) |
| 5 Guest's language | partly | nl/en (FEAT-019) |
| 6 One publish for widget and e-mail | missing | after FEAT-021 |
| AC-5 Gmail, Apple Mail, Outlook | manual | recorded in the pull request |

The buttons are rendered by the layout, outside the editable text, so no
configuration can remove them. One manage token per message stays (DR-74 b);
both buttons open the manage page, at its cancel or change section.

## 3. Conflicts with approved decisions

| # | Handover says | Approved decision / code | Register |
|---|---|---|---|
| 1 | FEAT-013: removing a zone relocates its reservations automatically | PRODUCT-DECISIONS § 6 ("changing … zones or tables never moves, cancels or detaches an existing reservation"), CLAUDE.md § 7, master B11, DR-56, DR-57 (3) | DR-137 |
| 2 | FEAT-020: a type limits days, times and zones | FEAT-003 P9 ("a type has no effect on availability, duration or table assignment") | DR-139 |
| 3 | FEAT-020: staff may override a zone rule | CAP-007: table and zone limits are never overridable (`capacity-rules.ts:58`); no permission named "override rules" | DR-139 |
| 4 | FEAT-016: old → new values and staff names | DR-68 (14): History names the fields, never their values; actor shown as a type | DR-141 |
| 5 | FEAT-016: "view activity log", owner and manager | `audit.read` held by location manager, organisation admin, support, platform admin — not reservation manager | DR-141 |
| 6 | FEAT-021: embed code | DR-108 (a): the pages are not embeddable until an allowed-domain list per location exists | DR-146 |
| 7 | FEAT-021: public images | ADR 0018 and DR-91: private storage, no public path | DR-146 |
| 8 | FEAT-022: "Change reservation" button | no guest change flow exists; B37 built cancel only | DR-147 |
| 9 | FEAT-017: navigation at the top in a browser | DR-129: phone module bar at the bottom | DR-142 |
| 10 | FEAT-017: landscape not supported | DR-130: phone landscape supported (list view) | DR-142 |
| 11 | FEAT-018 / CHG-006: tablets show the desktop layout | DR-122 to DR-127 (tablet layout, merged in PR #58) | DR-143 |
| 12 | FEAT-014: counters out of the toolbar | DR-127 and DR-129 (2) keep the totals in the day header | DR-142 |
| 13 | FEAT-014, FEAT-017: Today screen | DR-95 (10): no location dashboard in v2.0; no Today screen exists | DR-144 |
| 14 | FEAT-014, FEAT-017: Guests and Messages screens, replying to guests | not built; inbound messages are stored only as opt-outs | DR-145 |
| 15 | CHG-002 changes B18, T15, T17 | the languages decision is **B7**; it changes too, with block B16 | DR-138 |
| 16 | FEAT-019: ICU plurals; default = location language; switch in the user menu | i18next plural suffixes accepted at review #1 (DR-51); T17 Dutch default; top-bar switch DR-70, DR-123 | DR-138 |
| 17 | FEAT-019: "change" and "review request" messages | not in the B22b template set (DR-74) | DR-138 |
| 18 | FEAT-020: weekday 0–6 | repository convention 1–7, Monday = 1 | none — the spec defers to the convention |
| 19 | CHG-003 domain `book.guestit.nl` | B17, DR-05, DR-30, ADR 0012, DEPLOYMENT-AND-OPERATIONS say `reserve.guestit.com` | applied in step 5 |

## 4. Proposed order

The handover's order, adjusted for what the gap analysis found:

1. **FEAT-019 languages** — first, as the handover says. Can start once DR-138
   is answered; the DE/FR texts ship marked "unreviewed" until DR-132.
2. **FEAT-018 layout mode and CI screen audit** — after DR-143.
3. **FEAT-016 activity log** — moved forward: it reuses the audit that exists,
   and FEAT-013 and FEAT-020 write entries it must show.
4. **FEAT-020 type availability** — after DR-139.
5. **FEAT-015 permission overrides**, including the Settings → Staff screen.
6. **FEAT-013 zone management** — after DR-137 and DR-140.
7. **FEAT-017 phone version** and **FEAT-014 refinements** — after DR-142,
   DR-144, DR-145; the Today, Guests and Messages screens are new work that the
   size estimates in the handover do not include.
8. **FEAT-021 widget editor**, then **FEAT-022 confirmation e-mail**, with
   CHG-003 and CHG-004 — after DR-146 and DR-147.

Each feature: one branch `feature/FEAT-0nn-<name>` from `main`, one pull
request, every acceptance criterion with the test that proves it, forward-only
migrations, catalogues in all four languages once FEAT-019 is merged,
`DEVELOPMENT-STATUS.md` updated. Commits stay local; the product owner pushes.

## 5. Step 5 — documents (after approval)

- Copy the specifications to `docs/features/FEAT-0nn-<name>/` with the
  repository IDs and a note naming the handover ID.
- Add the handover-003 rows to `../HANDOVER-REGISTER.md` (with the ID mapping).
- Add CHG-001 … CHG-006 to `../../decisions/DECISION-REGISTER.md` § 3 and
  correct the master: B7, B18, T17 (languages), B17 and DR-05 (domain), B17 and
  FEAT-009 (Google level 1); block B16 in the build plan.

## 6. Not checked

- Nothing was run on real phones or tablets; FEAT-017 AC-2/AC-3 and FEAT-018
  AC-2 stay open for the product owner (DR-25).
- The prototype (`reference-demo/`) was not run; its screenshots and specs were
  read.
- Performance of the activity log at 100,000 entries was not measured.
- The German and French glossary was not reviewed.
