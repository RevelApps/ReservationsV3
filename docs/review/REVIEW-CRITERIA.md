# Review criteria (detail)

The checklist for reviewing one block — by a person giving a high-risk
approval or a phase review, or by the optional automated review. The goal is
not a grade but concrete findings to resolve before merge. Process:
`../engineering/REVIEW-LOOP.md`; automated reviewer: `../../CODEX-REVIEW-GUIDE.md`.

## Classification

| Class | Meaning | Effect |
|---|---|---|
| **BLOCKER** | unsafe, data leak, data loss, or a broken core rule | do not approve |
| **CRITICAL** | functionally wrong or architecture violated | do not approve without a fix |
| **MAJOR** | significant gap (missing test, weak validation) | fix, or accept explicitly with documentation |
| **MINOR** | small quality issue | may follow later |
| **INFORMATIONAL** | observation or suggestion | no action required |

Give no numeric score; name findings with file, line and reason.

## Checklist

1. **Architecture compliance** — does the code follow
   `../architecture/ARCHITECTURE.md`,
   `../architecture/ARCHITECTURE-CONSTITUTION.md` and
   `../multistore/MULTI-TENANT-ARCHITECTURE.md`? Are domain rules in the right
   module? No direct table access between modules?
2. **Functional correctness** — does it do what
   `../product/FEATURE-INVENTORY.md` and `../product/PRODUCT-DECISIONS.md`
   say? Does behaviour match the prototype tests the block references?
3. **Security** — `../security/SECURITY-PLAN.md` and
   `../security/THREAT-MODEL.md`: validation, rate limiting, headers, no
   secrets in code, no sensitive data in logs.
4. **Tenant isolation** — three locks present (scope in the API, filters in
   the repository, RLS)? Is there a test blocking A→B? Does a foreign id
   return 404 instead of 403?
5. **Authorization** — does every route declare a permission and scope? Is
   nothing hidden only in the frontend?
6. **Data integrity** — are the invariants from `../database/DATA-MODEL.md`
   enforced in the database (NOT NULL, unique, exclusion constraints), not
   only in code? Are migrations reversible?
7. **Concurrency** — transactions, locking, idempotency and optimistic
   locking as in `../architecture/CONCURRENCY-AND-TIME.md`? Can a double
   submit create two records?
8. **Error handling** — uniform error structure, stable codes, no stack traces
   to the client, no silent `catch`.
9. **Test quality** — do they test behaviour or implementation? Are there
   negative tests (403, 404, 409, 422)? No always-passing tests. Is the output
   attached?
10. **Regression risk** — which existing functionality does this touch? Was
    that tested? Is the risk stated in the review?
11. **Maintainability** — understandable names, short functions, no hidden
    global state.
12. **Unnecessary complexity** — was anything built that was not in the
    block's scope?
13. **Dead code** — unused exports, commented-out blocks, unreachable
    branches.
14. **Duplication** — the same rule in two places (especially capacity logic)
    is a BLOCKER risk: one source.
15. **Performance** — N+1 queries, missing indexes, full re-renders,
    computations inside a loop that belong outside it.
16. **Acceptance criteria** — is every criterion PASS with evidence? A
    criterion without a test is FAIL.
17. **AI boundary** — does no code path write model output straight into
    domain tables? Is model output validated against schema, allowlist, domain
    and scope? Is the confidence threshold in configuration rather than in the
    prompt?
18. **No fake AI** — is anything called "AI" that is actually a rule, or the
    reverse? Compare with `../ai/AI-GOVERNANCE.md`.
19. **Optimizer limits** — does it respect locks and cutoff, and does it only
    advise (decision B11)? Can it change a guest's time, party size or service
    (it must not)?
20. **Explainability** — is every optimizer decision traceable to candidates,
    constraints and score components?

## Extra attention per block

- **Blocks B04 and B06:** tenant and authorization tests; 404 versus 403;
  Floor Staff refused create, modify and cancel by the server; HQ scope limited
  to the own organisation.
- **Block B05:** Argon2id passwords; identical answers for unknown accounts;
  lockout; session expiry (7 days idle, 30 absolute); PIN only on trusted
  devices; step-up; tokens hashed and single use; no secrets in logs.
- **Block B07:** audit immutable; jobs enqueued in the same transaction;
  pg-boss schema only through dbmate.
- **Block B09:** precedence and business date; non-existent and ambiguous local
  times (ADR 0016).
- **Block B11:** one source for the capacity rules; no second implementation.
- **Blocks B12, B13 and B15:** capacity rules exactly as PRODUCT-DECISIONS § 4;
  races, holds and idempotency; requests count toward capacity; no silent
  table changes.
- **Blocks B16, B17 and B37:** no validation only in the client; 409 handling
  visible; every string in Dutch and English; no pop-ups; accessibility.
- **Blocks B19 and B20:** reproducibility; locks and cutoff; advice only — the
  optimizer never applies anything by itself.
- **Block B21:** predictions advisory only; fallback to baselines; no revenue
  KPI without reliable revenue.
- **Blocks B23 to B25:** AI output as untrusted input; masking before AI calls;
  the dry run touches nothing; version-safe rollback; no AI in the write path.
- **Blocks B27 and B28:** step-up and audit on every console action; trial
  states with a controlled clock; the deletion job only with approval.
- **Block B30:** quarantine, fail-closed scanning, content-type checks,
  short-lived links, quotas.
- **Blocks B34 to B36:** inbound only; replay safety; signature checks;
  production switches off until the provider is verified.

## Response format

```markdown
# Review BXX — <reviewer or iteration>

## Findings
| # | Class | Where | Finding | Required correction |

## Acceptance criteria
| # | Criterion | Verdict | Explanation |

## Notes

REVIEW STATUS: PASS | CHANGES REQUIRED
```

Use `REVIEW STATUS: PASS` only when no BLOCKER or CRITICAL is open and every
acceptance criterion is PASS. `PASS` merges nothing: a normal block is then
merged by the product owner or delegate; a high-risk block still needs explicit
approval (`ENGINEER-VALIDATION.md`).
