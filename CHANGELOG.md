# Changelog

Versioning follows the build blocks: every merged block PR gets a tag
`bXX-merged`; functional releases get semantic versions.

## [Unreleased]

No production code yet. Implementation starts at B01.

### Changed — language and scope
- The complete handover is now in **English**. The prototype and its test
  suite remain in Dutch as evidence; `prototype/README-EN.md` explains how to
  read them, lists the recurring Dutch terms, and documents why a mechanical
  translation of the prototype was attempted and rejected (name collisions,
  string-keyed property access, and 1,230 assertions on exact Dutch copy).
- Prototype round 12 moved unchanged to `archive/prototype-round12/` with an
  English note: superseded evidence, nobody runs it.
- The documentation states explicitly that **Claude Code builds both the
  backend and the frontend**: database, API, services, the staff application
  and the public booking widget. Every build block names its layer, and the
  validator checks that.
- The three roles are stated up front in `README.md`, `START-HERE.md` and the
  Engineering Standard: **Claude Code implements, Codex is quality control,
  GitHub is the system of record**, and humans approve.
- The validator gained language checks: documentation, workflows and scripts
  must all be in English (135 checks in total).
- `codex-review.yml` now documents both review provider routes; the invented
  `CODEX_API_KEY` placeholder is gone.

### Changed — operating model
- The quality loop is **automated inside the round**: once CI is green an
  independent Codex review runs (three iterations maximum) and Claude Code
  processes the findings itself.
- **Human validation moved to the end of the round.** An independent engineer
  validates the finished result and gives
  `APPROVED — MERGE AND RELEASE NEXT ROUND`; only then is it merged.
- Claude Code never merges its own PR and never starts the next round.
- A round is by default one build block; the Product Owner may bundle two or
  three low-risk blocks, never around capacity, authorization, isolation,
  identity, import or migrations, and never across an integration gate.

## [v1.0-ai-native] — specification frozen for implementation

### Added
- **Guestit AI-Native Engineering Standard v1.0**
  (`docs/engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md`): the
  operating model for every Guestit system, with Reservations as the pilot.
- **Architecture Constitution** (14 testable rules) and **seven ADRs** with
  context, alternatives and consequences (`docs/adr/`).
- Engineering standards: observability, performance budgets (9 measurable),
  migration standard, feature flags and **five integration gates** (G1–G5).
- The review loop (`docs/engineering/REVIEW-LOOP.md`), engineer validation
  (`docs/review/ENGINEER-VALIDATION.md`), the `codex-review.yml` workflow and
  the loop scripts.
- All 26 blocks carry a Definition of Ready, a Definition of Done,
  observability, performance, migration and rollback requirements, required
  evidence and architecture references.
- Validator with machine-readable output (`build/validation-report.json` and
  JUnit XML), wired into CI.
- `archive/` for historical, non-normative material.

### Changed
- Documentation restructured into `docs/<topic>/` without numbered file names;
  the RC2 sub-blocks and extra blocks were redistributed across exactly 26
  blocks.
- RC2 findings resolved: build order without forward references, version-safe
  import rollback, stricter guest identity rules, a shared lock domain for
  overlapping services, a single source for table assignment, atomic
  application of optimizer plans, semantic validation of AI mappings, and
  evidence obligations (commits, PR, tests) in the review process.
- Traceability runs through branch, commits, approval, merge commit and
  release; integration gates have their own record.

### Removed
- The numbered RC2 document copies and that round's separate audit and check
  reports; the current status lives in `FINAL-HANDOVER-REPORT.md`.
