# START HERE

Guestit Reservations — documentation v2.0 (2026-11-11). No production code
exists yet; this page gets development going.

## 1. Read (about 20 minutes)

1. `FINAL-HANDOVER.md` — what this is, what is decided, what comes first.
2. `GUESTIT-IMPLEMENTATION-MASTER.md` — the 39 approved decisions.
3. `docs/implementation/BUILD-PLAN.md` — the phases and the first blocks.
4. `DEVELOPMENT-STATUS.md` — where things stand and what is blocked.

Or open `index.html` in a browser: the same documents with navigation and
search.

## 2. Check the package

```bash
python3 scripts/validate_docs.py          # documentation checks; must end with 0 FAIL
python3 scripts/build_docs_site.py        # rebuilds index.html from the documents
```

Both need only Python 3.

## 3. Prepare before block B01 (product owner)

- [ ] Create the GitHub repository and push this folder to `main` (register
      DR-22).
- [ ] Turn on branch protection as in `docs/implementation/GITHUB-WORKFLOW.md`.
- [ ] Name the merge delegate, the reviewer for the five reviews and the
      security reviewer in `docs/review/OWNERSHIP.md`.
- [ ] Decide whether to switch on the optional automated review (DR-16).

## 4. Start Claude Code

Install Claude Code, open a terminal in the repository folder and run
`claude`. First prompt (from the master, § 13):

> Read `CLAUDE.md`, `GUESTIT-IMPLEMENTATION-MASTER.md` and
> `DEVELOPMENT-STATUS.md`. Then write the Phase 0 plan described in
> `docs/implementation/BUILD-PLAN.md` § Phase 0 as
> `docs/implementation/PHASE-0-PLAN.md`: confirmed requirements for phase 1,
> the open decisions and provider blockers, the repository structure, the first
> migrations and contracts, and the tests and acceptance criteria for phase 1.
> Do not write production code until I approve the plan.

After the plan is approved:

> Start block B01 as described in the build plan. Follow `CLAUDE.md` § 4.

Every later session:

> Read `CLAUDE.md` and `DEVELOPMENT-STATUS.md`, check the repository state, and
> continue with the current block.

## 5. Commands once block B01 is merged

Requirements: Node.js LTS (the version in `.nvmrc`), Docker, Git.

```bash
npm ci                     # install
cp .env.example .env       # local configuration
docker compose up -d       # PostgreSQL, mail catcher, storage, scanner
npm run db:up              # apply migrations
npm run dev                # api, worker and web
npm run verify             # lint, typecheck, unit tests
npm run test:integration   # tests against a real PostgreSQL
npm run test:e2e           # browser flows
```

The full list is in `CLAUDE.md` § 8.

## 6. The prototype (reference only)

```bash
open prototype/guestit-reservations-round13.html      # Dutch; no backend
# (macOS "open"; Windows "start"; Linux "xdg-open" — or double-click the file)
pip install playwright && playwright install chromium
cd prototype/tests && python3 alles.py                 # its 1,230 checks
```

How to read it: `prototype/README-EN.md`. Never copy its code; its sign-in,
email and payments are simulated.
