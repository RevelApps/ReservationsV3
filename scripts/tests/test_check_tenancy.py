"""Regression tests for scripts/check_tenancy.py (block B04, acceptance 3 and 6).

Run: python3 -m unittest discover -s scripts/tests -v
"""
import importlib.util
import os
import shutil
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("check_tenancy", os.path.join(HERE, "..", "check_tenancy.py"))
ct = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ct)

SCOPED = """-- migrate:up
CREATE TABLE guest (
  id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  name text
);
-- migrate:down
DROP TABLE guest;
"""


class Repository(unittest.TestCase):
    def test_the_repository_passes(self):
        self.assertEqual(ct.check_creation_path(), [])
        problems, tables = ct.check_scope_columns()
        self.assertEqual(problems, [])
        self.assertIn("location", tables)
        self.assertIn("organisation", tables)


class Fixture(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="check-tenancy-")
        self.write("db/migrations/20261113000000_guest.sql", SCOPED)
        self.write(ct.ONBOARDING_SERVICE, "await trx.insertInto('organisation').values(row).execute();")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def write(self, rel, text):
        path = os.path.join(self.root, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as handle:
            handle.write(text)

    def test_only_the_onboarding_service_may_create(self):
        self.assertEqual(ct.check_creation_path(self.root), [])

    def test_a_second_creation_path_fails(self):
        cases = {
            "apps/api/src/modules/admin/admin.service.ts": "db.insertInto('organisation').values(x)",
            "apps/api/src/modules/admin/raw.ts": 'sql`INSERT INTO organisation (id) VALUES (${id})`',
            "apps/worker/src/import.ts": 'await trx.insertInto("public.organisation").values(x)',
            "scripts/seed.sql": "insert into organisation(name) values ('x');",
        }
        for rel, text in cases.items():
            self.write(rel, text)
            problems = ct.check_creation_path(self.root)
            self.assertTrue(any(rel in p for p in problems), rel)
            os.remove(os.path.join(self.root, rel))

    def test_reads_and_other_tables_are_not_creation(self):
        self.write("apps/api/src/x.ts", "trx.selectFrom('organisation'); trx.insertInto('organisation_note');"
                   " trx.insertInto('location')")
        self.assertEqual(ct.check_creation_path(self.root), [])

    def test_test_files_are_not_creation_paths(self):
        self.write("apps/api/src/x.integration.test.ts", "trx.insertInto('organisation').values(x)")
        self.assertEqual(ct.check_creation_path(self.root), [])

    def test_a_table_without_scope_fails(self):
        self.write("db/migrations/20261113000100_note.sql",
                   "-- migrate:up\nCREATE TABLE note (\n  id uuid NOT NULL,\n  body text\n);\n-- migrate:down\nDROP TABLE note;\n")
        problems, _ = ct.check_scope_columns(self.root)
        self.assertTrue(any("table note" in p for p in problems))

    def test_a_nullable_scope_column_fails(self):
        self.write("db/migrations/20261113000100_note.sql",
                   "-- migrate:up\nCREATE TABLE note (\n  id uuid NOT NULL,\n  location_id uuid\n);\n-- migrate:down\nDROP TABLE note;\n")
        problems, _ = ct.check_scope_columns(self.root)
        self.assertTrue(any("table note" in p for p in problems))

    def test_a_scoped_table_and_the_root_pass(self):
        self.write("db/migrations/20261113000100_org.sql",
                   "-- migrate:up\nCREATE TABLE organisation (\n  id uuid NOT NULL\n);\n-- migrate:down\nDROP TABLE organisation;\n")
        problems, tables = ct.check_scope_columns(self.root)
        self.assertEqual(problems, [])
        self.assertEqual(tables, ["guest", "organisation"])

    def test_a_table_dropped_later_is_not_checked(self):
        self.write("db/migrations/20261113000100_tmp.sql",
                   "-- migrate:up\nCREATE TABLE tmp (\n  id int\n);\n-- migrate:down\nDROP TABLE tmp;\n")
        self.write("db/migrations/20261113000200_drop_tmp.sql",
                   "-- migrate:up\nDROP TABLE tmp;\n-- migrate:down\n-- irreversible: test fixture only, nothing to restore\n")
        problems, tables = ct.check_scope_columns(self.root)
        self.assertEqual(problems, [])
        self.assertNotIn("tmp", tables)


if __name__ == "__main__":
    unittest.main()
