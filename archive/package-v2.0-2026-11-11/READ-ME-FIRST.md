# Guestit Reservations — documentation package v2.0

Prepared on 2026-11-11 (handover-002). Repository commit `14a7aad`.

**Open `index.html` in this folder** — the documentation website, with
navigation and search over every document. It works offline.

## What is in this package

| Folder or file | What it is | Status |
|---|---|---|
| `index.html` | starts the documentation website (`repository/index.html`) | documentation |
| `repository/` | the project repository, with its git history: decisions, specifications, build plan, `CLAUDE.md`, `START-HERE.md`, `FINAL-HANDOVER.md`, `DEVELOPMENT-STATUS.md`, the prototype and CI files | **normative** — push this to GitHub and build from it |
| `reference-demo/` | the clickable customer demo of FEAT-003 to FEAT-009, with its sources and tests | **reference only** — never production code; see its README for the demo accounts |
| `SHA256SUMS.txt` | checksums of every file except the git internals | `sha256sum -c SHA256SUMS.txt` |

**No production code exists yet.** The production application is built in
`repository/` from block B01 onwards, in `apps/`, `packages/` and `db/`.

## Where to start

1. `repository/FINAL-HANDOVER.md` — what this is, what is decided, what comes first.
2. `repository/START-HERE.md` — exact steps and commands.
3. `repository/CLAUDE.md` — the rules Claude Code follows.
4. `repository/DEVELOPMENT-STATUS.md` — where things stand.

## Checks run on this package

| Check | Result |
|---|---|
| `python3 scripts/validate_docs.py` in `repository/` (links, build plan, decisions, features, website freshness, script lint) | 72 PASS, 0 FAIL |
| Documentation website in headless Chromium (desktop and 390 px): 96 sidebar links, 2,160 internal links, search, filters, theme, mobile menu | 24 / 24 checks passed |
| Prototype suite (`repository/prototype/tests/alles.py`), re-run on a copy in a sandbox | 1,217 passed, 12 failed: 5 environmental (an external resource the sandbox cannot reach) and 7 caused by running on a copy; all browser and engine suites passed; run in place, the package check passes 16 / 16 |
| Not tested | Safari, Firefox and physical devices for the website; anything about production code, which does not exist yet |

Running the validator writes `repository/build/` (ignored by git), which is
not part of the checksums.
