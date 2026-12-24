# Authorization matrix

Version 2.0 (2026-11-11): adds the Floor Staff role (decision B3), explicit HQ
cross-location rights (decision B8) and the Guestit Admin permissions (decisions B4, B5, B6, T9).

Authentication says **who** you are (`AUTHENTICATION.md`); authorization says
**what** you may do. Permissions are capability-based; roles are bundles. The
backend authorizes every action; hiding something in the frontend is never
sufficient.

## Scopes

| Scope | Meaning |
|---|---|
| `own_location` | the location of the membership |
| `selected_locations` | an explicit list of locations within the organisation |
| `organisation` | all locations of the organisation |
| `platform` | all organisations (Guestit internal only) |

## Standard roles

| Role | For whom | Scope | Core |
|---|---|---|---|
| `floor_staff` | waiters, floor team | own_location | check guests in, seat them, record rewards; **never** change or cancel a reservation (decision B3) |
| `host` | host staff | own_location | run the day, not configure |
| `reservation_manager` | shift lead | own_location | plus adjusting capacity and overbooking |
| `location_manager` | location manager | own_location | plus settings, team, import |
| `organisation_admin` | HQ administration; the person who registers a restaurant (FEAT-002) | organisation | all locations, HQ configuration, cross-location reservations (decision B8) |
| `read_only` | trainee, accountant | own_location or organisation | read only |
| `support` | Guestit support | platform, temporary and audited | read plus limited assist actions |
| `platform_admin` | Guestit Admin (internal) | platform | everything, a strictly limited number of people; the Guestit Admin console |

An organisation may compose its own roles from the same permissions. Block
B06 stores custom roles (`role.organisation_id`) and evaluates them like the
standard roles; the routes to create and change them come with the HQ settings
in block B22 (register DR-44).

## Matrix (role × permission)

Legend: ● = allowed · ○ = not allowed · ◐ = allowed with a reason (audit
mandatory)

| Permission | floor_staff | host | reservation_manager | location_manager | organisation_admin | read_only | support | platform_admin |
|---|---|---|---|---|---|---|---|---|
| `reservation.read` | ● | ● | ● | ● | ● | ● | ● | ● |
| `location.read` | ● | ● | ● | ● | ● | ● | ● | ● |
| `reservation.create` | ○ | ● | ● | ● | ● | ○ | ○ | ● |
| `reservation.modify` | ○ | ● | ● | ● | ● | ○ | ○ | ● |
| `reservation.cancel` | ○ | ● | ● | ● | ● | ○ | ○ | ● |
| `reservation.overbook` | ○ | ○ | ◐ | ◐ | ◐ | ○ | ○ | ◐ |
| `table.assign` | ○ | ● | ● | ● | ● | ○ | ○ | ● |
| `capacity.modify` | ○ | ○ | ● | ● | ● | ○ | ○ | ● |
| `settings.modify` | ○ | ○ | ○ | ● | ● | ○ | ○ | ● |
| `guest.read` | ● | ● | ● | ● | ● | ● | ● | ● |
| `guest.modify` | ○ | ● | ● | ● | ● | ○ | ○ | ● |
| `guest.export` | ○ | ○ | ○ | ● | ● | ○ | ○ | ◐ |
| `guest.merge` | ○ | ○ | ○ | ● | ● | ○ | ○ | ◐ |
| `table.lock` | ○ | ● | ● | ● | ● | ○ | ○ | ● |
| `optimizer.configure` | ○ | ○ | ○ | ● | ● | ○ | ○ | ● |
| `prediction.read` | ○ | ● | ● | ● | ● | ● | ● | ● |
| `import.execute` | ○ | ○ | ○ | ● | ● | ○ | ○ | ● |
| `user.manage` | ○ | ○ | ○ | ● | ● | ○ | ○ | ● |
| `location.manage` | ○ | ○ | ○ | ○ | ● | ○ | ○ | ● |
| `report.read` | ○ | ● | ● | ● | ● | ● | ● | ● |
| `audit.read` | ○ | ○ | ○ | ● | ● | ○ | ● | ● |
| `reservation.service` | ● | ● | ● | ● | ● | ○ | ○ | ● |
| `reservation.group_manage` | ○ | ○ | ○ | ○ | ● | ○ | ○ | ● |
| `device.trust` | ○ | ○ | ○ | ● | ● | ○ | ○ | ● |
| `integration.manage` | ○ | ○ | ○ | ● | ● | ○ | ◐ | ● |
| `organisation.create` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● |
| `external_link.verify` | ○ | ○ | ○ | ○ | ○ | ○ | ◐ | ● |
| `trial.convert` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● |
| `organisation.read` | ○ | ○ | ○ | ○ | ○ | ○ | ● | ● |
| `support.access` | ○ | ○ | ○ | ○ | ○ | ○ | ● | ○ |
| `support.manage` | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● |
| `import.dietary` | ○ | ○ | ○ | ○ | ● | ○ | ○ | ○ |
| `audit.activity_read` | ○ | ○ | ● | ● | ● | ○ | ● | ● |
| `giftcard.read` | ● | ● | ● | ● | ● | ● | ● | ● |
| `giftcard.sell` | ○ | ● | ● | ● | ● | ○ | ○ | ○ |
| `giftcard.redeem` | ● | ● | ● | ● | ● | ○ | ○ | ○ |
| `giftcard.adjust` | ○ | ○ | ○ | ● | ● | ○ | ○ | ○ |
| `giftcard.manage` | ○ | ○ | ○ | ● | ● | ○ | ○ | ○ |
| `marketing.read` | ○ | ○ | ● | ● | ● | ● | ○ | ● |
| `marketing.edit` | ○ | ○ | ● | ● | ● | ○ | ○ | ○ |
| `marketing.send` | ○ | ○ | ○ | ● | ● | ○ | ○ | ○ |
| `marketing.settings` | ○ | ○ | ○ | ○ | ● | ○ | ○ | ○ |

