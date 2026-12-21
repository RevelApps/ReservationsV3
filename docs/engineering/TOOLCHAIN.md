# Toolchain and pinned versions

Recorded in block B01 (ADR 0014: "versions pinned in block B01 and recorded in
the repository"). Every dependency is pinned to an exact version
(`save-exact=true` in `.npmrc`); `package-lock.json` pins the whole tree.

**Selection rule.** For each library, the newest stable release that had been
published for at least 14 days on 2026-11-12. Upgrades follow the same rule
and are made in their own block or a dedicated pull request, never as a side
effect.

## Runtime and services

| Component | Version | Where pinned | Note |
|---|---|---|---|
| Node.js | 26.13.1 (Active LTS "Lithium") | `.nvmrc`, `engines`, `engine-strict=true` | CI reads `.nvmrc` through `actions/setup-node` |
| npm | ≥ 11.6 (bundled 11.20.0) | `engines` | |
| PostgreSQL | 16.15 | `docker-compose.yml` (`postgres:16.15-alpine`), CI service `postgres:16` | major version equal in compose and CI; managed provider open (DR-07) |
| Mail catcher | Mailpit v1.32.0 | `docker-compose.yml` | local only |
| S3 emulator | adobe/s3mock 5.2.3 | `docker-compose.yml` | local only; the MinIO image is no longer published on Docker Hub |
| Malware scanner | ClamAV 1.5.3 (clamd, TCP 3310) | `docker-compose.yml` | local only; production scanner open (DR-08) |
| dbmate | 2.37.0 (npm package) | root `devDependencies` | the only migration tool (T2) |
| Node image | `node:26.13.1-alpine3.24` | `Dockerfile` (`NODE_IMAGE`) | api and worker runtime; equals `.nvmrc` (block B02) |
| Web server image | `nginxinc/nginx-unprivileged:1.30.6-alpine3.24` (stable line) | `Dockerfile` (`NGINX_IMAGE`) | web runtime, non-root, port 8080 (block B02) |
| Secret scanner | gitleaks 8.30.1 (SHA-256 verified) | `.github/workflows/pr-checks.yml` | scans the commits of each pull request (block B02) |

## Libraries

| Area | Package | Version |
|---|---|---|
| Language | typescript | 6.0.3 |
| API and worker | @nestjs/core, @nestjs/common, @nestjs/platform-express, @nestjs/testing | 12.3.2 |
| | @nestjs/cli | 12.0.11 |
| | reflect-metadata · rxjs | 0.2.2 · 7.8.2 |
| Database | pg · kysely · kysely-codegen | 8.23.1 · 0.29.7 · 0.20.0 |
| Phone numbers (block B08, api) | libphonenumber-js (MIT, no dependencies; `max` metadata for validation) | 1.13.15 |
| Contracts | zod · @asteasolutions/zod-to-openapi · openapi-typescript · tsup | 4.6.7 · 9.1.0 · 7.13.0 · 9.0.0 |
| Web | react, react-dom · react-router · @tanstack/react-query | 19.3.1 · 8.5.1 · 5.105.0 |
| | i18next · react-i18next | 26.5.11 · 17.1.9 |
| | vite · @vitejs/plugin-react | 8.3.8 · 6.1.2 |
| Tests | vitest · supertest · @playwright/test | 5.0.5 · 7.3.1 · 1.64.1 |
| | @testing-library/react · @testing-library/jest-dom · jsdom | 16.3.3 · 7.0.1 · 30.1.3 |
| | unplugin-swc · @swc/core (decorator metadata in tests) | 2.0.0 · 1.16.20 |
| | testcontainers · @testcontainers/postgresql (image `postgres:16.15-alpine`) | 12.2.3 · 12.2.3 |
| Lint and format | eslint · @eslint/js · typescript-eslint · eslint-plugin-react-hooks · globals | 10.13.0 · 10.0.1 · 8.72.1 · 7.1.1 · 17.13.0 |
| | prettier | 3.9.10 |
| Dev runner | concurrently | 10.0.6 |
| Logging (block B02) | pino | 10.4.0 |

**Override.** Every `minimatch` range that reaches below 11.0.10 is overridden
to 11.0.10 (published 2026-11-30), the first release outside all four
advisories in the table below. The earlier override, 11.0.3 for
GHSA-g3hv-75wg-m249, had itself become a vulnerable version. Remove the
override when eslint, @nestjs/cli, typescript-eslint and @sentry/node ask for
11.0.10 or later themselves.

### `npm audit` findings, 2026-12-16

`npm audit` on `880d497` reported 16 findings (1 critical, 11 high,
4 moderate); `npm audit --omit=dev` reported 1 low. On 2026-12-17 a new
critical advisory for vite followed. Now: `npm audit` reports 0, with and
without development dependencies.

| Finding | Where it lives | Reachable here | Outcome |
|---|---|---|---|
| cross-spawn 7.0.6 (critical): GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f | development only: eslint; testcontainers → glob → foreground-child | no: all three need Windows; development, CI and images run macOS or Linux | fixed: 7.1.2 in the lockfile |
| minimatch 11.0.3 (high): GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4, GHSA-hqmv-qgp3-jx75 | development only | no: the patterns come from our own configuration, never from a request | fixed: override 11.0.10 |
| eslint, @eslint/config-array, @nestjs/cli, typescript-eslint and five @typescript-eslint packages (high) | development only | no advisory of their own; listed because they use minimatch | fixed by the override, versions unchanged |
| minimatch 11.0.9 (low): GHSA-3924-r96c-gp9w | **production**: the api and worker images contain @sentry/node → @sentry/bundler-plugins → glob → minimatch | no: the files are in the image, but importing `@sentry/node` loads none of them; only its separate build-plugin entry points do, and we do not use those | fixed: override 11.0.10, one shared copy |
| glob 10.5.0 (moderate): GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g; with archiver, archiver-utils, zip-stream and testcontainers | development only: testcontainers 12.2.1 → archiver 7 | no: Testcontainers calls archiver only to copy files, directories or text into or out of a container, which our tests never do, and archiver walks directories with `readdir-glob`, not with this `glob` | fixed: testcontainers and @testcontainers/postgresql 12.2.3, which no longer use archiver (exception below); register DR-87 can be closed |
| vite 8.3.5 (critical, 2026-12-17): GHSA-p4f5-76q4-ffq7, remote code execution through a dev server exposed on the network | development only: `apps/web`; the web image serves the built files with nginx | no: the dev server listens on localhost, the end-to-end tests use `vite preview` | fixed: 8.3.8 (2026-11-11), the version the rest of the tree already used |

**Exception to the selection rule (product owner, 2026-12-17).**
testcontainers and @testcontainers/postgresql 12.2.3 were published on
2026-12-14, three days before they were adopted, not 14. The change from 12.2.1
was reviewed (`npm diff`): refactoring, archiver replaced by its own tar
writer, and a Windows-only fix for credential helpers. No `glob` override was
needed.

## Deviations from the Phase 0 proposal

| Proposal | Pinned | Why |
|---|---|---|
| "current" TypeScript | 6.0.3, not 7.0.2 | typescript-eslint 8.72 supports TypeScript `<6.1.0` |
| `@asteasolutions/zod-to-openapi` used through `.openapi()` on every schema | the same library, fed with Zod 4's own JSON Schema output | `.openapi()` must be added before schemas are created, which would put the generator into every application bundle |

## Test suites

`npm run test:<suite>` runs a suite in every workspace that has files for it.
A file belongs to a suite by its name (`scripts/vitest-suites.mjs`):

| Suite | File name |
|---|---|
| unit | `*.test.ts(x)` |
| integration, contract, concurrency, security, tenant-isolation, migration, performance | `*.<suite>.test.ts(x)` |
| e2e | `apps/web/e2e/*.e2e.ts` (Playwright) |

**Shared packages.** Workspaces consume `@guestit/contracts` and
`@guestit/observability` (block B02) through their built output (`dist/`, not
committed). `npm ci` builds them through their `prepare` scripts, and
`scripts/run-suite.mjs` rebuilds them (`npm run build:packages`) before every
suite, so tests never depend on a leftover or stale build — the same steps
locally and in CI. `npm run typecheck` and `npm run dev` build them first as
well; `npm run build` builds the workspaces in dependency order (shared
packages first). `@guestit/observability` has a browser-safe entry (`.`) and a
Node entry (`./node`, pino and the request context).

A **required** suite with no files **fails** ("not green") rather than
reporting success. A suite becomes required when its activating block
(`scripts/test-suite-activation.json`) starts; an empty suite of a block not
yet started is reported as *not applicable*, and a suite with files always
runs. Rules and ownership: `../testing/TEST-STRATEGY.md` § Suite activation.

**Playwright browser.** CI installs Chromium with
`npm exec -w apps/web -- playwright install --with-deps chromium`, so the
browser revision always matches the pinned `@playwright/test`. Locally, run
the same command once (without `--with-deps` on macOS).
