# Archive

Historical material that is no longer active but explains how things came to
be. **Nothing here is normative.** When in doubt, the active documentation
wins: `GUESTIT-IMPLEMENTATION-MASTER.md`, then `docs/`.

| Path | What it is | Why kept |
|---|---|---|
| `PROTOTYPE-ROUNDS-CHANGELOG.md` | the round-by-round history of the prototype (rounds 8.1 to 13), in Dutch | shows which defects were found and why the rules are what they are |
| `prototype-round12/` | the round-12 prototype, superseded by round 13 | evidence of the earlier state; nobody runs it |
| `v1.0/GUESTIT-IMPLEMENTATION-MASTER-as-received-2026-11-11.md` | the decision master exactly as received, before the version 1.1 corrections | shows what changed and why (master § 0) |
| `v1.0/FINAL-HANDOVER-REPORT.md` | the version 1.0 handover report | replaced by `FINAL-HANDOVER.md` |
| `v1.0/EXISTING-BACKEND-COMPATIBILITY-REVIEW.md` | the template for inspecting an existing Guestit backend | obsolete: Guestit Reservations is a standalone application (ADR 0013) |
| `v1.0/INTEGRATION-GATES.md` | the five integration gates G1–G5 of version 1.0 | replaced by the five human reviews (`docs/engineering/HUMAN-REVIEWS.md`, decision B21) |
| `v1.0/MANIFEST.txt` | the file list of the version 1.0 package | replaced by `SHA256SUMS.txt` in the delivery package |

The prototype itself is not archived: it is active reference material and
lives in `prototype/`. The full version 1.0 text of every changed document is
in git history (commit `f0d30f7`).
