# Architecture Constitution

Short, canonical and testable. Every implementation and every review is
checked against this. A deviation is not a detail: it requires an ADR
(`../adr/`) or it is a finding.

| # | Rule | Review question |
|---|---|---|
| 1 | **Clear domain ownership.** Each module owns its own data and behaviour; nobody reads or writes another module's tables. | is the logic in the right module? does the diff touch another domain's tables? |
| 2 | **One source of truth per concept.** Capacity rules, table assignment, service classification and guest identity each exist exactly once. | is there a second implementation or a second write path? |
| 3 | **Multistore by design.** Every operational table carries `location_id`; tenant-wide data carries `organisation_id`. Scope is enforced, not agreed. | scope in API, filters in repository, RLS in database — all three? |
| 4 | **Server-side authorization.** Every protected action is authorized on the server; the UI only hides. | does every route declare a permission and scope? |
| 5 | **Critical business rules are deterministic.** Capacity, availability, service classification and constraints are computed, not predicted. | is a model sitting in a decision path that must be hard? |
| 6 | **Transactional integrity.** An action that changes several things succeeds or fails as a whole — including its audit record. | is it one transaction? can a half state exist? |
| 7 | **Idempotency.** Every mutation is safely repeatable on `requestId`; retries and double submits produce no second effect. | key present, stored and tested? |
| 8 | **Explicit failure states.** Errors have stable codes and meaning; no silent catches, no "best effort" corrections. | uniform error structure? no silent data repair? |
| 9 | **Observability belongs with it.** Critical flows emit structured logs with a correlation ID, metrics and audit events — without secrets or PII. | after an incident, can you see what happened, for which tenant and location? |
| 10 | **Backward compatibility.** Contracts do not break without a versioning policy and a migration path. | does this change break an existing client? |
| 11 | **Reuse before duplication.** Search the repository before writing: an existing module, service, contract or component is reused or extended, not rebuilt. External systems are reached only through their adapter (ADR 0015). | does something in the codebase already do this? does any code outside an adapter call an external system? |
| 12 | **Controlled dependency direction.** Reservations → Services/Capacity/Tables/Guests/Audit; nobody reads back from Reporting; the AI layer is a leaf; the frontend depends on the API, never the reverse. | does an import point the wrong way? |
| 13 | **Concurrency is documented.** Where concurrency touches shared state, the transaction boundary, lock strategy, version check, retry and deadlock behaviour are written down. | is it described *and* tested with real parallel connections? |
| 14 | **AI cannot bypass hard boundaries.** Models interpret and propose; deterministic code validates and writes. No model has write access to the database. | is there a code path where model output writes or validates? |

**On conflict:** this constitution beats habit, convenience, and any earlier
decision not recorded here. To deviate, write an ADR first.
