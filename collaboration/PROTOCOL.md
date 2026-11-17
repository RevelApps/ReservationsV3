# GitHub mutual review protocol

Version 4, 2026-11-17. This implements the owner's requests for both agents to
review and fix code, then let the other agent check it, and to share the files
through GitHub. Register DR-76 records this scoped workflow. All reports,
prompts and evidence summaries are English.

## Scope and ownership

- Work on confirmed defects in the one already-merged block designated in
  `control.json`. Assess usability and quality against approved requirements.
  No new features, speculative refactoring, new phases or invented decisions.
- Either agent may implement a supported correction. Each implementation
  author owns its tests, affected canonical docs and DEVELOPMENT-STATUS update.
  The next agent owns the independent verdict. Update the shared STATUS and
  MORNING records as part of the handoff; these do not replace product status.
- Use `feature/BXX-<name>`, commits `BXX: <specific change>`, PR title
  `[BXX] <specific change>`. The setup is a B02 quality-workflow follow-up.
  Application corrections use their actual block, one block per PR. There is
  no new `NIGHTLY` title or bypass of `scripts/check_pr.py`.
- For this opted-in exchange, both agents may commit and push the designated
  working branch so that the peer can obtain the files and code. This is the
  narrow transport exception to DR-33; ordinary daytime block work retains its
  owner-publishing rule. No direct main push, force push, automatic merge,
  branch deletion, deployment, settings change or automatic new-block start.
  The owner opens/approves the eventual block PR. No weekly merge is implied.
- High-risk work, including migrations, tenant isolation, capacity and money,
  requires explicit written human approval before merge. Destructive changes,
  unclear requirements and material disagreements stop for the developer.
  A peer verdict never grants phase, product or production approval.

## Time and concurrency

The owner has authorized the finite extension in
[TRIAL-2026-11-17-23.md](TRIAL-2026-11-17-23.md), including unattended weekend
work and a Monday assessment. When `trial.schedule` exists, its dated entries
are the only execution schedule. Validate the entire schedule with the
launcher. The table below is the legacy six-slot schedule, retained for
checking the first trial; it must not override an explicit dated schedule.

Use actual local time in **Europe/Skopje**, including DST. A cycle is the date
of its 22:00 turn; the following morning belongs to that date.

| Slot | Actor | Required incoming handoff |
|---|---|---|
| 22:00 | CODEX | Fresh main plus configured branch; previous findings are context |
| 00:00 | CLAUDE | Same cycle's completed 22 CODEX handoff |
| 02:00 | CODEX | Same cycle's completed 00 CLAUDE handoff |
| 04:00 | CLAUDE | Same cycle's completed 02 CODEX handoff |
| 06:00 | CODEX | Same cycle's completed 04 CLAUDE handoff; prepare morning review |
| 07:00 | CLAUDE | Exactly one check for the completed 06 CODEX handoff |

Start only in the first 30 minutes of the slot. Never replay missed turns or
substitute an older cycle. If an incoming handoff is absent, do not implement;
Codex may record a limited review without declaring the missing peer ran.
At 07, missing input means no work and no retry until the developer resumes.
Claude's new 07 edits remain pending developer or next-Codex verification.
For the extension, Friday–Sunday uses 00/04/08/12/16/20 CLAUDE and
02/06/10/14/18/22 CODEX. There is no 07 weekend turn. An explicit `baseline`
entry starts a fresh chain at 22; otherwise the immediate preceding scheduled
entry is required, including across a 22:00 cycle boundary. Missing a link
stops its dependent chain; never reset the weekend chain at 22 to hide it.
Sunday's final 22 turn is review-only, so no new code is left needing a
nonexistent Monday 00 peer. Monday 08 is a read-only owner assessment, not a
slot or an extension of implementation permission.

