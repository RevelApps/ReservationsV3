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
  Since block B03 (`db/migrations/20261112130100_application_role.sql`): the
  migration role is the login behind `DATABASE_MIGRATION_URL` and must be the
  **same login for every migration**, because the application's privileges on
  new tables come from that role's default privileges. The application role is
  `guestit_app`; api and worker log in as members of it. Tables that need
  stricter rights (audit: no `UPDATE`/`DELETE`) revoke them in their own
  migration.
- `npm run db:check` (`scripts/check_migrations.py`, part of `npm run verify`
  and the `migrations` CI job) enforces the file rules below and that dbmate
  is the only migration mechanism: no ORM or migration library, no Kysely
  `Migrator`, no migration folder besides `db/migrations`.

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
- **CI runs every migration up and down** — all the way down to an empty
  database and up again. A non-reversible migration states, in its down
  section, `-- irreversible: <reason and mitigation>`; anything else must
  reverse the up section.
- **No data repair inside a schema migration.** Data corrections are separate,
  repeatable, audited scripts.
- **Never fix silently:** if existing data violates a new constraint, the
  migration fails visibly and produces a report — the row is not "just
  updated".
