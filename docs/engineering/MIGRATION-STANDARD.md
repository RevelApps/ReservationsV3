# Migration standard

Migrations are production code. They get the same scrutiny as application
code, and the same review attention.

## Tooling (decision T2)

- **dbmate is the only migration tool.** Migrations are plain SQL in
  `db/migrations/<timestamp>_<name>.sql`, each with `-- migrate:up` and
  `-- migrate:down`. No ORM creates or changes tables; the pg-boss schema also
  comes through a dbmate migration (pg-boss runs with its own migration
  switched off).
- After every migration, `npm run db:types` regenerates the Kysely types; CI
  fails when they are stale.
- Two roles: the migration role (DDL) is used only by the migration step; the
  application role has no DDL and cannot change or delete audit rows.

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
- **Destructive migrations** (drop, lossy type change, bulk delete) need
  explicit approval (they make a block high-risk) and a dry run on an
  anonymised copy — never a copy with personal data outside production.
- **CI runs every migration up and down**; a non-reversible migration is
  marked with its reason and a mitigation plan.
- **No data repair inside a schema migration.** Data corrections are separate,
  repeatable, audited scripts.
- **Never fix silently:** if existing data violates a new constraint, the
  migration fails visibly and produces a report — the row is not "just
  updated".
