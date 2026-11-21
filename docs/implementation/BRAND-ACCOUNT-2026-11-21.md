# Reservations branding and account dashboard — 21 November 2026

**State: IMPLEMENTED_PENDING_REVIEW.** Owner-requested UI follow-up on
`feature/B16-cms-navigation`, based on `c8232e134c51189203f0e875bc2d56a79fe24b59`.
This extends DR-113 under DR-114. Independent Claude/developer review and
visual acceptance are still required; this is not a deployment.

## Scope and reference

The owner supplied the new black `guestit.` wordmark with its coral dot and an
illustration of a more usable account dashboard. A subsequent request specified
lowercase product suffixes, then explicitly limited implementation to the
Reservations repository. **Only Guestit Reservations is delivered here.**
Guestit Control, the CMS repository and guestit.nl are outside this change.

The existing `Wordmark` component is reused with an optional `product` prop.
Its visual lettering uses the existing, self-hosted Inter assets from the
owner-supplied CMS archive, whose original wordmark was HTML typography rather
than a separate vector image. Asset provenance remains in
`apps/web/src/assets/cms/README.md`.

## Delivered behavior

- Authentication screens show `guestit. reservations` on one baseline. The
  product suffix is a separate, lighter lowercase text span, with space after
  the original `#f0726a` coral dot. It stays on one line at 320px.
- The logo exposes one accessible image named `Guestit Reservations`; its
  visual descendants are hidden from the accessibility tree. Bare wordmarks
  remain available through the same component. No `staff` entry is added.
- Product names in Dutch/English running text and browser titles are
  `Guestit Reservations`. Dutch navigation still says `Reserveringen`.
- The shared bare wordmark is consistent in the staff shell, platform-admin
  shell and public fallback header. Restaurant-specific public branding stays
  intact. The login photo and original authentication routes remain.
- My account uses a wide two-column desktop layout with a profile card,
  language settings, PIN/password forms, sessions, actual security facts and
  inline help. Smaller screens use one column with the profile first.
- A password must be repeated before submission. API policy errors remain
  authoritative; rejected input is retained, successful changes clear both
  fields. The existing inline password confirmation flow remains in place.
- PIN input supports a pasted six-digit code and an accessible show/hide
  control. Pending requests cannot be resubmitted; the submit control retains
  focus support for cancelling password confirmation.
- Sessions show the current session first, a conservative device/browser hint,
  last activity and an optional technical-details disclosure. Revoke controls
  retain the existing API and target the selected session only.
- Security facts come from the current session and location. No invented
  password-strength score, existing-PIN checkmark, exact hardware model, profile
  editing endpoint or dead support link is introduced. Device hints come from
  browser-supplied user-agent text and are explicitly described as hints.

No API, database schema, authentication policy, permission grant, technical
identifier, reservation capacity rule or frozen B02 trial setting changes.

## Verification

Node 26.13.1; actual built React application in Chromium with deliberately
synthetic HTTP responses. Demo names/session data in screenshots are fixtures.

| Check | Evidence |
|---|---|
| Project `npm run verify` | Passed: lint, formatting, migration/tenancy guards, typechecks, 42 Python and 12 Node script tests; contracts 62, observability 25, backend 151, API 334, worker 1 and web 364 unit/component tests. |
| Final focused account and keyboard tests | 19 passed after the final title-ownership cleanup. Covers mismatched passwords, server rejection, PIN paste/pending behavior, language switching, session errors/revocation, permission limits and inline confirmation focus. |
| Chromium presentation suite | 11 passed: existing navigation checks; login at 1440/390/320px; account at 1600/768/390/320px. Checks include the single accessible product name, lighter suffix/coral dot/one-line placement, desktop width, session ordering, password confirmation, language changes and no horizontal page overflow. |
| Final web build | TypeScript and Vite passed as part of the presentation suite. Existing shared-chunk warning above 500kB remains. |
| Final lint/format and documentation | Passed after the final source edits. Documentation: 76 passed, zero failures; pyflakes skipped because it is not installed. Documentation site regenerated. |
| Real API/PostgreSQL E2E, staging, physical devices and screen-reader software | NOT RUN for this UI follow-up. Browser accessibility-tree assertions do not constitute a manual screen-reader audit. |

The first browser run exposed an incomplete synthetic session fixture; the
fixture was corrected to the existing contract. Visual inspection also found
shared page-width/header styles overriding the dashboard, which was fixed with
scoped selectors. A competing account-title effect was removed so the existing
staff layout remains the sole owner of its location/product browser title.
The complete unit run preceded those presentation cleanups; unchanged package
results are reused explicitly, with focused tests, build and browser checks
rerun for the affected UI.

## Screenshots

Captured from the built application, not design mockups:

- [Desktop login](../assets/screenshots/brand-account-2026-11-21/login-1440.png)
- [Phone login, 390px](../assets/screenshots/brand-account-2026-11-21/login-390.png)
- [Narrow phone login, 320px](../assets/screenshots/brand-account-2026-11-21/login-320.png)
- [Desktop account](../assets/screenshots/brand-account-2026-11-21/account-1600.png)
- [Phone account](../assets/screenshots/brand-account-2026-11-21/account-390.png)
- [Narrow phone account](../assets/screenshots/brand-account-2026-11-21/account-320.png)

## Peer review and integration

Review `Wordmark.tsx`, `brand.css`, `AccountPage.tsx`, `account.css`,
`session-device.ts`, both locales and the accompanying tests. Verify the
server-driven inline confirmation flow, cancellation and focus restoration;
PIN-only sessions; manager device-trust permissions; session revocation; and
the login, reset, invitation and registration screens with real APIs.
Check the platform-admin and restaurant public headers for visual regressions.

Keep these changes pending independent review until Claude/developer records
a verdict on the exact code commit. Publishing this branch does not update
Slobodan's temporary tunnel automatically. Confirm the serving checkout before
any separately authorized live update. Existing launch gates remain in force.
