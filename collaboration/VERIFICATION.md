# Setup verification — 2026-11-16

Scope: GitHub collaboration instructions, governance cross-references and the
portable handoff helper. Application reservation code and database migrations
were not changed in this setup branch.

| Check | Result | Evidence / limitation |
|---|---|---|
| `python3 -m unittest discover -s scripts/tests` | PASS — 54 tests | Includes 15 handoff tests using real temporary Git repositories; the receiver clones to a different path containing spaces |
| `python3 scripts/build_docs_site.py` | PASS | Generated documentation site rebuilt from source |
| `python3 scripts/validate_docs.py` | PASS — 73 checks; 1 SKIP | pyflakes is not installed; this is explicitly not a pyflakes pass |
| `git diff --check` | PASS | No whitespace errors |
| GitHub connector permission recheck | PASS | push=true after owner changed access |
| Standard Git dry-run push | PASS | Previously failed with 403; now accepts the intended new branch ref |
| Actual Git push followed by fetch | PASS | Published 89285cfe0cce4e2273d00590e8c06c3ee4e56b9a; fetched Claude prompt blob d2bb3a44205dfb69262d842315927eaeb3344352 matches local |
| PR creation / branch-file reads through connector | FAIL — HTTP 404 | No PR created; standard Git publication and fetch are independently successful |
| Existing nightly checkout | Preserved | Clean at 92c581c65f16ac83bc24f949a5559ca742561ba0; no application edits, reset or merge |

The handoff tests cover committed report and binary patch transfer between
checkouts; rejection of drafts, dirty/untracked application files, duplicate
slot preparation, changed report content, code edited after sealing, a wrong
cycle or missing slot, a forged patch even with its hash updated, the wrong
actor, a path outside the slot, missing sections and missing patches. They
also verify metadata-only follow-up commits and exclusion of older handoff
patches/generated sites from the new code patch.

Not run: full application `npm run verify`, PostgreSQL suites, browser/E2E,
container builds, deployment, independent Claude review, or an authenticated
scheduled cross-machine Claude execution. This change is a documentation and
transport follow-up, not a release candidate. The helper's committed-receipt
validation does not implement scheduling, locks, timeout enforcement, report
truth verification or peer authentication. Those launcher activation checks
remain explicit in MIGRATION.md and control remains MIGRATION_PENDING.

The local clone test is not evidence that Claude's own machine has fetched
these files. Git publication was checked separately as recorded above; PR
creation remains blocked by the connector response.
