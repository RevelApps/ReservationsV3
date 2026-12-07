# Prompt for Claude Code — handover-003 (update on an existing application)

Copy everything below the line into Claude Code, started in the root of the Guestit Book (Guestit Reservations) repository, after placing this handover folder in the repository at `docs/handover/handover-003/`.

---

You are working on **Guestit Book** (repository name and technical keys: Guestit Reservations). **The application already exists and is fully developed** from the earlier handovers (documentation package v2.0, handover-002, FEAT-001 to FEAT-009). This task is **an update on top of that application — not a new build and not a rewrite.**

The update is described in `docs/handover/handover-003/`:

- `HANDOVER-003.md` — what this update contains, the order to build it in, and the rules.
- `docs/features/FEAT-010` … `FEAT-019` — ten feature specifications with acceptance criteria.
- `docs/decisions/DECISION-REGISTER-additions.md` — decisions that changed (four languages, domain `book.guestit.nl`, Google level 1 first, product name) and new open items.
- `docs/handover/HANDOVER-REGISTER-additions.md` — register rows to add.
- `reference-demo/` — a clickable prototype (v48) and screenshots that show the intended behaviour.
- `index.html` — the same overview as a web page for humans.

## How to work

1. **Read first, change nothing yet.** Read `CLAUDE.md`, `DEVELOPMENT-STATUS.md`, the decision register and the handover register in this repository, then `HANDOVER-003.md` and all ten FEAT files. Check the real state of the repository (git log, open branches, CI, migrations, tests).
2. **Produce a gap analysis and plan before any code.** For every FEAT and every numbered behaviour item, state: *already implemented* (with the file or test that proves it), *partly implemented*, or *missing*. Name the modules, tables, endpoints and components each change touches, the migrations you propose, and the risks. List anything in the handover that conflicts with existing code or with an approved decision. Write this to `docs/handover/handover-003/PLAN.md` and **stop for my approval**.
3. **Then build one FEAT per branch and pull request**, in the order given in `HANDOVER-003.md`, following the conventions already in this repository (structure, naming, lint, types, test layout, commit style, migrations tool). Extend existing modules; do not create parallel ones. Do not refactor unrelated code.
4. **Each pull request** lists every acceptance criterion with the test that proves it, includes migrations that are forward-only and safe on existing data, updates the message catalogues in all four languages, updates `DEVELOPMENT-STATUS.md`, and keeps all existing tests green.
5. **Copy the specifications into the repository's own documentation**: FEAT files to `docs/features/`, register rows to `docs/handover/HANDOVER-REGISTER.md`, decisions to `docs/decisions/DECISION-REGISTER.md`, and correct the master where a decision changed (languages, domain, Google).

## Rules

- **The FEAT files are the specification. The prototype is only a reference for behaviour.** Never copy code from `reference-demo/`. In particular do not copy: its translation layer (use keyed catalogues), its forced wide viewport for tablets (use a layout mode), its simulated data, sign-in, e-mail, text messages or payments.
- **Existing behaviour and data must keep working.** No destructive migrations. Existing reservations, guests, settings and permissions stay valid; new restrictions default to "no restriction".
- **One engine.** Availability and validation rules (FEAT-010, FEAT-013) live in the existing reservation engine and are used by every channel; no second implementation in the frontend.
- **Security and audit as in the existing application**: permission checks in the API, tenant isolation on every new table and query, audit entries for every change the FEAT files name.
- **User interface**: no pop-up dialogs (inline panels and sheets), touch targets at least 44 px, visible focus, status never by colour alone, no layout shift.
- **Do not claim anything is implemented or tested without evidence.** Say explicitly what was not checked. Headless browser tests are not device tests: anything FEAT-017 and FEAT-018 require on real phones and tablets stays an open item for me until checked on a device.
- **If something is unclear or contradicts an approved decision, ask me** instead of guessing. Open questions already known are in the decision-register additions (DR-NEW-1 to DR-NEW-6); do not decide those yourself.
- Out of scope for this update: the image library for the widget editor, new widget steps for occasion / offers / Booking Experiences, Google integration beyond level 1, and anything not in FEAT-010 to FEAT-019.

Start now with step 1 and step 2, and stop after writing `PLAN.md`.
