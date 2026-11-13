#!/usr/bin/env python3
"""Static migration checks (block B03; docs/engineering/MIGRATION-STANDARD.md).

1. dbmate is the only migration mechanism: no ORM or other migration tool in
   any package.json, no Kysely Migrator in the code, no migration folder other
   than db/migrations.
2. Every file in db/migrations is named <14-digit timestamp>_<snake_case>.sql,
   has exactly one `-- migrate:up` followed by one `-- migrate:down`, a
   non-empty up section, and a down section that either contains SQL or
   states `-- irreversible: <reason>` (at least 10 characters).

Run: python3 scripts/check_migrations.py   (npm run db:check; part of npm run verify)
Regression tests: scripts/tests/test_check_migrations.py
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIGRATIONS_DIR = "db/migrations"

FORBIDDEN_PACKAGES = {
    "prisma", "@prisma/client", "typeorm", "sequelize", "sequelize-cli", "knex", "drizzle-kit",
    "drizzle-orm", "objection", "bookshelf", "umzug", "node-pg-migrate", "db-migrate", "postgrator",
    "flyway", "@nestjs/typeorm", "@nestjs/sequelize", "@mikro-orm/core", "@mikro-orm/migrations",
    "kysely-migration-cli", "kysely-ctl",
}
FORBIDDEN_CODE = [
    (re.compile(r"\bnew\s+Migrator\s*\("), "Kysely Migrator"),
    (re.compile(r"\bFileMigrationProvider\b"), "Kysely FileMigrationProvider"),
    (re.compile(r"\bmigrate\s*:\s*true\b"), "a library's own migrations switched on"),
]
SKIP_DIRS = {".git", "node_modules", "dist", "build", "archive", "prototype", "coverage", "test-results"}
CODE_EXT = (".ts", ".tsx", ".mjs", ".js", ".cjs")

NAME_RE = re.compile(r"^\d{14}_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$")
UP, DOWN = "-- migrate:up", "-- migrate:down"
IRREVERSIBLE_RE = re.compile(r"^--\s*irreversible:\s*(.{10,})$", re.M | re.I)


def sql_lines(section):
    """Lines that are SQL, not comments or blank."""
    return [l for l in section.splitlines() if l.strip() and not l.strip().startswith("--")]


def check_migration_text(name, text):
    problems = []
    if not NAME_RE.match(name):
        problems.append(f"{name}: name must be <YYYYMMDDHHMMSS>_<snake_case>.sql")
    lines = [l.strip() for l in text.splitlines()]
    ups, downs = lines.count(UP), lines.count(DOWN)
    if ups != 1 or downs != 1:
        problems.append(f"{name}: needs exactly one '{UP}' and one '{DOWN}' (found {ups} and {downs})")
        return problems
    up_at, down_at = lines.index(UP), lines.index(DOWN)
    if down_at < up_at:
        problems.append(f"{name}: '{DOWN}' must follow '{UP}'")
        return problems
    body = text.splitlines()
    up_section = "\n".join(body[up_at + 1:down_at])
    down_section = "\n".join(body[down_at + 1:])
    if not sql_lines(up_section):
        problems.append(f"{name}: the up section is empty")
    if not sql_lines(down_section) and not IRREVERSIBLE_RE.search(down_section):
        problems.append(f"{name}: the down section is empty; reverse the change or state "
                        "'-- irreversible: <reason and mitigation>'")
    return problems


def check_migrations(root=ROOT):
    directory = os.path.join(root, MIGRATIONS_DIR)
    problems = []
    names = sorted(os.listdir(directory)) if os.path.isdir(directory) else []
    sql = [n for n in names if n.endswith(".sql")]
    if not sql:
        problems.append(f"{MIGRATIONS_DIR}: no migrations found")
    for name in names:
        if name.startswith(".") or name == "README.md":
            continue
        if not name.endswith(".sql"):
            problems.append(f"{MIGRATIONS_DIR}/{name}: only .sql migrations belong here")
            continue
        with open(os.path.join(directory, name), encoding="utf-8") as handle:
            problems += check_migration_text(name, handle.read())
    return problems


def check_single_mechanism(root=ROOT):
    problems = []
    for directory, subdirs, files in os.walk(root):
        subdirs[:] = [d for d in subdirs if d not in SKIP_DIRS]
        rel_dir = os.path.relpath(directory, root)
        for d in subdirs:
            rel = os.path.normpath(os.path.join(rel_dir, d))
            if d.lower() in ("migrations", "migration") and rel != os.path.normpath(MIGRATIONS_DIR):
                problems.append(f"{rel}: migrations live only in {MIGRATIONS_DIR} (dbmate)")
        for name in files:
            path = os.path.join(directory, name)
            rel = os.path.relpath(path, root)
            if name == "package.json":
                with open(path, encoding="utf-8") as handle:
                    data = json.load(handle)
                for section in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
                    for dep in data.get(section, {}):
                        if dep in FORBIDDEN_PACKAGES or dep.startswith("@mikro-orm/"):
                            problems.append(f"{rel}: '{dep}' — dbmate is the only migration tool (T2)")
            elif name.endswith(CODE_EXT) and not rel.startswith("scripts" + os.sep + "tests"):
                with open(path, encoding="utf-8", errors="ignore") as handle:
                    text = handle.read()
                for pattern, what in FORBIDDEN_CODE:
                    if pattern.search(text):
                        problems.append(f"{rel}: uses {what} — dbmate is the only migration tool (T2)")
    return problems


def main():
    problems = check_migrations() + check_single_mechanism()
    for problem in problems:
        print("FAIL", problem)
    count = len([n for n in os.listdir(os.path.join(ROOT, MIGRATIONS_DIR)) if n.endswith(".sql")])
    print(f"{'FAILED' if problems else 'OK'}: {count} migrations checked; dbmate is the only migration mechanism"
          + ("" if not problems else f" — {len(problems)} problem(s)"))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
