# Codex CMS navigation handoff — 21 November 2026

Manual owner-requested implementation, not a scheduled trial receipt.
Review state: `IMPLEMENTED_PENDING_REVIEW`.

## Exact revisions

- Repository: `RevelApps/ReservationsV3`.
- Branch: `feature/B16-cms-navigation`.
- Base: `3d5013382160973905f44b07ec1bcd9f40ac3aea`.
- Implementation: [9101d95dd60a1cf0d58375f8e3d7726f8408f7f2](https://github.com/RevelApps/ReservationsV3/commit/9101d95dd60a1cf0d58375f8e3d7726f8408f7f2).
- [Exact implementation patch](https://github.com/RevelApps/ReservationsV3/commit/9101d95dd60a1cf0d58375f8e3d7726f8408f7f2.patch).
- This later handoff commit changes documentation only. Review the implementation
  above and any later diff separately; do not infer approval from this report.

## Delivered and checked

The owner supplied the current CMS and requested its navigation/login design.
The implementation replaces the dark staff sidebar with persistent CMS modules
and a contextual page menu, adds a permitted-page search, and uses the supplied
restaurant photo and local fonts for sign-in. Existing password/PIN behavior,
routes, location scoping and permission checks remain.

Read [scope, screenshots and verification](../docs/implementation/CMS-NAVIGATION-2026-11-21.md).
Final frontend suite: **357 passed**, one worker. Chromium presentation tests:
**7 passed**, using synthetic HTTP responses. Build, lint and formatting passed.
Documentation: **76 passed, zero failures, one pyflakes skip** before this handoff.
Earlier parallel-test timing failures and reused baseline backend evidence are
explicitly recorded in the scope document.

## Outstanding

1. Independent Claude/developer review of the exact implementation revision.
2. Owner acceptance of desktop/phone navigation and login screenshots.
3. Real API/database E2E and the repository's local CI gate before merge;
   these were not run on this iMac. Browser fixtures do not prove real sessions.
4. Check the existing timing-sensitive occupied/free-table component test in
   the developer's CI environment. The final single-worker run passed.

No merge, deployment, production sign-off or automatic laptop execution is
claimed. The separate block B02 scheduler/runtime was not changed by this work.

## Next action for Claude

Use [the copyable English review prompt](CLAUDE-CMS-NAVIGATION-2026-11-21.txt).
Write a separate peer verdict naming the reviewed SHA. Confirmed UI fixes may
be made on this feature branch under the owner's existing collaboration scope;
those new fixes remain pending Codex/developer review. Preserve all human merge
and high-risk gates.

## GitHub publication and temporary preview handoff

On 21 November the owner explicitly requested publishing these changes and
the accompanying handoff to GitHub for Claude. The implementation, screenshots,
test evidence and review prompt are on `feature/B16-cms-navigation`. This
publication does not establish that Claude has read or independently verified
them. Review the implementation patch linked above; later documentation-only
commits are not additional application fixes.

Read-only inspection of the owner-provided
[temporary reservation page](https://considered-pork-dated-forge.trycloudflare.com/l/01a1f887-db3a-7b35-a270-2d0592aedfb9/reservations)
returned HTTP 200 on 21 November. Its HTML loaded `/@vite/client`,
`/@react-refresh` and `/src/staff/main.tsx`; that served entry point did not
import the new `cms.css`. At the time of that check the temporary page was
therefore serving the earlier frontend, not this CMS refresh.

The URL alone does not identify the computer, checkout, running revision or
local modifications. The owner suspects Slobodan's laptop; Codex has not
verified that host. A [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
forwards to a running local service. GitHub publication does not replace that
service. The repository's [staging workflow at the inspected main revision](https://github.com/RevelApps/ReservationsV3/blob/3d5013382160973905f44b07ec1bcd9f40ac3aea/.github/workflows/deploy-staging.yml)
contains explicit failing placeholders for the registry and staging target;
it is not an established deployment path to this tunnel.

Claude should identify the actual serving checkout and process on its own
machine, preserve any local edits and private configuration, and report the
precise preview-update procedure after reviewing this branch. Record the port
and API target without credentials. Do not assume the Vite defaults describe
the running instance. A later authorized preview update should use this
reviewed feature revision with the existing API/database, avoid migrations or
reseeding, and keep the existing tunnel process if preserving its URL matters.
Do not stop unrelated processes. Verify the actually served revision and
navigation/login behavior before claiming the preview has changed.

No server restart or preview deployment was performed by Codex. This handoff
does not authorize a production deployment, main merge or scheduler change.