*Since DR-202:* the advanced options of a reservation need `settings.modify` at
the location besides their own permission, for example `table.lock` or
`reservation.modify` for an attachment. The register lists the fields and the
actions; a route declares it with `advanced: true`.

`reservation.service` covers the floor work of decision B3: visit status
(arrived, seated, finished) and recording a reward as a redemption. Changing
date, time, party, table or status, and cancelling, need `reservation.modify` or
`reservation.cancel`, which Floor Staff do not have. A walk-in is a new
reservation (`reservation.create`). `reservation.group_manage` lets HQ users
create, edit and cancel reservations at every location of their organisation;
each such action is audited with the HQ actor and the target location (decision B8).
*Enforced since block B22c (register DR-75 a, b):* a reservation write held
only through an organisation-wide grant needs `reservation.group_manage` as
well — the writes are `reservation.create`, `.modify`, `.cancel`, `.overbook`,
`.service`, `table.assign` and `table.lock`; reading is not affected. A grant
at the location, or a Guestit grant, is enough on its own. The audit event
records the target location and `actor_scope = organisation`.
`location.read` lists and reads locations; each user sees only the locations
in their scope (register DR-36, confirmed 2026-11-13).
`device.trust` marks a shared device for PIN switching (`AUTHENTICATION.md`).
`integration.manage` connects a POS where the provider supports self-service;
otherwise a Guestit Admin does it (T9). *Since block B27b (register DR-79,
interpretations 11–12):* the console's link routes (`external_link.verify`) and
its POS list count only a Guestit role, so in practice `platform_admin`; the
support role's ◐ for `external_link.verify` and `integration.manage` would apply
only inside an organisation during a live support access, where no link route
exists yet. A POS record made through a Guestit role is `admin_managed`.
*Since block B35 (register DR-99):* issuing a POS signing secret and reading
the POS event log need `integration.manage` (issuing also step-up). The POS
intake has no session: the connection's signature authenticates it and the
connection decides the scope.
*Since block B25 (register DR-103):* commit, resume, rollback and the report
of an import need `import.execute`; a commit that carries out a merge planned
in the dry run needs `guest.merge` as well (otherwise `403`, nothing starts).
The rollback needs a reason and reverts only what no person changed since the
import (ADR 0006).
*Since FEAT-025 P2 (ADR 0020, accepted in principle, DR-174 f):* the location's online shop switch
and its own terms text (DR-174 e) are
read with `giftcard.read` and changed with `giftcard.manage`; refunding a card
bought online is `giftcard.adjust` (like a cancellation). No new permission. The
public shop routes and the payment provider's exchange call need no session;
they are scoped by the booking page's slug or by the order the provider names.
*Since FEAT-025 PAY. sales locations (register DR-171 j; threat T29):* a
location's own PAY. sales location (`SL-…`) decides where guests' money goes,
so it is **not** part of the restaurant's `giftcard.manage`: it is read and set
only on the platform route `GET · PUT /admin/locations/:l/payment-settings` with
`trial.convert` (only `platform_admin`), the write with step-up, version-checked
and audited. Support gets `403`, a restaurant role `404`; the restaurant's
Webshop card shows the code read-only, and its own PUT cannot carry it.

