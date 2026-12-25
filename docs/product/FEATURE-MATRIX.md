# Feature matrix

Version 2.0 (2026-11-11): the Block column follows the "Features" field of each
block in `../implementation/BUILD-PLAN.md` (checked by `scripts/validate_docs.py`);
rows for the features added in v2.0 are at the end.

Every feature linked to UI, API, service, database, permission, tests and
build block. A gap in a column is visible work. Feature descriptions:
`FEATURE-INVENTORY.md`. Build blocks:
`../implementation/BUILD-PLAN.md`.

| Feature | UI | API | Service (module) | Database | Permission | Tests | Block |
|---|---|---|---|---|---|---|---|
| RES-001 | Reservations → new | `POST /reservations` | Reservations, Capacity | Reservation, Guest | `reservation.create` | `acc`, `t_capaciteit`, `e2e_flows` | B13, B15, B17 |
| RES-002 | Public booking pages (`/book/:slug`) | `GET /public/book/:slug/availability`, `POST /public/book/:slug/holds`, `POST /public/book/:slug/reservations` | Reservations, Availability | Reservation, Guest, CapacityHold | public | `e2e_instellingen`, `t_widget8` | B14, B15, B37 |
| RES-003 | Reservation editor | `PATCH /reservations/:id` | Reservations, Capacity | Reservation | `reservation.modify` | `t_capaciteit`, `acc` | B13, B15, B17 |
| RES-004 | Editor → cancel | `POST /reservations/:id/cancel` | Reservations | Reservation | `reservation.cancel` | `t_dienstid`, `e2e_toewijzen` | B13, B15, B17 |
| RES-005 | Editor → no-show | `PATCH /reservations/:id` | Reservations | Reservation | `reservation.cancel` | `e2e_flows` §9 | B13, B15, B17 |
| RES-006 | Editor, matrix, floor | `POST /reservations/:id/visit` | Reservations | Reservation | `reservation.service` (Floor Staff included) | `acc`, `tregr` | B13, B15, B17 |
| RES-007 | Stay → automatic checkout (setting, block B22b) | internal job; `PUT /orgs/:o/locations/:l/service-settings` (`autoCheckoutMinutes`) | Reservations (job) | Reservation, LocationServiceSettings | system; `settings.modify` | `t_middernacht` | B13, B17, B22 |
| RES-008 | Reservations → walk-in | `POST /reservations` | Reservations, Tables | Reservation | `reservation.create`, `table.assign` | `e2e_instellingen` §4 | B18 |
| RES-009 | Waitlist | `GET/POST /waitlist` | Reservations | WaitlistEntry | `reservation.create` | `acc` §20/21 | B17 |
| RES-010 | Reservations → search/filters | `GET /reservations` | Reservations | Reservation | `reservation.read` | `acc` | B15, B16, B17 |
| RES-011 | Day view, time matrix | `GET /reservations?businessDate=` | Reservations | Reservation | `reservation.read` | `tfase7`, `e2e_apparaten` | B16, B17 |
| RES-012 | Service view | `GET /operational-day` | Services, Reservations | Service, Reservation | `reservation.read` | `e2e_dienst`, `e2e_dienstid` | B15, B16, B17 |
| RES-013 | Guest manage page | `GET/POST /manage/:token` | Reservations (manage token) | Reservation | public with token | `e2e_annuleren` | B15, B37 |
| RES-014 | Public booking page and editor (large-party request) | `POST /reservations` | Reservations | Reservation | public | `e2e_instellingen` §1 | B13, B15, B17, B37 |
| CAP-001 | Arrival settings, editor | server-side check | Capacity | Service, Reservation | `capacity.modify` (to configure) | `t_dienstid`, `t_ronde13` §4 | B12 |
| CAP-002 | Zone settings, editor | server-side check | Capacity | Zone, Reservation | `capacity.modify` | `t_capaciteit`, `e2e_capaciteit` | B12 |
| CAP-003 | Table picker, matrix | server-side check | Capacity, Tables | Table, Reservation | — | `t_capaciteit`, `tregr` | B12 |
| CAP-004 | Floor & time matrix | `PUT /orgs/:o/locations/:l/capacity-settings` | Capacity | Zone | `capacity.modify` | `e2e_overboeken` | B10, B12 |
| CAP-005 | Arrival settings | `PATCH /services/...` | Capacity | ArrivalWindow | `capacity.modify` | `t_inst` | B12 |
| CAP-006 | Widget, host stand | `GET /availability[/month]` | Availability | — (derived) | public/`reservation.read` | `e2e_kalender`, `t_widget8` | B12, B14 |
| CAP-007 | Override prompt | `POST /reservations` (`override`) | Capacity, Audit | AuditEvent | `reservation.overbook` | `t_inst`, `e2e_ronde13` | B12 |
| SVC-001 | Opening hours | `PUT /orgs/:o/locations/:l/services/:id` | Services | Service | `settings.modify` | `e2e_middernacht` | B09, B22 |
| SVC-002 | Service editor → channels | `PUT /services/:id` | Services | ServiceChannelPolicy | `settings.modify` | `t_ronde13` §1, `e2e_ronde13` | B09, B22 |
| SVC-003 | Service editor → limit | `PUT /services/:id` | Services, Capacity | Service | `capacity.modify` | `t_ronde13` §4 | B09, B22 |
| SVC-004 | Availability → exception | `POST /service-exceptions` | Services | ServiceException | `settings.modify` | `t_ronde13` §2 | B09, B22 |
| SVC-005 | everywhere (derived) | `GET /operational-day` | Services | — (derived) | — | `t_middernacht`, `t_ronde13` §3 | B09, B22 |
| SVC-006 | Service editor → archive | `PUT /services/:id` | Services | Service | `settings.modify` | `t_ronde13` §7 | B09, B22 |
| SVC-007 | Stay duration | `PUT /orgs/:o/locations/:l/service-settings` | Services | LocationServiceSettings | `settings.modify` | `t_inst` | B09, B22 |
| TABLE-001 | Tables & zones | `CRUD /orgs/:o/locations/:l/zones` | Tables | Zone | `settings.modify` | `e2e_capaciteit` | B10, B22 |
| TABLE-002 | Tables & zones | `CRUD /orgs/:o/locations/:l/tables` | Tables | Table | `settings.modify` | `t_ids`, `e2e_capaciteit` | B10, B22 |
| TABLE-003 | Combinations | `CRUD /table-combinations` | Tables | TableCombination | `settings.modify` | `e2e_combinaties` | B10, B22 |
| TABLE-004 | Editor, assignment panel | `PATCH /reservations/:id` | Tables, Capacity | Reservation | `table.assign` | `e2e_toewijzen` | B18 |
| TABLE-005 | To be assigned | `GET /reservations?unassigned` | Reservations | Reservation | `table.assign` | `e2e_toewijzen`, `e2e_dienstid` | B18 |
| TABLE-006 | Floor overview (tiles; drawn floor plan, FEAT-041) | `GET /floor`, `GET /floor-plan` | Tables | Zone, Table | `reservation.read` | `acc` | B10, B18 |
| GUEST-001..004 | Guests | `CRUD /guests` | Guests | Guest, GuestTag | `guest.*` | `t_ids`, `acc` | B08 |
| SET-001..007 | Settings | `GET/PUT /orgs/:o/locations/:l/settings`, `CRUD …/offers`, `…/phases`, `…/tags` | Settings | LocationReservationSettings, LocationWidgetSettings, Offer, ReservationPhase, TagDefinition, NotificationTemplate (B22b: `…/notification-templates`) | `settings.modify` | `t_inst`, `t_aanbod`, `t_widget8` | B13, B22, B37 |
| REP-001..003 | Reporting | `GET /reports/*` | Reporting | — (queries) | `report.read` | `t_rap` | B21 |
| REP-004 | HQ reporting | `GET /orgs/:o/reports/summary` (DR-88) | Reporting | — | `report.read` (org) | new | B21 |
| REP (FEAT-025) | Reports and HQ reports → gift cards (sold, redeemed, expired, outstanding liability, by product and month, packages booked; DR-171 g) | `GET /…/:l/reports/gift-cards`, `GET /orgs/:o/reports/gift-cards` | Reporting | — (reads GiftCard, GiftCardEntry, ReservationGiftCard) | `report.read` + `giftcard.read` | new | FEAT-025 |
| AUTH-001..010 | Sign-in with password, PIN switch, step-up, user management | `/auth/*`, `/users/*` | Identity | User, PasswordCredential, StaffPin, TrustedDevice, Membership, Session, OneTimeToken | `user.manage`, `device.trust` | new | B05, B06, B16 |
| HQ-001..005 | HQ environment | `/orgs/:o/settings`, `/orgs/:o/offers`, `/orgs/:o/locations/*` | Tenancy | Organisation, Location, OrganisationSettings, OfferLocationOff | `location.manage` | new | B04, B08, B22 (block B22c: HQ → Locations screen, list, create, edit) |
| IMPORT-001..010 | Settings → Data Import (IMPORT-010 deferred, decision B15) | `/imports/*` | Imports | ImportJob, ImportRecord | `import.execute` | new | B23, B24, B25 |
| AUDIT-001..003 | History in editor, audit search | `GET /audit` | Audit | AuditEvent | `audit.read` | `t_audit` | B07, B17 |
| AIMIG-001..004 | Settings → Data → Import (built B23: upload, analysis, AI proposal with the simulated provider, manual mapping; real AI off until DR-23, real files DR-24; DR-101) | `POST /imports`, `GET /imports[/:id]`, `/imports/:id/analyze\|map` | Imports + AI Interpretation | ImportJob, ImportSource, ImportMapping | `import.execute` | new (B23) | B23 |
| AIMIG-005..007 | Import → dry run → exceptions by cause, decisions (built B24: in-file grouping, matching with the B08 rules, conflicts never chosen, merges only planned; DR-102) | `/imports/:id/dry-run`, `GET /imports/:id/exceptions`, `/imports/:id/resolve` | Imports | EntityResolutionCandidate, ImportRecord | `import.execute`, `guest.merge`, `import.dietary` | new (B24) | B24 |
| AIMIG-008..009 | Import → preview (built B24: figures from the stored plans, status conversions, unknown values, dietary statement) | `/imports/:id/dry-run` | Imports | ImportRecord | `import.execute` | new (B24) | B24 |
| AIMIG-010..013 | Import → commit, progress, result, reconciliation, report, rollback (built B25: jobs in the api, writes only through the guest and reservation services, version-safe rollback, no guest messages; DR-103) | `/imports/:id/commit\|resume\|rollback`, `GET /imports/:id/report` | Imports (commit service) | ImportJob, ImportRecord, Provenance, AuditEvent | `import.execute`, `guest.merge` for a planned merge | new (B25) | B25 |
| AIMIG-014 | — | adapter layer | Imports | — | `import.execute` | — (deferred, decision B15) | — (deferred) |
| OPT-001 | — (internal) | `POST /assignments/feasible` | Constraint Engine | Table, Zone, Service | internal | `t_capaciteit` → unit | B11 |
| OPT-002..003 | Floor overview, service view | `POST /assignments/plan` | Optimizer | TableAssignment, OptimizerConfig | internal | new | B19 |
| OPT-004 | Reservation editor | `PATCH /reservations/:id` | Optimizer + Reservations | TableAssignment | `table.assign` | new | B19 |
| OPT-005..006 | Recommendations panel | `GET /assignments/recommendations`, `POST /apply` | Optimizer | OptimizerDecision | `table.assign` | new | B20 |
| OPT-007 | Floor map, editor | `POST /assignments/:id/lock\|unlock` | Optimizer | TableAssignment | `table.lock` | new | B20 |
| OPT-008..009 | Explanation view, reporting | `GET /assignments/:id/explain`, `GET /optimizer/decisions` | Optimizer + Audit | OptimizerDecision | `reservation.read`, `audit.read` | new | B20 |
| OPT-013 | Reports → Watcher (FEAT-037) | `GET /reports/advice` | Reporting | Availability, AvailabilityDemand | `report.read` | new | B21 |
| OPT-010 | Reports → Table planner | `GET /reports/optimizer` | Reporting | OptimizerDecision, Prediction, AvailabilityDemand | `report.read` | new | B21b |
| OPT-011 | Settings → optimization | `PUT /optimizer/config` | Optimizer | OptimizerConfig | `optimizer.configure` | new | B19 |
| OPT-012 | Tables & zones | `CRUD /table-blocks` | Tables | TableBlock | `settings.modify` | new | B10 |
| PRED-001..005 | Duration and demand hints in the UI (editor, day view, reports; advisory, DR-89) | `GET /predictions?date&kind` | Prediction Service | Prediction | `prediction.read` | new | B21b |
| CAP-008 | — | server-side | Capacity | Reservation | — | `t_capaciteit` → unit | B12 |
| TABLE-007..009 | Floor overview, table editor | `CRUD /tables`, `/table-blocks` | Tables | Table, TableBlock | `table.assign`, `settings.modify` | new | B10, B18, B22 |
| SYS-001..003 | Message log, reservation → Messages (block B22b); delivery status, SMS sending and opt-out (block B36, simulated provider, DR-100) | internal; `GET /orgs/:o/locations/:l/notifications`; `POST /integrations/messaging/:provider/webhook` | Notifications, Platform | Notification, DeliveryEvent, ReservationManageToken, JobRun | system; `reservation.read` (log) | new | B01, B02, B07, B22, B26, B36 |
| ONB-001..008 | Sign-up pages, trial banners | `/onboarding/*` | Onboarding, Tenancy, Identity | Organisation, TrialState, User | public, then owner | new | B04, B28 |
| ADM-001..003 | Guestit Admin console | `/admin/*` | Onboarding, Integrations | Organisation, ExternalRestaurantLink, PosConnection | `organisation.create`, `external_link.verify`, `trial.convert`, `integration.manage` | new | B04, B27, B34, B35 |
| RES-015 | Widget type step, editor type chips, list colours | per FEAT-003 | Reservations, Settings | ReservationType | `settings.modify`, `reservation.modify` | `e2e_klantwensen` (prototype) | B29 |
| RES-016 | Paperclip in list, time matrix, HQ overview and the details' header (block B31; one predicate `hasAdditionalInfo`) | `Reservation.hasInvoiceDetails`, `attachmentCount`; HQ day list `hasRemark`, `attachmentCount`, `hasInvoiceDetails` | Reservations | — (derived) | `reservation.read` | `e2e_klantwensen` (prototype) | B31 |
| RES-017 | Attachments section (reservation details, General tab; block B30) | `GET/POST /…/reservations/:r/attachments`, `/…/attachments/:a/link`, `/content`, `DELETE` | Files | ReservationAttachment | `reservation.read` (view), `reservation.modify` (add, delete) | `e2e_klantwensen` (prototype) | B30 |
| RES-018 | Invoice details section (reservation details, General tab; block B31; saved on the guest per DR-93) | `invoiceDetails` on `POST`/`PATCH /…/reservations`; `?invoice=`; `PUT /orgs/:o/guests/:g/invoice-details` | Reservations, Guests | ReservationInvoiceDetails, `guest.invoice_details` | `reservation.read` (view), `reservation.modify` (change), `guest.read` / `guest.modify` (saved copy) | `e2e_klantwensen` (prototype) | B31 |
| CAP-009 | — | `POST /holds`, `POST /public/book/:slug/holds` | Capacity | CapacityHold | `reservation.create` / public | new | B12, B37 |
| HQ-006..007 | HQ reservations, sibling links | `/orgs/:o/reservations`, `/orgs/:o/reservations/week`, `/orgs/:o/sibling-links`, `/public/book/:slug` | Reservations, Tenancy | Reservation | `reservation.group_manage` / public | new | B22 (built in block B22c: day list, week strip, group_manage rule, sibling-link settings), B37 (public display) |
| EXP-001 | Settings → Booking Experiences (master switch, list, editor), the offer card on the booking page, the reward on the confirmation and manage page, the gift marker, the reward block in the reservation, the report card (block B32) | `/…/:l/booking-experiences…`, `/public/book/:slug/experiences`, `/experience-events`, `experience` on the public booking, `/…/reservations/:r/redemptions…`, `/…/reports/booking-experiences` | Experiences, Availability, Reservations | BookingExperience, ReservationExperience, BenefitRedemption, BookingExperienceEvent | `settings.modify`, `reservation.service` (record), `reservation.modify` (correct, keep/drop), `report.read` (DR-95 b) | `e2e_experiences`, `t_experiences` (prototype) | B32 |
| POS-001 | POS walk-in import and POS connections (settings; built B35 against the simulated POS, DR-99) | `/integrations/pos/:id/events`, `/…/pos-connections`, `/…/pos-connections/:id/secret`, `/…/pos-events`; Settings → Integrations → POS | Integrations | PosConnection, PosEvent | `integration.manage` | new | B35 |
| GGL-001 | Settings → Integrations → Google Reservations (derived status, the tagged link with copy and open, the link check, the Business Profile steps, "I added the link", connection types, listing data, pause / switch off / re-enable), the paused page for visitors from Google, the origin "Google · reserveringslink" in the list and editor, the Google channel card in the reports (block B33) | `/…/:l/integrations/google`, `…/reachability`, `google` and `409 GOOGLE_PAUSED` on the public booking, `/…/:l/reports/channels?source=google` | Integrations (google), Public booking, Reporting | GoogleIntegration, Reservation.source / source_detail (DR-96) | `settings.modify`, `report.read` | `apps/api/test/google/*`, `apps/web/e2e/google.e2e.ts`; `e2e_google`, `t_google` (prototype) | B33 |
| EXT-001..003 | Admin console links, sync status, onboarding from a record, read-only owned fields (built B34 against the simulated provider, DR-98) | worker jobs `external.sync-sweep`, `external.sync-link`; `/admin/external-links`, `/admin/external-records`, `/admin/organisations/from-external` | Integrations | ExternalRestaurantLink, ExternalSyncRun, ExternalProduct, RevenueRecord | `external_link.verify` | new | B04, B34 |
| SYS-004 | Language switch, locale files | — | Web app, Notifications | User.locale, Guest.language, Reservation.language | — | new | B01, B16 |
| SYS-005 | SMS usage report (built B36; Guestit Admin → SMS usage; `trial.convert`, DR-100) | `/admin/sms-usage` | Notifications | SmsUsageLedger | `platform_admin` | new | B36 |
| HQ-008 | — | — | — | — | — | — | — (unresolved, DR-01) |
| POS-002 | — | — | — | — | — | — | — (deferred: post-launch) |
| GGL-002 | — | — | — | — | — | — | — (pending Google's acceptance, DR-05) |
| GGL-003 | — | — | — | — | — | — | — (deferred, decision B14) |
