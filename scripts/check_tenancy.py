#!/usr/bin/env python3
"""Static tenancy checks (block B04; docs/multistore/MULTI-TENANT-ARCHITECTURE.md).

1. One creation path (acceptance 6, decision B4): only the onboarding service
   inserts into `organisation`. Any other production code that does — a Kysely
   insertInto('organisation') or a raw INSERT INTO organisation — fails.
   Test files are not creation paths and are not scanned.
2. Scope columns (acceptance 3): every table the migrations create has
   `organisation_id uuid NOT NULL` or `location_id uuid NOT NULL`, unless it is
   listed in UNSCOPED_TABLES with its reason (the tenant root; later identity
   tables). A new unscoped table needs a decision in review.

Run: python3 scripts/check_tenancy.py   (npm run tenancy:check; part of npm run verify)
Regression tests: scripts/tests/test_check_tenancy.py
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ONBOARDING_SERVICE = "apps/api/src/modules/onboarding/onboarding.service.ts"
SCANNED = ("apps", "packages", "scripts", "db")
SKIP_DIRS = {".git", "node_modules", "dist", "build", "coverage", "test-results", "tests", "test", "migrations"}
CODE_EXT = (".ts", ".tsx", ".mjs", ".js", ".cjs", ".sql", ".py")
TEST_FILE = re.compile(r"\.(test|e2e)\.[cm]?[jt]sx?$")

CREATION = [
    re.compile(r"""insertInto\s*\(\s*['"`](public\.)?organisation['"`]\s*\)"""),
    re.compile(r"""\binsert\s+into\s+(public\.)?"?organisation"?(\s|\(|$)""", re.I),
]

_GLOBAL_IDENTITY = ("global identity data (block B05): a user may belong to several organisations and signs in "
                    "before any tenant is chosen; no tenant policy, privileges restricted per table")
UNSCOPED_TABLES = {
    "organisation": "the tenant root: its scope is its own id (row-level security on id)",
    "user_": _GLOBAL_IDENTITY,
    "password_credential": _GLOBAL_IDENTITY,
    "email_code_challenge": _GLOBAL_IDENTITY + " (browser-bound email proof before tenant selection; hash only)",
    "staff_pin": _GLOBAL_IDENTITY,
    "session": _GLOBAL_IDENTITY,
    "one_time_token": _GLOBAL_IDENTITY,
    "pin_failure": _GLOBAL_IDENTITY + " (cleared at a password sign-in, before any tenant context)",
    "auth_attempt": _GLOBAL_IDENTITY + " (rate-limiter evidence; insert-only)",
    "email_outbox": "emails to a user, queued before any tenant context (DR-40); insert-only for the application",
    "platform_audit_event": "audit of events without an organisation (DR-32); insert-only for the application",
    "public_request": "rate-limiter evidence of the public routes (block B15), recorded before any tenant context "
                      "exists (an unknown slug or token has no location); like auth_attempt: IPs only, no "
                      "tenant data, no update",
    "registration": ("a public sign-up before any tenant exists (block B28a; FEAT-002 § 7): the organisation is "
                     "created only after the address is verified; no update of the password hash, no delete"),
    "permission": "capability catalogue (block B06): global migration data, read-only for the application",
    "role": ("standard roles are global, custom roles carry a nullable organisation_id (block B06; DR-44); "
             "row-level security shows global roles and the organisation's own; read-only for the application"),
    "role_permission": "permissions of a role; visible exactly when its role is (row-level security through role)",
    "platform_membership": ("Guestit roles have no organisation (block B06; DR-45); read-only for the application "
                            "until block B27"),
    "platform_setting": ("Guestit-wide switches without an organisation (FEAT-025: the AI import kill switch); "
                         "no tenant or guest data; changed only by a platform_admin with step-up, never inserted "
                         "or deleted by the application"),
}

UP, DOWN = "-- migrate:up", "-- migrate:down"
CREATE_TABLE = re.compile(r"create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?\"?([a-z_][a-z0-9_]*)\"?\s*\((.*?)\n\);",
                          re.I | re.S)
DROP_TABLE = re.compile(r"drop\s+table\s+(?:if\s+exists\s+)?(?:public\.)?\"?([a-z_][a-z0-9_]*)", re.I)
SCOPE_COLUMN = re.compile(r"^\s*(organisation_id|location_id)\s+uuid\s+not\s+null\b", re.I | re.M)


def check_creation_path(root=ROOT):
    problems = []
    for top in SCANNED:
        for directory, subdirs, files in os.walk(os.path.join(root, top)):
            subdirs[:] = [d for d in subdirs if d not in SKIP_DIRS]
            for name in files:
                if not name.endswith(CODE_EXT) or TEST_FILE.search(name):
                    continue
                path = os.path.join(directory, name)
                rel = os.path.relpath(path, root).replace(os.sep, "/")
                if rel in (ONBOARDING_SERVICE, "scripts/check_tenancy.py"):
                    continue
                with open(path, encoding="utf-8", errors="ignore") as handle:
                    text = handle.read()
                if any(p.search(text) for p in CREATION):
                    problems.append(f"{rel}: creates an organisation outside the onboarding service "
                                    f"({ONBOARDING_SERVICE}) — decision B4 allows one creation path")
    return problems


def up_section(text):
    lines = text.splitlines()
    stripped = [l.strip() for l in lines]
    if UP not in stripped:
        return ""
    start = stripped.index(UP) + 1
    end = stripped.index(DOWN) if DOWN in stripped else len(lines)
    return "\n".join(lines[start:end])


def check_scope_columns(root=ROOT):
    directory = os.path.join(root, "db", "migrations")
    tables = {}
    for name in sorted(os.listdir(directory)):
        if not name.endswith(".sql"):
            continue
        with open(os.path.join(directory, name), encoding="utf-8") as handle:
            up = up_section(handle.read())
        for table in DROP_TABLE.findall(up):
            tables.pop(table.lower(), None)
        for table, body in CREATE_TABLE.findall(up):
            tables[table.lower()] = (name, body)
    problems = []
    for table, (migration, body) in sorted(tables.items()):
        if table in UNSCOPED_TABLES or SCOPE_COLUMN.search(body):
            continue
        problems.append(f"{migration}: table {table} has neither organisation_id nor location_id uuid NOT NULL; "
                        "add the scope column or record the reason in UNSCOPED_TABLES after review")
    return problems, sorted(tables)


def main():
    problems = check_creation_path()
    scope_problems, tables = check_scope_columns()
    problems += scope_problems
    for problem in problems:
        print("FAIL", problem)
    status = "FAILED" if problems else "OK"
    print(f"{status}: one organisation creation path; {len(tables)} tables checked for scope columns"
          + (f" — {len(problems)} problem(s)" if problems else ""))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
