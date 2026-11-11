# Review criteria (detail)

You judge one round at a time, based on `reviews/BXX-REVIEW.md`, the code and
the test output. The goal is not a grade but concrete findings that must be
resolved before the round can be approved. Process and severities:
`../../CODEX-REVIEW-GUIDE.md`.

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
19. **Optimizer limits** — does it respect locks, cutoff and advice mode? Can
    it change a guest's time, party size or service (it must not)?
20. **Explainability** — is every optimizer decision traceable to candidates,
    constraints and score components?

## Extra attention per block type

- **B04/B06:** tenant and authorization tests; 404-versus-403 behaviour.
- **B05:** tokens hashed, single use, rate limits; no account enumeration.
- **B12/B15:** capacity rules exactly per PRODUCT-DECISIONS §4; races and
  idempotency.
- **B09:** precedence and businessDate, including midnight and the DST choice.
- **B07:** audit log immutable; no sensitive data in logs.
- **B11:** one source for the capacity rules; no second implementation.
- **B16/B17:** no validation that exists only in the client; 409 handling
  visible; accessibility.
- **B19/B20:** reproducibility, locks, cutoff, advice mode as default.
- **B23:** AI output as untrusted input; PII masking; prompt injection.
- **B24/B25:** the dry run touches nothing; rollback is version-safe; no AI in
  the write path.
- **B21:** predictions advisory only; fallback to baselines.

## Response format

```markdown
# Review BXX — iteration <n>

## Findings
| # | Class | Where | Finding | Required correction |

## Acceptance criteria
| # | Criterion | Verdict | Explanation |

## Notes

REVIEW STATUS: PASS | CHANGES REQUIRED
```

Use `REVIEW STATUS: PASS` only when no BLOCKER or CRITICAL is open and every
acceptance criterion is PASS. `PASS` hands the round to the independent
engineer (`ENGINEER-VALIDATION.md`); it does not merge anything.
