# Setup verification — 2026-11-16

## Latest Codex peer verification

Incoming Claude commit 13c80c0: 59 script tests independently PASS; docs
73 PASS, 0 FAIL, 1 SKIP (pyflakes absent). SETUP-101/102/103/105 verified;
SETUP-104 had two independently reproduced resealing/deletion gaps. Codex
corrected these and added a shallow-history guard: 62 script tests PASS,
including 23 handoff tests. Codex's new edits require Claude/developer review.
Full evidence and scope are in the timestamped CODEX review under
collaboration/reviews/. The real exchange is NOT RUN; TEST-PLAN points to a
fresh request whose hashes reflect these changes.

## Earlier setup verification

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

## Independent Claude review — 2026-11-16

Reviewer CLAUDE (manual session requested by the developer, not a scheduled
slot). Reviewed commit `2802611` on `origin/feature/B02-github-collaboration`
(base main `23c9d0b`), in a separate worktree; the developer's main checkout
was not changed.

| Check | Result | Evidence / limitation |
|---|---|---|
| `python3 -m unittest discover -s scripts/tests` at `2802611` | PASS — 54 tests | Before any change |
| `python3 scripts/validate_docs.py` at `2802611` | PASS — 73, 1 SKIP | pyflakes not installed |
| Reproduction script against the published helper | 4 defects reproduced | SETUP-101..104 in STATUS: missing Identity accepted; control/protocol edits after the seal accepted; control edits hidden from the patch; published receipt replaceable |
| `python3 -m unittest discover -s scripts/tests` after the fixes | PASS — 59 tests | 5 new regression tests; two existing tests now expect the specific "No committed receipt" message instead of a raw Git error (stricter); one fixture moved to the real `collaboration/handoffs/` location |
| Simulated round trip: bare repository as remote, two clones (`codex`, `claude other`) | PASS | Valid 22 handoff read by the other clone; wrong cycle and missing slot rejected; concurrent push rejected (non-fast-forward); duplicate prepare rejected; after a rebase the sealed handoff is invalid. Same machine and file system, so NOT evidence of a cross-machine or authenticated exchange. Run before the final message change (SETUP-105) |
| GitHub push and remote receipt check | NOT RUN | The developer's standing rule for this Claude session is local commits only; publication is left to the developer (STATUS SETUP-106) |
| Launcher (lock, slot time, predecessor, timeouts, CLI invocation) | NOT RUN | No launcher exists in the repository to test (TRANSFER-003) |
