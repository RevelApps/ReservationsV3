# Migration and activation record

## Verified facts on 2026-11-16

- Repository RevelApps/ReservationsV3 is public. Its code was fetched safely.
- Setup branch `feature/B02-github-collaboration` starts at current main
  `23c9d0bbbe6323efcad213a0defe4b7128442fe8` (merge of PR #28).
- Initially the connector reported `push: false`. Standard Git returned
  `Permission to RevelApps/ReservationsV3.git denied to GuestitAdmin` (403)
  during a dry-run push permission check. This is an account authorization
  blocker, not evidence that GitHub storage is unavailable. After the owner
  updated access, a fresh check reports `push: true` and the normal Git
  dry-run push succeeds. No token or permission bypass was used.
- The old nightly checkout and its three local commits are preserved. Their
  HEAD is `92c581c65f16ac83bc24f949a5559ca742561ba0`; common starting base is
  `df3772af21f0f8ba91d8b6e215425eabde85aea8`. Those fixes are not on current
  main and were not silently combined with newer blocks.

## What belongs in GitHub

### Publication confirmed

Standard Git pushed `feature/B02-github-collaboration` successfully. A subsequent
fetch returned commit `89285cfe0cce4e2273d00590e8c06c3ee4e56b9a`; its
`collaboration/CLAUDE_PROMPT.md` blob is
`d2bb3a44205dfb69262d842315927eaeb3344352`, identical to the inspected local file.
Later documentation commits on this branch record the publication result.

The connector's attempt to create a draft PR returned HTTP 404. Its branch-file
read calls also returned 404; standard Git fetch still succeeds. The cause is
not established, and no PR was created. The prepared title is
`[B02] Share Codex and Claude handoffs through GitHub`.
Use [the GitHub comparison page](https://github.com/RevelApps/ReservationsV3/compare/main...feature/B02-github-collaboration?expand=1)
and [PR-DESCRIPTION.md](PR-DESCRIPTION.md) to open the draft through GitHub.

### Shared files and private host state

This directory replaces the live instructions, prompts, status and morning
inbox. New reports, sanitized test summaries, exact code commits, patches and
receipts are versioned here. The helper in `scripts/collaboration_handoff.py`
is portable Python; it does not need a Mac path or an installed Node binary.

Do not upload authentication files, credential caches, raw agent transcripts,
machine-specific permission configuration, runtime binaries, node_modules,
local locks or private customer data. The repository is public. Machine
configuration belongs in ignored `.collaboration-local/` or the host's secret
store. GitHub access must be configured independently on each execution host.

The old reviews and raw evidence remain a preserved archive while sanitized
references are migrated. They are not deleted. Historical findings are
carried into STATUS with explicit revision and verification limitations.
Do not call this a complete historical evidence transfer. The three old fix
commits require separately scoped integration and testing; publishing this
documentation branch does not deliver those application fixes to the peer.

## Release the prepared package

1. Write access has now been confirmed for the publishing connection. Each
   other host still needs its own authorized GitHub connection. Do not share
   tokens in chat.
2. Inspect and commit this B02 follow-up, run the documented checks, then push
   `feature/B02-github-collaboration` normally. Open a draft PR titled
   `[B02] Share Codex and Claude handoffs through GitHub`. The PR author owns
   DEVELOPMENT-STATUS, the register and the generated documentation site.
3. On Claude's machine fetch that branch and read START-HERE and CLAUDE_PROMPT.
   Confirm the exact remote branch and commit. Ask Claude to independently
   inspect the transport helper and scoped governance changes.
4. Exercise a synthetic two-checkout handoff: publish a CODEX report and
   patch, fetch/check it in Claude's checkout, produce a CLAUDE reply and
   fetch/check it back. Verify wrong cycle, missing/partial receipt, changed
   code, duplicate slot and concurrent writer handling. Never use a real
   migration or guest database as a transport test.
5. Adapt and test the existing host launcher for this protocol. It must
   acquire its process lock, check GitHub control and actual slot, validate
   the exact predecessor, invoke the separately authenticated Claude CLI
   with the repository prompt, enforce 90 minutes at 00/04 and 45 at 07,
   and publish only a complete inspected result. Do not reuse legacy local
   receipt or fingerprint rules as if they were Git commit receipts. Keep
   auth/permissions local, use normal tool escalation, no blanket bypass.
6. Designate one host per role, an actual merged block and a fresh
   feature/BXX branch. Reconcile any selected old fixes separately with the
   developer. Set control to ACTIVE only after the remote round trip and
   launcher checks succeed. The current null values and MIGRATION_PENDING
   deliberately prevent an unintended implementation run.

## Current activation state after the manual exchange (2026-11-16)

1. Developer published Claude's fixes as 13c80c0. Codex independently verified
   SETUP-101/102/103/105; Claude independently verified Codex's SETUP-104
   follow-up and SETUP-108 in fec8c58. Codex ACK d0c1f65 completes the manual
   exchange. See STATUS and the manual CODEX_ACK.
2. SETUP-106: autonomous Claude publishing remains a policy issue in its own
   session. It does not prevent the manual test: Claude prepares the response
   locally and the developer publishes that actual commit, preserving authorship.
3. TRANSFER-003: no launcher exists in the repository. Process lock, actual
   slot/time window, exact predecessor selection (SETUP-107), duplicate-run
   prevention, the 90/45-minute timeouts and the authenticated Claude CLI
   invocation are all untested.
4. TRANSFER-004: no setup PR exists yet; the developer opens it.
5. The manual round trip passed with developer publication and host
   relationship UNKNOWN. It does not prove unattended publishing or
   scheduled execution on two machines.
6. The owner assigned alex-imac to Codex and slobodan-laptop to Claude for
   the 16–17 November trial. B02 and the setup branch are designated;
   MIGRATION_PENDING remains until launcher/laptop evidence is independently
   verified. See TRIAL-2026-11-16.md. WORKFLOW-003 remains unresolved.

Uploading files does not by itself move scheduled computation to GitHub or
authenticate Claude on a different machine. Remaining activation work must
be reported as pending, not hidden behind a successful file upload.