*Since FEAT-025 (register DR-164):* gift cards and packages. `giftcard.read`
shows the sold cards, their balance and ledger; `giftcard.sell` records a sale
at the counter (no money moves through Guestit, decision B19), and sends the
voucher e-mail again or downloads the voucher PDF — both show the code, so
reading is not enough (P1 slice 2, DR-169); `giftcard.read` also shows the
card line of a reservation, and `giftcard.redeem` releases a package reserved
through the widget (for example after a no-show; P1 slice 3, DR-170);
`giftcard.redeem` takes an amount off a card or uses a package, and reverses
such a redemption on the same business day; `giftcard.adjust` extends,
cancels or corrects later; `giftcard.manage` sets up the products. Guestit
roles only read: selling and redeeming are the restaurant's own acts. The
code of a card is never shown again after the sale, never logged and never
part of a URL.
*Since FEAT-025 voucher images (register DR-174 a):* the gift card product
editor lists, uploads and shows the location's images through
`/orgs/:o/locations/:l/gift-card-images` with `giftcard.manage`; the widget
editor's own image routes (`widget-assets`) keep `settings.modify`, which is not
widened. Both reach the same image store, so a gift card manager can add an image
that the widget editor can then choose; the standard roles hold both permissions
alike, so the split matters only for per-person overrides (FEAT-015).
*Since FEAT-025 shared products (register DR-171 d):* the products shared with
every location (`GET · POST /orgs/:o/gift-card-products`, `PUT …/:productId`,
`POST …/:productId/archive`) need `giftcard.manage` held for the whole
organisation — in practice the Organisation Admin. A Location Manager, who
holds it only at a location, gets `403` there, and every location reads the
shared products but cannot change them (`404` on its own product routes).
Another organisation is `404`.
*Since FEAT-025 shared packages with a location's type (register DR-174 h):*
head office's switch "locations may link a reservation type" is part of the
shared product (the routes above, `giftcard.manage` for the organisation). The
location's own link (`GET · PUT /orgs/:o/locations/:l/gift-card-products/:productId/reservation-type`)
needs `giftcard.manage` at that location — the Location Manager and the
Organisation Admin with the standard roles; Floor Staff, Hosts and Reservation
Managers get `403`. A product that is not a shared package of the organisation,
or another organisation's, is `404`; a type while head office does not allow
it is `409`.
*Since FEAT-025 gift card reports (register DR-171 g):* the gift card report
(`GET /orgs/:o/locations/:l/reports/gift-cards`, and the organisation's
`GET /orgs/:o/reports/gift-cards`) needs `report.read`, like every report, and
also `giftcard.read` in the same scope (the money of sold cards, which the gift
card screens show only with that permission); without either it is `403`. The
organisation report needs both held for the whole organisation, as REP-004. With
the standard roles every holder of `report.read` also holds `giftcard.read`;
Floor Staff hold `giftcard.read` only and do not see reports.

