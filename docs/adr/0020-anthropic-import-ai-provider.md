# 0020 — Anthropic Claude as the import AI provider

- **Status:** Accepted (product owner, 2026-12-10, register DR-164 a) · **Date:** 2026-12-10 · **Owner:** Product Owner + Architecture
- **Affects:** FEAT-025; `packages/backend/src/imports/`, the worker's `import.analyze` job, configuration (`AI_PROVIDER`, `ANTHROPIC_*`)
- **Relates to:** 0005 (AI-assisted import); 0014 (technology stack); register DR-23, DR-101, DR-164; decision B12

## Context
ADR 0005 defines the AI layer of the import as a port: a provider receives a
masked request and its answer is untrusted input. Block B23 built the port with
a simulated provider only, because no provider had been chosen (DR-23). FEAT-025
needs a real model that reads column structures, recognises export platforms
and, for documents and scans, extracts records from unstructured content.

## Decision
1. The import AI provider is **Anthropic Claude**, called through the official
   TypeScript SDK (`@anthropic-ai/sdk`) from the worker only. The key lives in
   the worker's environment and is never sent to a browser.
2. The model is configuration (`ANTHROPIC_MODEL`, default `claude-opus-5-5`),
   as are the output token limit, the retries and the prices used for the cost
   estimate. Answers use structured outputs and still pass the existing strict
   validation; a refusal, a failure or an invalid answer leaves the mapping
   manual — never a guess.
3. **Production gate (DR-23):** `AI_PROVIDER=anthropic` starts in production
   only with `AI_PROVIDER_VERIFIED=true`, which may be set only after EU
   processing, zero data retention and the processor agreement are verified.
   Development and tests use synthetic data and a mocked provider.
4. Structured files are always masked (decision B12). Original content of unstructured
   documents is sent only with an explicit per-import confirmation, when
   `AI_IMPORT_DOCUMENTS=true` and the provider is verified (DR-164 b).
5. Every call records model, tokens and the estimated cost on the import.

## Consequences
- A new runtime dependency and an external processor of personal data; the
  privacy documentation and the processor register must name Anthropic before
  the gate opens.
- Another provider stays possible behind the same port.
- Costs are visible per import and in the admin console.
