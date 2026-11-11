# AI governance: which technique for what

This document prevents "fake AI": functionality called AI that is in fact
hardcoded rules, and the reverse — using a model where a rule is better.

## Five techniques, explicitly separated

| # | Technique | Properties | Where in Guestit |
|---|---|---|---|
| 1 | **Deterministic business rules** | exact, testable, explainable | reservation validation, capacity rules, channel windows, businessDate, permissions |
| 2 | **Constraint solving** | finds valid solutions within hard rules | `FeasibleSet` for table assignment (`TABLE-OPTIMIZATION-ARCHITECTURE.md` §1) |
| 3 | **Mathematical optimisation/scoring** | picks the best among valid solutions, with visible weights | table planning and replanning (§2) |
| 4 | **Statistical prediction (ML)** | estimates uncertain values, with confidence | duration, demand, no-show, cancellation (§3) |
| 5 | **LLM interpretation** | understands unknown, unstructured input | semantic mapping of import files (`AI-MIGRATION-ARCHITECTURE.md`) |

**Rule of thumb:** use the simplest reliable technique. An LLM is excellent at
"what does this column mean?" and unsuitable for "may this reservation be
added?".

## What is and is not called "AI" in the UI and the documentation

- Table planning is called **optimization**, not AI: it is constraint solving
  with scoring.
- Import mapping is called **AI-assisted**, with visible confidence.
- Predictions are called **predictions** and show their uncertainty.
- Nowhere does "AI" label a function that merely executes a rule.

## AI output is untrusted input

Every model output (LLM or ML) passes, before use:

1. schema validation (structure and allowed values);
2. domain validation (does the field exist, is the type right, does it fit the
   model);
3. scope validation (organisation and location);
4. threshold check (confidence against configuration);
5. deterministic execution by the application layer.

A model never decides for itself that something is "good enough".

## Responsibilities

| Layer | Decides on | Never decides on |
|---|---|---|
| Constraint Engine | validity | preference |
| Optimizer | preference within validity | validity |
| Prediction Service | estimates with uncertainty | assignments |
| AI Interpretation Layer | the meaning of unknown data | write actions |
| Migration Service | what gets written | the semantics of the source |
| Staff member | the operational final decision | — |

## Versioning and measurability

The optimizer and the models carry a version (`optimizerVersion`,
`modelVersion`), recorded in every decision log and every recommendation. That
makes it possible to see afterwards which version made which decision, and
whether a new version performs better
(`TABLE-OPTIMIZATION-ARCHITECTURE.md` §8 and §9).

## Cost and latency

LLM calls happen only during import (offline, per job), never on the booking
critical path. The optimizer runs synchronously but with a time limit; when
that is exceeded it falls back to simple assignment (§11). Availability and
booking must never wait on a model.