One designated host runs each actor; no duplicate sessions. Stop for shared
pause/developerActive or a local PAUSE marker. A source change since the
incoming review, dirty checkout or diverged history requires reconciliation
by the developer, not a reset or automatic merge. Use a local process lock as
well. Git rejects a non-fast-forward publication; treat that as a collision,
preserve the work and stop. This is a publication guard, not a distributed
lease: two hosts must not independently execute the same slot.

GitHub is storage and transport, **not a scheduler or an authenticated Claude
session**. Keep the existing schedule; do not add GitHub Actions or a new
scheduler implicitly. The Mac-specific runner cannot execute this protocol
unchanged. Activation requires a tested launcher using these repository paths
and receipt checks, plus the separately authenticated Claude CLI.

For the owner's bounded 16–17 November trial, `MIGRATION_PENDING` permits a
scheduled turn only when the matching trial is independently ready and has
`readiness: READY`, the actual cycle matches, and `endsAt` has not elapsed.
The shared `authorizedBlock` must match the host configuration. Any other
non-ACTIVE status stops execution, even if an old trial still says READY.
An existing trial's limits also apply while status is ACTIVE. Local expiry,
pause and developer activity remain additional stop conditions. Re-fetch the
source and recheck time, pause and checkout immediately before agent start;
this is not a continuous remote interrupt mechanism during a running turn.

For a dated schedule, `trial.id` must match the installed host `trialId`.
Both launcher and receipt-helper SHA-256 pins are required on the Claude
host. Validate `startsAt`, `endsAt`, the exact actual turn and READY evidence;
ACTIVE cannot override these bounds. Independent review plus fresh laptop
installation evidence is required before READY. The implementation author
must not accept their own revision. Runtime is capped at 90 minutes (45 for
07), shortened to finish at least a minute before the next turn or expiry.
During this extension, do not modify the runtime or schedule from a live
turn: record a defect for the developer rather than invalidating unattended
host pins. Manual setup/review before activation remains authorized.

## Token-efficient execution

The owner requested economical token use and no weekend supervision. Read
the current control, STATUS, immediate peer report and changed paths first.
Use exact commit/diff evidence; do not reload the whole repository, all old
reports or full logs. Reuse prior test evidence only when the relevant code,
dependencies, configuration and test files are unchanged; name its SHA/date
and say it was reused. Run focused checks for changed behavior. Run the full
relevant suite after runtime changes or a failure that warrants it, not every
two hours. Never weaken checks to save tokens or call an old result a new run.

If nothing actionable changed, publish a short review-only handoff with all
required headings and an explicit no-change verdict. This keeps the exact
chain intact without speculative edits or repeated broad analysis. Fix one
small confirmed in-scope issue per turn. Keep reports concise; include details
only for new findings, failures or independent verdicts. No extra agents,
duplicate jobs, polling sessions or repeated retries. A permission/auth/limit
failure is preserved as a blocker; no bypass or automatic credit purchase.
After three failed correction rounds on one finding, stop that work. During
the weekend remain quiet unless a material failure requires owner attention;
the owner receives the consolidated assessment on Monday morning.

## Inspect, fix, verify

Inspect the incoming diff and actual code at its exact code SHA before editing.
Reproduce the issue and run appropriate independent tests. Check security,
tenant isolation, locking/capacity, lifecycle/idempotency, time zones,
migrations, maintainability and regression coverage where relevant.

For usability, exercise the real guest/staff flows when available: mobile and
keyboard navigation, focus and labels, validation, loading/empty/error states,
preservation of entered data, clear confirmations and Dutch/English copy.
Source inspection alone is not browser evidence. Mark unavailable checks
NOT RUN. Completeness means the approved block's acceptance, not an invented
percentage or a promised 9.5 rating.

Keep stable finding IDs. Record author, reviewer, exact reviewed code SHA,
verdict and independent evidence. Own changes are IMPLEMENTED_PENDING_REVIEW.
Only the other agent or developer can record VERIFIED_DONE. If a reviewer
edits a fix, that new revision needs independent review again. Historical
verification does not transfer to a rebased, merged or edited tree. After
three unsuccessful rounds on the same finding, ask the developer; do not keep
reverting each other.

