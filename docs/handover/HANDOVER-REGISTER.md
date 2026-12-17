# Handover register — Guestit Reservations

The single source of truth for what has been transferred to development, and
what has not. Maintained under `CLAUDE.md` § 11.

A feature appears here once. It moves through its statuses in place; it is
never transferred twice. Specification status, handover status and
implementation status are tracked separately: a feature that has been handed
over has not therefore been implemented.

**Version 2.0 (2026-11-11).** The approved decisions of 2026-11-11 changed the
architecture (a standalone application), so handover-002 re-baselines the
documentation instead of adding one more delta. Every change against
handover-001 is listed in `../decisions/DECISION-REGISTER.md` § 3; the version
1.0 text stays in git history and `../../archive/v1.0/`.

---

## 1. Handovers

| ID | Date | Baseline / previous | Contents | Status |
|---|---|---|---|---|
| handover-001 | `TO CONFIRM` | — (first) | The complete v1.0 production handover: 26 build blocks B01–B26, 113 feature IDs, 7 ADRs | **Handed Over** — confirmed by the Product Owner on 2026-11-05 |
| handover-003 | 2026-12-03 (received) | handover-002 | Guestit Book update: ten feature specifications (repository IDs FEAT-020, FEAT-021, FEAT-022 for the handover's FEAT-010 to FEAT-012, which clash with existing IDs; FEAT-013 to FEAT-019 unchanged), changed decisions CHG-001 to CHG-006, open items DR-NEW-1 to DR-NEW-6 (registered as DR-132 to DR-136 and DR-140), prototype v48 as reference | **Handed Over** — plan approved by the Product Owner on 2026-12-03; specifications copied into `../features/` |
| handover-002 | 2026-11-11 (prepared) | handover-001 | Documentation package v2.0: master v1.1, decision register, standalone architecture, build plan B01–B37, FEAT-002 to FEAT-009 approved with v2.0 decision updates, FEAT-001 superseded, defect fixes DEF-001, DEF-005, DEF-006, DEF-007, DEF-008 | **Ready for Handover** — becomes Handed Over when the Product Owner confirms the transfer took place |

**Open question — `TO CONFIRM`.** The Product Owner has confirmed that the
initial handover took place, but the exact date has not been recorded here.
It is left as `TO CONFIRM` rather than estimated. Fill it in and this register
is complete.

### handover-003 — Guestit Book update of 3 December 2026

See `handover-003/HANDOVER-003.md` and the gap analysis `handover-003/PLAN.md`.

### handover-002 — documentation v2.0

See `handover-002/HANDOVER-SUMMARY.md`.

### handover-001 — the baseline

See `handover-001/HANDOVER-SUMMARY.md`.

- **Package:** `guestit-reservations-production-handover-v1.0-github-ai-native-ready.zip`
- **Title:** Guestit Reservations Production Handover v1.0 — GitHub Native,
  Claude Code Ready, Codex Review Ready
- **Scope:** everything in that package. All 113 feature IDs across the domains
  AIMIG, AUDIT, AUTH, CAP, GUEST, HQ, IMPORT, OPT, PRED, REP, RES, SET, SVC,
  SYS and TABLE are **EXISTING** from this point on.
- **Repository / commit:** `TO CONFIRM` — not recorded at the time.

Everything in that package is transferred. Nothing from it is re-specified in a
later handover. A change to any of it is documented as a change *to* that
feature, referencing it.

---

## 2. Feature register

Features specified **after** the baseline. Feature IDs are allocated here and
never reused.

| Feature ID | Name | Module | Spec status | Handover | Implementation |
|---|---|---|---|---|---|
| FEAT-001 | Adopt the Guestit Login module as the identity layer for B05 | Identity and access (AUTH) | **Superseded** — v2.0: replaced by the own sign-in of ADR 0013 and decision B1; do not build | — | not started |
| FEAT-002 | Prospect self-service sign-up and trial | Identity and access (AUTH) / Onboarding | **Approved** — v2.0 decision update 2026-11-11 (decisions B4, B5, B9) | in handover-002 (prepared) | not started — block B28 |
| FEAT-003 | Reservation types with colours, in the widget and the back office | Reservations / Configuration / Widget | **Approved** — v2.2 + v2.0 decision update 2026-11-11 | in handover-002 (prepared) | not started — block B29 |
| FEAT-004 | Paperclip indicator for additional information | Reservations / Back-office UI | **Approved** — v2.2 + v2.0 decision update | in handover-002 (prepared) | not started — block B31 |
| FEAT-005 | Screenshots and documents on reservations | Reservations / Security / Storage | **Approved** — v2.2 + v2.0 decision update | in handover-002 (prepared) | not started — block B30 |
| FEAT-006 | Invoice details on a reservation | Reservations / Guests | **Approved** — v2.2 + v2.0 decision update | in handover-002 (prepared) | not started — block B31 |
| FEAT-007 | Booking Experiences — rewarded time shifts in the widget, frozen agreements, issue tracking, reporting | Widget / Reservations / Configuration / Reporting | **Approved** — v1.1 + v2.0 decision update | in handover-002 (prepared) | not started — block B32 |
| FEAT-008 | Native Guestit POS integration — V1 scope: inbound walk-ins only | Integrations / Reservations | **Approved** — v1.0 + v2.0 decision update (POS-facing API post-launch) | in handover-002 (prepared) | not started — block B35 |
| FEAT-009 | Google Reservations — V1 scope: phase 1 (reservation link per location) | Integrations / Public booking / Reporting | **Approved** — v1.0 + v2.0 decision update (phase 2 pending Google, phase 3 deferred) | in handover-002 (prepared) | not started — block B33 |
| FEAT-011 | Staff design finished, and the whole app responsive | Web front end | **Requested** — product owner 2026-11-23 (register DR-117) | not handed over | implemented on local branch `feature/FEAT-011-staff-design-responsive`, pending review |
| FEAT-012 | Guestit Book passwordless sign-in, with a password backup | Identity and access (AUTH) / Web | **Requested** — product owner 2026-11-23, reviewed 2026-11-24 (register DR-119) | not handed over | Codex on `feature/B05-book-passwordless`; review fixes on local branch `feature/B05-passwordless-review`, pending written approval |
| FEAT-013 | Zone management: reorder, rename, add, remove with relocation | Floor / Configuration | **Approved** — product owner 2026-12-03 | handover-003 | implemented, pending review (`feature/FEAT-013-zone-management`) |
| FEAT-014 | Workspace refinements: one toolbar, filters menu, Today, Guests, Messages | Web front end | **Approved** — product owner 2026-12-03 | handover-003 | implemented, pending review: Today and Messages (`feature/FEAT-017-phone-version`); toolbar, Filters menu, Guests, settings check (`feature/FEAT-014-workspace-refinements`) |
| FEAT-015 | Permissions per staff member | Identity and access (AUTH) | **Approved** — product owner 2026-12-03 | handover-003 | implemented, pending review (`feature/FEAT-015-staff-permission-overrides`) |
| FEAT-016 | Activity log in Reports | Reporting / Audit | **Approved** — product owner 2026-12-03 | handover-003 | implemented, pending review (`feature/FEAT-016-activity-log`) |
| FEAT-017 | Phone version of the staff workspace | Web front end | **Approved** — product owner 2026-12-03 | handover-003 | implemented, pending review (`feature/FEAT-017-phone-version`); real-iPhone checks open (DR-134) |
| FEAT-018 | Tablet shows the desktop layout; supported screen sizes | Web front end / CI | **Approved** — product owner 2026-12-03 | handover-003 | implemented, pending review (`feature/FEAT-018-screen-sizes`) |
| FEAT-019 | Four languages; the guest chooses | Cross-cutting | **Approved** — product owner 2026-12-03 | handover-003 | implemented, pending review (`feature/FEAT-019-languages`) |
| FEAT-020 | Reservation type availability: zones, weekdays, arrival times (handover ID FEAT-010) | Reservations / Engine | **Approved** — product owner 2026-12-03 | handover-003 | implemented, pending review (`feature/FEAT-020-reservation-type-availability`) |
| FEAT-021 | Booking widget editor with draft and publish (handover ID FEAT-011) | Widget / Configuration | **Approved** — product owner 2026-12-03 | handover-003 | part (a) implemented, pending review: editor, draft, Publish, Restore, real preview (`feature/FEAT-021-widget-editor`; DR-157); part (b) implemented, pending review: images, direct editing, embed code, allowed domains (`feature/FEAT-021-widget-images-embed`; DR-158) |
| FEAT-022 | Confirmation e-mail designed independently of the widget (handover ID FEAT-012) | Messaging | **Approved** — product owner 2026-12-03 | handover-003 | implemented, pending review: e-mail design in the widget editor, Change and Cancel buttons, guest change flow (`feature/FEAT-022-confirmation-email`; DR-159); AC-5 manual mail-client check open |
| FEAT-023 | Quick "New reservation" panel as in the prototype v48 | Reservations | **Approved** — product owner 2026-12-09 | after handover-003 | implemented, pending review: floating panel, name in parts, automatic table, guest suggestions (`feature/FEAT-023-prototype-parity`; DR-160) |
| FEAT-024 | The whole staff app as in the prototype v48 | All staff screens | **Approved** — product owner 2026-12-09 | after handover-003 | in progress on `feature/FEAT-024-prototype-parity` (DR-161); status per package in the feature prompt |
| FEAT-025 | Gift cards and packages (Cadeaubonnen & arrangementen) | Gift cards / Widget / Reservations / Reporting | **Approved** — product owner 2026-12-10 (register DR-164) | handed over 2026-12-10 (product owner in chat: "Ja, begin fase 1") | P1 in progress on `feature/FEAT-025-gift-cards` |
| FEAT-026 | Marketing and campaigns (Marketing & campagnes): e-mail, SMS, automations | Marketing / Guests / Messaging / Reporting | **Approved** — product owner 2026-12-10 (register DR-165, DR-166) | handed over 2026-12-10 (product owner in chat) | P1 (e-mail campaigns) built on `feature/FEAT-026-marketing`, not merged; integration suites NOT RUN (register DR-175) |
| FEAT-027 | Universal AI-powered data import | Import, Guestit Admin | **Approved** — product owner 2026-12-10 | after handover-003 | in progress on `feature/FEAT-027-ai-data-import` (DR-178) |

**Version 2.0.** Each FEAT document now starts with a *v2.0 decision update*
that takes precedence over the rest of the document. Handover status moves to
`Handed Over` only on the Product Owner's confirmation. None of the nine is
implemented in production code.

Earlier history of these statuses:

Until 2026-11-11, FEAT-001 and FEAT-002 were `Draft`: demonstrated in a working
prototype, not yet approved. FEAT-003 to FEAT-006 are `Approved`: the customer confirmed the
requirements and the Product Owner forwarded them on 2026-11-05. Each is at
**version 2.2**: version 1 was the unconfirmed draft, version 2 the confirmed
requirements, 2.1 refines a few *proposed* choices after building the demo, and
2.2 is editorial — the build-block references were corrected against
`docs/implementation/BUILD-PLAN.md` (no requirement, proposal or acceptance
criterion changed; each document lists the changes). FEAT-007 is `Approved` at
**version 1.1**: the Product Owner specified its requirements on 2026-11-05;
version 1.1 of the same day stores the use of a reward as redemption records,
so that FEAT-008 builds on it (no requirement changed; its documents list the
changes). FEAT-008 is `Approved` at **version 1.0**, specified by the Product
Owner on 2026-11-05. FEAT-009 is `Approved` at **version 1.0**, specified by the
Product Owner on 2026-11-06. The proposals in these are ours and apply unless
overruled. None of the nine has been handed over, and none has been built in the
production codebase.

### FEAT-001 — Adopt the Guestit Login module as the identity layer for B05

`../features/FEAT-001-guestit-login-identity-layer/`

Resolves the open question in **ADR 0001**: *"Whether that layer already exists
is established in B01."* It does exist. The passwordless sign-in of the Guestit
CMS was extracted on 2026-10-21 as a standalone module with a server contract
and 20 behaviour tests, and is supplied to this project. B05 therefore
implements an existing, specified contract instead of discovering and designing
one.

This **modifies how B05 is built**. It does not add a feature: AUTH-001, -002,
-003, -007 and -008 are already in the baseline.

### FEAT-002 — Prospect self-service sign-up and trial

`../features/FEAT-002-prospect-self-service-signup/`

Genuinely **NEW**. The baseline contains no self-service registration, no
prospect flow and no trial period: the word does not occur in any baseline
document. Today a restaurant can only enter the system by being invited
(AUTH-004). This feature lets a prospect register a restaurant, confirm their
e-mail with the same one-time code, and start a trial.

### FEAT-003 … FEAT-006 — customer feature request of 2026-11-05

Four requests from one customer. Received first as unconfirmed notes (version 1
of each feature, status `Draft`), then confirmed by the customer the same day
(version 2, status `Approved`). Each is documented separately so that it can be
handed over, changed or dropped on its own. Every document separates
**confirmed** requirements (stated by the customer), **proposed** choices (ours,
applied unless overruled) and **open** points (small, none blocking), and ends
with a *Changes since version 1* section.

| Feature | Against the baseline | What version 2 settled |
|---|---|---|
| FEAT-003 `../features/FEAT-003-reservation-types-and-colours/` | Coloured attributes, offers and a free-text *Occasion* already exist (SET-006, SET-004, SET-003). A single, countable, filterable *type* per reservation does not. | Mandatory whenever the widget setting is on; exactly one type; guests never see colours; add/edit/activate/deactivate; no effect on availability or duration. |
| FEAT-004 `../features/FEAT-004-paperclip-indicator/` | Attribute pills exist; a "has additional information" marker does not. Display only; persists nothing. | One paperclip for a remark or an attachment. **No allergy badge** — the customer decided allergens get no colour or icon of their own. |
| FEAT-005 `../features/FEAT-005-reservation-attachments/` | No general file storage exists anywhere in the baseline; only the import upload (IMPORT-001). | Images and PDF; clipboard paste preferred; view/delete from the details; authorised staff only; **no OCR**. Table-level attachments are no longer requested. Storage and scanning remain new platform components needing an ADR. |
| FEAT-006 `../features/FEAT-006-invoice-details/` | Invoice text today collapses into `Reservation.note`. No company or billing entity exists; the guest has name and e-mail. | Seven optional fields incl. a **free-text** description (not a pick-list); fill at booking or later; editable, findable; reuse guest data; no invoice generation. **Structured allergy fields withdrawn** by the customer — allergies stay in the remark. |

Dependencies inside the batch: FEAT-004 consumes FEAT-005 (attachment count)
and, as a proposed trigger, FEAT-006 (invoice details present). FEAT-003 is
independent. Nothing was added beyond what the customer confirmed; everything
else is marked proposed or open.

**Withdrawn between version 1 and version 2** (recorded so it is not revived by
accident): the separate allergy indicator (v1 FEAT-004), structured allergy
fields with special-category handling (v1 FEAT-006), and table-level
attachments (v1 FEAT-005 open point). The v1 folders
`FEAT-004-notes-and-allergy-indicators` and
`FEAT-006-allergy-and-invoice-details` were renamed; the feature IDs are
unchanged.

### FEAT-007 — Booking Experiences

`../features/FEAT-007-booking-experiences/`

Specified by the Product Owner on 2026-11-05. Genuinely **NEW**: the baseline
has no time-shift incentive, no reward agreement on a reservation, no record of
a reward being issued and no campaign cap. It sits next to three existing
concepts without replacing them — offers (SET-004, a product), reservation
types (FEAT-003, the purpose of a visit) and the widget's "quieter time" nudge
(prototype setting `nudge`, no reward) — and reads the existing availability,
capacity and assignment logic without changing it.

| Against the baseline | What version 1.0 settles |
|---|---|
| Availability (CAP-006), validation, seat suggestion and arrival pacing are reused read-only; the `Reservation` table is unchanged. | Offers only for times the normal availability check can honour; at most two alternatives plus the guest's own time; daily cap and optional total cap enforced under a lock at confirmation; the agreement frozen in a child record; the reward's use recorded as redemptions, never beyond the agreed quantity (v1.1); Smart Optimization as a deterministic rule (extra table round or spread arrivals) with a visible fallback to manual; reporting without revenue figures. |

Requires **ADR 0008** (cap enforcement under the experience row lock, after the
service lock domain of ADR 0003) in the implementing round. Open points O1–O10,
none blocking. FEAT-003 is not a dependency. FEAT-008 consumes this feature's
agreement and redemption record.

**Version 1.1 (2026-11-05).** The issue record moved from three `issued_*`
columns on the agreement to a `benefit_redemption` table (one row per use,
reversed by status, never deleted). Partial use, the POS device and order line
and a reversal history then fit without a later migration. No requirement
changed.

### FEAT-008 — Native Guestit POS integration

`../features/FEAT-008-pos-integration/`

Specified by the Product Owner on 2026-11-05. Genuinely **NEW**: the baseline
names the POS only as a future module of the shared identity layer (ADR 0001)
and as a possible source of revenue data (OPT-010); it has no event stream, no
module-to-module client, no benefit on a reservation and no record of a
benefit being used. The prototype lists *Guestit Kassa* as an integration
switch without behaviour.

| Against the baseline | What version 1.0 settles |
|---|---|
| The reservation routes, availability, `POST /assignments/feasible` and `TableAssignment` are reused; the POS is one more client ("one domain layer, several clients"). | No second reservation engine in the POS; benefits (experience agreement plus agreed free product, discount or arrangement) on the reservation; every use an immutable redemption, exactly once across replays and devices; one-tap application at the table, split and move without double benefits; offline-first with a local cache, staleness indicator, outbox and per-data-type conflict rules; installation credentials plus the acting operator; data minimisation; standalone use unchanged. |

The POS application is outside this repository: its part is a contract and
requirements, with a table of dependencies between the two teams
(FEATURE-HANDOVER § 4.1). Requires **ADR 0009** (location event feed) and
**ADR 0010** (Guestit module clients: installation credentials and acting
user). Open points O1–O9; O1–O4 (product ids, discount engine, table ids, feed
transport) must be agreed with the POS team before the POS-facing endpoints are
built. Depends on FEAT-007 v1.1 for experience rewards.

### FEAT-009 — Google Reservations

`../features/FEAT-009-google-reservations/`

Specified by the Product Owner on 2026-11-06. Genuinely **NEW**: the baseline
lists "Google Reserve" as deliberately not built; it already has the public widget
route `/book/:locationSlug`, the source value `google` and the columns
`external_system`/`external_id`, all reused. The prototype showed a "Google
Reserveren" integration as connected, with fixed figures; FEAT-009 replaces that
with a derived status and real counts.

| Against the baseline | What version 1.0 settles |
|---|---|
| The widget route, public availability and the public, authoritative booking path are the only way in; Smart Seating, the lock domain and idempotency apply to Google bookings unchanged. | Phase 1 for everyone: the reservation link is the widget route, origin via `?ref=google` (`source_detail`), a status that says *Verbonden* only with evidence, pause and switch-off for Google only, Google as a reporting channel with revenue only from POS payments, origin in the POS. Phases 2–3: a Google adapter module — merchant feed and action link, `rwg_token` conversions, services and availability feeds, booking server v3 (REST) and real-time updates — following Google's documentation as checked on 2026-11-06, tested against mocks, switched on only with Google's partner access. |

Requires **ADR 0011** (Google adapter as an integration module) and **ADR 0012**
(public widget domain and slug). **Decisions required before Phase 1:** O1 — the
specification names a .NET/C# backend while the baseline's target architecture
names PostgreSQL and leaves the backend to the compatibility review; O2 — public
domain and route, and a platform-unique slug, since `Location.slug` is unique per
organisation only. Google's own documentation contradicts one sentence of the
specification: links can be managed programmatically through the My Business Place
Actions API (with approved access and the owner's consent); recorded as an optional
Phase 1b, not built. Modifies FEAT-008 (origin in the POS view, a settlement
message for revenue) without changing FEAT-008's version. Externally blocked:
Phases 2–3 activation, see the feature's list of actions for Guestit.

### Demonstrations — not handovers

| Date | What | Contains | Status |
|---|---|---|---|
| 2026-11-05 | Netlify demo build (`guestit-reserveringen-netlify.zip`) | Sign-up and sign-in (FEAT-001 and FEAT-002, as prototype) in front of the round-13 prototype with FEAT-003 to FEAT-006 built in | Demonstration for the customer. It is not a handover and changes no implementation status. |
| 2026-11-05 | Netlify demo build, second edition (`guestit-reserveringen-netlify-v2.zip`) | The first edition plus FEAT-007 Booking Experiences (management, widget, back office, reporting) | Demonstration. Not a handover; no implementation status changes. |
| 2026-11-05 | Netlify demo build, third edition (`guestit-reserveringen-netlify-v3.zip`) | The second edition plus FEAT-008 (a stand-in POS with *Reserveringen*, table workspace, benefits, split and move, simulated network outage and synchronisation, handheld layout) and FEAT-007 v1.1 | Demonstration. Not a handover; no implementation status changes. |
| 2026-11-06 | Netlify demo build, fourth edition (`guestit-reserveringen-netlify-v4.zip`) | The third edition plus FEAT-009 Phase 1 (Google Reservations page, a public booking page per restaurant at `/boek/<slug>`, origin Google in Reservations, the POS and reports) and a clearly labelled test environment for Phases 2–3 | Demonstration. Not a handover; no implementation status changes. Nothing is sent to Google. |

The demo build is a prototype: the server, the mailbox and file storage run in
the browser. Its test evidence (the round-13 suites plus `e2e_klantwensen`,
and an end-to-end check of the site) shows that the *prototype* behaves as
specified; it says nothing about the production codebase.

Evidence for the second edition, measured on the build that was packaged:
the full prototype suite reports **1517 passed, 12 failed**. The 12 failures are
environmental and identical to the run on the unmodified baseline prototype:
five console errors in `tfase7` from an external resource the sandbox cannot
reach (`ERR_TUNNEL_CONNECTION_FAILED`), and seven package files in
`controleer_pakket` that live outside the prototype folder being tested. The
new suites: `e2e_experiences` 109/109 (browser), `t_experiences` 93/93 (engine);
the site check `t_site` 48/48 (desktop and 390 px). Building FEAT-007 found
one defect in its own first draft — the minimum booking lead time applied to
same-day offers only — fixed and covered before packaging.

Evidence for the third edition, measured on the build that was packaged: the
full prototype suite reports **1671 passed, 12 failed**. The 12 failures are
environmental and identical to the run on the unmodified baseline prototype
(five console errors in `tfase7` from the unreachable external resource, seven
package files in `controleer_pakket` outside the prototype folder). The new
suites: `e2e_pos` 92/92 (browser), `t_pos` 45/45 (engine). Re-run with
FEAT-008 in place: `e2e_experiences` 109/109, `t_experiences` 94/94, and
`e2e_klantwensen` 114/114, which now includes the DEF-003 checks — the editor
scrolls on a phone (390 px) and on two tablet sizes (1024 and 1180 px); the
same three checks fail on a build without the fix — and the DEF-004 check (the
editor header at 390 px, which fails without its fix; the tablet header is
checked unchanged). The site check `t_site` 56/56 (desktop and 390 px) adds
the POS in the demo restaurant, the waiter's access to it and a new restaurant
that starts without it. The existing suite caught one regression while
FEAT-008 was being built: `e2e_apparaten` failed because the first version of
the agreed-benefits card pushed the table choice out of reach on a tablet. The card is now one quiet line when empty, and the cause behind
the unreachable content was recorded as DEF-003; checking that fix on a phone
surfaced DEF-004.

Evidence for the fourth edition, measured on the build that was packaged: the
full prototype suite reports **1812 passed, 12 failed**; the 12 failures are the
same environmental ones as before (`tfase7` five, `controleer_pakket` seven). New
suites: `e2e_google` 49/49 (browser, interface only — including a booking through
the Google link in a second tab that appears in Reservations, the POS and the
report) and `t_google` 92/92 (engine). The site check `t_site` 70/70 adds the public
route `/boek/<slug>` without login on the site build, served with the same rewrite
rule as `netlify.toml`, a booking through it arriving at the signed-in workplace, a
new restaurant's own link and an unknown address; it checks that the public page is
visible, which caught one defect in the first build of the site: the page was
rendered but hidden by the gate's styling, fixed before packaging. The existing
code rules (`tfase6`) caught another: a clipboard fallback used the deprecated
`document.execCommand`; it now selects the link for the user instead. The behaviour
on Netlify itself (its rewrite) was not tested here.

---

## 3. Defects found in the baseline after handover

Not features. Recorded so they are not mistaken for new work, and not silently
repaired either — a change to transferred material is the Product Owner's call.

| ID | Severity | What | Status |
|---|---|---|---|
| DEF-001 | Minor (documentation) | prototype/README-EN.md is referenced by four canonical documents but is not in the handed-over package | **Fixed in v2.0** — `prototype/README-EN.md` added (handover-002) |
| DEF-002 | Minor (prototype) | In the round-13 prototype the reservation search field sets the query but does not re-render, so the list only filters on the next click (RES-010 requires search) | Fixed in the demo build only; the prototype file in the handed-over package is unchanged. Production is unaffected: RES-010 specifies a working search. |
| DEF-003 | Major (prototype) | In the round-13 prototype the reservation editor cannot be scrolled at viewport widths up to 1240 px — phones, and tablets such as the iPad mini, iPad and iPad Air even in landscape: at that breakpoint `.edcard{height:auto}` lets the card grow past the fixed, full-height slide-over, whose overflow is visible, so sections and the footer below the fold are unreachable | Fixed in the demo build only (`.slideover .edcard{height:100%}`, so the editor body scrolls inside the slide-over); the prototype file in the handed-over package is unchanged. For production, B17 should treat "the editor scrolls on tablet and phone" as an explicit E2E check. |
| DEF-004 | Minor (prototype) | In the round-13 prototype the header of the reservation editor squeezes the guest name to a few characters on a phone: `.op-id{flex:1;min-width:0}` lets the name block shrink to almost nothing before the action buttons wrap, so the buttons cover the name and the line below it breaks after every word. With DEF-003 fixed, that header also takes half of a 390 × 844 screen | Fixed in the demo build only (`.op-id{flex:1 1 120px}`: the buttons move to their own line first; tablet and desktop layouts are unchanged, checked at 1024, 1180, 1280, 1366 and 1440 px); the prototype file in the handed-over package is unchanged. |
| DEF-005 | Minor (documentation) | `README.md` (line 76) says `scripts/validate_docs.py` runs "114 checks"; the validator runs 135, as `CHANGELOG.md` (line 26) and `archive/v1.0/FINAL-HANDOVER-REPORT.md` (line 189) state | **Fixed in v2.0** — the README no longer states a count; the validator reports its own totals |
| DEF-006 | Minor (documentation) | The compatibility gate is dated two ways. `docs/implementation/BUILD-PLAN.md` is headed "Hard gate before B02" (line 27), while its own text (line 30) and `archive/v1.0/EXISTING-BACKEND-COMPATIBILITY-REVIEW.md` (line 3) require approval before B03, the database foundation; the validator check is named "hard gate before B03 recorded" and looks for the "before B02" heading. B02 cannot start before B01 — which delivers the filled-in review — is approved (B02's Definition of Ready; `archive/v1.0/FINAL-HANDOVER-REPORT.md` line 197), but whether the review's *approval* must precede B02 or only B03 is ambiguous. It matters for the technology stack: B02 sets up the toolchain for backend and frontend. | **Obsolete in v2.0** — the compatibility review and its gate are removed (ADR 0013) |
| DEF-007 | Major (tooling) | The review-loop scripts would fail at runtime: `scripts/check_pr.py` used undefined names left from translation (`fout`, `naam`); `prepare_review.py` cut the block text at a `STOP` marker and wrote `Iteration:` while `run_codex_review.py` searched for `Iteratie:`; several messages were still Dutch | **Fixed in v2.0** — scripts corrected and checked by the validator (`pyflakes`-clean, English) |
| DEF-008 | Minor (tooling) | Archiving the version 1.0 handover report in v2.0 made the prototype's package check (`prototype/tests/controleer_pakket.py`) fail on the missing version 1.0 handover report (now archived), which would turn the nightly full regression red | **Fixed in v2.0** — the check now expects `../FINAL-HANDOVER.md`; no behaviour check changed (`prototype/README-EN.md`) |

**DEF-001, evidence.** `scripts/validate_docs.py` on the shipped package reports
**133 PASS, 2 FAIL**. Both failures are this one missing file:

```
FAIL present and non-trivial: prototype/README-EN.md — 0 bytes
FAIL no broken document references — [('START-HERE.md', 'prototype/README-EN.md'),
     ('README.md', 'prototype/README-EN.md'),
     ('FINAL-HANDOVER-REPORT.md', 'prototype/README-EN.md'),
     ('CHANGELOG.md', 'prototype/README-EN.md')]
```

The file is absent from the package and from `MANIFEST.txt`. `START-HERE.md` is
the entry point a developer reads first, so the broken link is on the first page
they open. The fix is one document; it is not applied here because it changes
already-transferred material.

**DEF-005 and DEF-006** were found on 2026-11-11 while checking what the
package says about the technology stack. **DEF-007** was found on 2026-11-11
while reworking the review process for decision B21. All three, and DEF-001,
are resolved in the v2.0 package, which the Product Owner commissioned to change
transferred material where the decisions require it.

---

## 4. Open items that are not features

| Item | State |
|---|---|
| English translation of the prototype | **Stopped** by decision T17 (2026-11-11): the prototype stays Dutch; production is bilingual from block B16. Not handed over. |
| Exact date of handover-001 | `TO CONFIRM` (see § 1) |
| Validator entry for FEAT-001 | Obsolete: FEAT-001 is superseded. |
| Repository and commit of the baseline | `TO CONFIRM` (see § 1) |
