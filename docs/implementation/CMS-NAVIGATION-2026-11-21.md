# CMS navigation and sign-in refresh — 21 November 2026

**Review state: `IMPLEMENTED_PENDING_REVIEW`.** Owner-requested block B16 follow-up on
`feature/B16-cms-navigation`, based on main `3d5013382160973905f44b07ec1bcd9f40ac3aea`.
Independent Claude/developer review and visual acceptance remain outstanding.
This is not a deployment or production-readiness sign-off.

## Owner request and reference

The owner requested the Reservations navigation to match the Guestit CMS,
supplied a CMS screenshot, and then supplied `guestit-cms-compleet-35751e4.zip`
including its new login design. Archive SHA-256:
`59ac75a75b048140f0ee593952631b87fec057952aa8dab70510328daf6584f9`.
See register DR-113 for the visual-reference update.

The implementation was checked against `cms-web/src/shell/Shell.tsx`,
`AuthGate.tsx`, `cms-web/src/ui/app.css` and `tokens.css` in that archive.
The original CMS uses a different sign-in model. Reservations keeps its
existing email/password, PIN, reset, invitation and session behavior.

## Delivered behavior

- Full-width white header with Guestit wordmark, local page search,
  location switch, user menu and Dutch/English selector.
- Persistent module rail: Reservations, Reports, HQ where permitted,
  Settings and My account. The contextual page menu changes with the module;
  opening Settings no longer removes the other modules.
- The last visited page of each module is remembered for this mounted visit,
  keyed by location. Browser back and direct links select the current page.
- Search covers the same permitted navigation entries. It makes no API request
  for guest data and does not imply cross-location guest search.
- Visible focus, keyboard search results, Escape with focus restoration,
  44px page/menu controls, tablet collapse and a phone bottom module bar.
  The phone submenu is in the layout, not a modal layered over the booking form.
- Sign-in uses the actual CMS restaurant photo, curved panel, typography and
  olive primary button. Assets are self-hosted and their hashes/license are
  recorded in `apps/web/src/assets/cms/README.md`.

Only existing reservation-system modules are exposed. The CMS's stock,
assortment, device and accounting modules have no counterpart in this product
and are not added as dummy links. The public booking page and platform-admin
navigation keep their existing layouts. No API, schema, capacity rule,
permission grant or session policy changed.

## Verification

The source changes are covered by four focused navigation component tests and
the separate Chromium presentation suite in `apps/web/browser-checks/`.
The latter deliberately intercepts API calls with synthetic fixtures. It does
not prove real authentication or database behavior and is not a substitute
for `npm run test:e2e`.

Reproduce presentation checks from `apps/web` with the pinned project Node:

```sh
npx playwright test --config playwright.ui.config.ts
```

The existing database-backed E2E selectors for Settings and Reports were
updated to the new module buttons.

Results on 21 November 2026 with Node 26.13.1:

| Check | Result and limits |
|---|---|
| Frontend unit/component suite, `vitest run --maxWorkers=1` | 357 passed in 37 files, including four new navigation tests. |
| Chromium presentation suite, `playwright test --config playwright.ui.config.ts` | Seven passed: desktop routing/search/focus, compact layouts at 320/390/768px, login at 1440/390/320px, English labels, image loading and no page-level horizontal overflow. Synthetic API fixtures. |
| Web build | TypeScript and Vite passed. Existing warning about a shared JavaScript chunk exceeding 500kB remains. |
| Lint and formatting | Passed. |
| Documentation | 76 passed, zero failures; pyflakes check skipped because it is not installed. Documentation site regenerated. |
| Real API/database E2E, staging and physical devices | NOT RUN for this change. No Docker/PostgreSQL test environment was available here. Required before merge/launch under the existing project gates. |

An earlier frontend run with two workers passed 356 tests and timed out in
the existing occupied/free-table navigation test. That same test also failed
in the pre-change parallel baseline. The focused test and the complete final
single-worker run passed. No product or test assertion was weakened to hide it;
the timing sensitivity remains worth checking in the developer's CI run.

Before the UI edits, the unit runner passed contracts (62), observability (25),
backend (151), API (334) and worker (1) tests after local socket access was
allowed. Those unchanged packages were not retested after the frontend-only
change. This is explicitly reused baseline evidence, not a claim that the
entire production verification pipeline passed on the final revision.

## Review focus

Screenshots from the built application in Chromium, using synthetic data:
[desktop navigation](../assets/screenshots/cms-navigation-2026-11-21/navigation-desktop.png),
[settings](../assets/screenshots/cms-navigation-2026-11-21/settings-desktop.png),
[phone menu](../assets/screenshots/cms-navigation-2026-11-21/menu-390.png),
[desktop login](../assets/screenshots/cms-navigation-2026-11-21/login-1440.png),
[phone login](../assets/screenshots/cms-navigation-2026-11-21/login-390.png).

Compare desktop and phone screenshots, verify navigation with restricted and
HQ roles, switch locations, exercise browser back, keyboard focus and language
switching, then run the real API/database E2E suite on an equipped machine.
Inspect sign-in, password reset, PIN and invitations for visual regressions.
Own implementation is not independently verified until the peer records its
verdict on the exact published revision.