## Publish a complete Git handoff

Each turn has two commits: a **code commit** and a following **handoff commit**.
The latter records the code SHA without trying to hash itself.

1. Fetch and validate the predecessor receipt from the configured remote
   branch. Example for Claude at 00:
   `python3 scripts/collaboration_handoff.py check --ref origin/feature/B15-example --cycle 2026-11-16 --slot 22`.
   Replace example branch/date with the actual control and cycle. The tool is
   read-only in check mode and reads committed Git objects, not local drafts.
2. In a clean, dedicated checkout inspect that exact incoming code and report.
   Record its verdict, make authorized corrections and run checks. Commit code,
   tests and affected canonical docs using the actual block prefix. For a
   review-only turn, use the current committed HEAD at the validated incoming
   handoff, not its earlier code SHA. Keep the earlier code SHA as `--base`.
   Do not rewind past the predecessor's published report; an empty code patch
   is valid and the current HEAD must remain descended from that publication.
3. Write a report using `templates/HANDOFF.md`, in
   `collaboration/handoffs/<cycle>/<slot>-<ACTOR>/<ACTOR>_<date>_<time>_<offset>.md`.
   Use actual timestamps and no secrets. Update STATUS, MORNING and the
   documentation site as applicable. Include the predecessor receipt path and
   commit in the report; list NOT RUN evidence and every remaining blocker.
4. Run `python3 scripts/collaboration_handoff.py prepare --cycle <cycle> --slot <slot> --base <input-code-sha> --code <outgoing-code-sha> --report <repository-relative-report-path>`.
   It requires committed code and generates the patch and ready receipt. It
   does not commit, push, review the report's truth or authorize execution.
5. Inspect the exact patch and report for correctness and sensitive data.
   Rebuild the documentation site. Commit only collaboration metadata and the
   generated index as the handoff commit. Recheck the receipt at HEAD, push
   the designated branch normally, fetch and recheck it at `origin/<branch>`.
   Immediately before the push, fetch and confirm the remote still equals
   the pinned input tip. If it moved, preserve work and stop; do not merge,
   rebase or overwrite the other writer's work.
   Only this successful remote check counts as publication. No success claim
   on a local file, failed push or draft receipt.
6. The peer fetches that branch and checks the committed receipt before work.
   After the sealed code SHA only handoff records may change:
   `collaboration/handoffs/`, `collaboration/STATUS.md`,
   `collaboration/MORNING.md` and the generated `index.html`. A change to
   `control.json`, this protocol, the prompts or the templates belongs in the
   code commit, where it appears in the reviewed patch. A published slot is
   immutable: one commit adds exactly its report, patch and receipt, and a
   later rewrite or a second report for the slot is rejected. Confirm the
   handoff commit's records and site changes separately during review.
   Slot artifacts must not already exist in the sealed code commit. The
   checker examines the complete reachable slot history, so moving the code
   anchor forward or deleting and recreating a slot cannot hide publication.
   A shallow checkout is rejected until full history is available.

The generated `changes.patch` includes additions, deletions and binary Git
diffs between the two code commits, excluding the handoff records above
(`collaboration/handoffs/`, STATUS, MORNING) and generated `index.html` to
avoid recursively embedding older handoff patches. Inspect
those metadata/site changes separately using the full Git commits.
The receipt pins its hash, report hash,
base/code commits, cycle, slot and actor. Git commit URLs are the authoritative
way to open the code; never ask another machine to read a local patch path.

## Morning and completion

MORNING links the cycle's handoffs, changes and code revisions, and separates
implemented, peer-verified, unreviewed, blocked and owner-approved work.
The developer reviews the PR and code before merge. Completion requires
explicit developer sign-off and acceptance evidence in control; neither agent
sets COMPLETE because a schedule ran or its own tests passed.
