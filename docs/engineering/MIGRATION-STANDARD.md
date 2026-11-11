# Migration standard

Migrations are production code. They get the same scrutiny as application
code, and the same review attention.

## Every migration states

1. **Forward migration** — what changes?
2. **Backward compatibility** — does the previous application version still
   run during rollout?
3. **Rollback or mitigation** — revert, or roll forward with a documented
   reason?
4. **Data volume** — how many rows, and how long?
5. **Locking** — does this block writes? For how long?
6. **Indexes** — new or changed; `CREATE INDEX CONCURRENTLY` where needed.
7. **Constraints** — added as `NOT VALID` then validated on large tables.
8. **Deployment order** — code before migration, or the other way round?
9. **Recoverability** — what if it fails halfway?

## Rules

- **Expand → migrate → contract.** Add first, write to both, read across, and
  only remove in a later block. Never drop a column in the same block where it
  becomes unused.
- **Destructive migrations** (drop, lossy type change, bulk delete) require
  explicit review by the database owner and a dry run on a copy of production
  data.
- **CI runs every migration up and down**; a non-reversible migration is
  marked with its reason and a mitigation plan.
- **No data repair inside a schema migration.** Data corrections are separate,
  repeatable, audited scripts.
- **Never fix silently:** if existing data violates a new constraint, the
  migration fails visibly and produces a report — the row is not "just
  updated".