*Since FEAT-026 P1 (registers DR-165, DR-175):* marketing campaigns.
`marketing.read` opens Marketing (campaigns, audiences, results, the rendered
preview) and the audience count; `marketing.edit` makes and changes audiences
and campaign drafts and sends a test to the user's own address;
`marketing.send` sends or schedules a campaign, approves one awaiting approval
and cancels a scheduled or sending one. With the organisation's approval step on,
a holder of `marketing.edit` without `marketing.send` may submit a campaign for
approval (it stays `awaiting_approval`); with it off that request is `403`.
`marketing.settings` (the owner only in the standard roles, DR-175) sets the
sender (own address and its domain verification, reply-to), the quiet hours,
the frequency cap, the attribution window, the approval step and soft opt-in
(`/orgs/:o/marketing/settings`, organisation scope); everyone with
`marketing.read` at a location of the organisation reads them. Campaigns and
audiences are location-scoped: another location's or organisation's is `404`.
The public unsubscribe page and the campaign button (`/public/unsubscribe/:token`,
`/public/marketing/click/:token`) need no session: the token is the
authorisation, stored as a hash only, and opens one recipient's consent only.

*Since FEAT-026 P2 (register DR-176):* SMS campaigns use the same four
permissions. `GET …/marketing/sms` (the location's SMS budget, use and price)
is `marketing.read`; changing the monthly budget (`PUT …/marketing/sms`) is
`marketing.settings`, so a location manager reads the budget but cannot raise
it; saving one's **own** test number (`PUT …/marketing/sms/test-number`) is
`marketing.edit` and only ever changes the signed-in user's own account. An
SMS test goes only to that saved number, never to a number in the request.
The SMS opt-out link (`/u/<token>`) is the same public token route as e-mail.

*Since FEAT-026 P3 (register DR-177):* automations use the same permissions.
Reading the automations, a preview and the results is `marketing.read`;
saving one (only while off) and switching it off is `marketing.edit`;
switching one on is `marketing.send` — or, with the organisation's approval
step on, a holder of `marketing.edit` submits it and a holder of
`marketing.send` approves it, as for campaigns. The evaluation itself runs as
the system (audited `marketingautomation.run`). CM.com's callbacks
(`/integrations/cm/:token/…`) are public routes protected by a secret path
token, an optional IP allowlist and the public rate limit; they change only a
message Guestit sent or the SMS consent of the replying number.

*Since FEAT-016 (register DR-141, DR-150):* `audit.activity_read` ("view activity log")
opens Reports → Log and the History tab of the reservation panel: every change
to a reservation at the location with who did it and the old → new values
(`GET /orgs/:o/locations/:l/activity`, also as CSV). The owner and the managers
hold it, the Reservation Manager included, who has no `audit.read`; the Guestit
roles that read the audit hold it too. Without it the route answers `403` and
the tab is not shown. No route changes or deletes an entry.
*Since FEAT-015 (register DR-133, DR-152):* the role is the default; per
location membership a permission may be granted although the role lacks it, or
removed although the role has it (Settings → Staff, `user.manage` at the
location, step-up). The API checks the effective permission (role ± overrides,
`app_user_grants`) on the next request. A caller changes only someone whose
role they hold themselves, only permissions they hold themselves, and never
their own membership; head office (organisation-wide memberships) is not
changed per location. Never overridable: `location.read`, the owner's
organisation-wide permissions (`location.manage`, `reservation.group_manage`,
`import.dietary`), the Guestit permissions, and — until DR-133 is decided —
granting `reservation.modify` or `reservation.cancel` to Floor Staff. Every
changed permission writes `auth.permission_changed` with the old and new value;
a role change writes `auth.role_changed`.
*Since block B24 (register DR-102 b):* `import.dietary` lets an import bring
in allergy and dietary data (special-category data, decision B12): it is given
per dry run with a lawful basis and recorded on the job with who gave it and
when. Only the Organisation Admin (the owner) holds it — a Location Manager
imports but cannot give it, and Guestit does not decide a restaurant's lawful
basis. A merge decision in the import review needs `guest.merge` as well; the
merge itself is carried out by the commit (block B25).
*Since block B23 (register DR-101):* every import route (upload, list, read,
analyze, map under `/…/:l/imports`) needs `import.execute` for the location —
so Location Manager, Organisation Admin and Owner; Host, Floor Staff and Read
Only get `403`, another tenant's import `404`. The AI proposal is written only
by the worker job, never through a route.
*Since block B36 (register DR-100):* the monthly SMS usage report
(`GET /admin/sms-usage`) is a platform route with `trial.convert`, so only
`platform_admin`; support gets `403`, a restaurant role `404`. The messaging
webhook has no session: the provider's signature authenticates it, and the
reported message (or, for an SMS reply, each organisation with that number)
decides the scope. `organisation.create`,
`external_link.verify` and `trial.convert` belong to the Guestit Admin console
(decisions B4, B5, B6). *Since block B34 (register DR-98):* searching the third-party restaurant system needs `external_link.verify`; creating an organisation from a record needs `organisation.create` and step-up — both platform routes, so in practice `platform_admin`. The externally owned location fields are refused to every role while the link is verified, whatever `location.manage` allows. *Since block B28a (register DR-81):* `POST
/admin/organisations/:o/convert` is a platform route with `trial.convert` and
step-up; a self-registered restaurant's registrant becomes an active
`organisation_admin` of the new organisation. *Since block B28b (register
DR-83):* `GET /orgs/:o/export` needs an organisation-wide `guest.export` and
step-up; while an organisation's trial is read-only every tenant mutation is
refused (`403 TRIAL_READ_ONLY`) whatever the role, except the exports, and the
staff app keeps only the read permissions and `guest.export`. Feature-specific permissions (attachments, invoice details,
Booking Experiences) are defined in their feature specifications. *Since block B33 (FEAT-009 § 5 item 2, § 6.3):* the Google page and its
changes (`/…/:l/integrations/google`, `…/reachability`) need `settings.modify`
(there is no separate read permission for settings); the Google channel report
needs `report.read`. Only the public booking path may write the Google origin
details; staff reservation writes refuse them (register DR-96).

`guest.merge` covers merging guest profiles, including when an import
proposes one: the import never performs an uncertain merge by itself.
`table.lock` fixes a table assignment so the optimizer cannot move it.
`optimizer.configure` controls weights and cutoff per location. Suggested
table assignments always need staff confirmation, and a confirmed assignment is
never moved silently (decision B11).

Scope per role applies on top of the permission: a `location_manager` with
`settings.modify` may change only their **own** location; an
`organisation_admin` may change every location of that organisation.

## Enforcement in code

- Every protected route declares its permission and scope; a route without a
  declaration fails the automated route scan (block B06).
- The check happens **before** loading the object; out of scope returns 404.
- Effective permissions are cached per session and invalidated immediately on
  a role or membership change. Block B06 reads them from the database on every
  request instead (no cache to invalidate), so a change applies to the next
  request (register DR-45).
- Role or scope sent in the request body is ignored (no mass assignment).

## Support access

`support` is time-bound (maximum 8 hours), requires a reason, is fully
audited, and never grants `settings.modify` or `guest.export` without an
explicit, separately audited elevation.

Block B27a (register DR-79 b): a `support` platform membership holds only
`organisation.read` and `support.access` everywhere — the Guestit Admin
console. Its other permissions apply to one organisation while a support
access grant is live: the support user opens it in the console with a reason
(5–500 characters) and a duration of at most 8 hours; it ends by itself and a
`platform_admin` (`support.manage`) can revoke it early. Opening, ending and
revoking are audited (`support.access_opened`, `support.access_ended`,
`support.access_revoked`), and every action under a grant is audited with
`actorScope: platform`.

## Audit

Every permission change writes `auth.role_changed` with before/after. Every
use of a `◐` permission writes its own record including the reason.
