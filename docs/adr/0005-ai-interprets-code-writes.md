# 0005 — AI interprets, deterministic code validates and writes

- **Status:** Accepted · **Date:** 2026-09-23 · **Owner:** Architecture + Security
- **Affects:** blocks B11, B19, B20, B21, B23, B24, B25

## Context
Two places call for AI: understanding unknown import files, and planning
tables. Both touch production data. A model that writes by itself, or decides
by itself what is "good enough", makes mistakes nobody can reproduce.

## Decision
- Models **interpret and propose**; deterministic code **validates and
  writes**. No model gets write access to the database and no model-generated
  SQL runs against production.
- Model output is **untrusted input**: schema validation, allowlist,
  **semantic** sample validation, scope check and thresholds from
  configuration — in that order. Schema-valid is not semantically valid.
- For table planning the **constraint engine is authoritative**: the optimizer
  only chooses within valid solutions, predictions are advisory.
- If an AI component fails, the system keeps working: manual mapping,
  baselines, first-fitting-table. AI is never a single point of failure.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| AI writes directly with review afterwards | irreversible errors in production data, not reproducible |
| Schema validation only on model output | schema-valid nonsense (phone numbers in `partySize`) would pass |

## Consequences
**Positive:** AI mistakes stay proposals; the damage is bounded.
**Cost:** more validation layers and a manual route that must keep working.
**Enforces:** a static check in review that no write path exists from the AI
layer.
