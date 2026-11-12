"""Regression tests for scripts/check_migrations.py (block B03, acceptance 1 and 6).

Run: python3 -m unittest discover -s scripts/tests -v
"""
import importlib.util
import json
import os
import shutil
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("check_migrations", os.path.join(HERE, "..", "check_migrations.py"))
cm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cm)

GOOD = "-- why\n\n-- migrate:up\nCREATE TABLE x (id int);\n\n-- migrate:down\nDROP TABLE x;\n"


class MigrationFiles(unittest.TestCase):
    def test_the_repository_passes(self):
        self.assertEqual(cm.check_migrations(), [])
        self.assertEqual(cm.check_single_mechanism(), [])

    def test_a_reversible_migration_passes(self):
        self.assertEqual(cm.check_migration_text("20261112130000_create_x.sql", GOOD), [])

    def test_an_empty_down_without_a_reason_fails(self):
        text = "-- migrate:up\nCREATE TABLE x (id int);\n-- migrate:down\n-- nothing\n"
        self.assertTrue(any("down section is empty" in p for p in cm.check_migration_text("20261112130000_x.sql", text)))

    def test_an_irreversible_migration_with_a_reason_passes(self):
        text = ("-- migrate:up\nALTER TABLE x DROP COLUMN y;\n-- migrate:down\n"
                "-- irreversible: dropped data cannot return; restore from backup (runbook)\n")
        self.assertEqual(cm.check_migration_text("20261112130000_drop_y.sql", text), [])

    def test_a_too_short_reason_fails(self):
        text = "-- migrate:up\nALTER TABLE x DROP COLUMN y;\n-- migrate:down\n-- irreversible: no\n"
        self.assertNotEqual(cm.check_migration_text("20261112130000_drop_y.sql", text), [])

    def test_missing_or_duplicated_markers_fail(self):
        self.assertNotEqual(cm.check_migration_text("20261112130000_x.sql", "CREATE TABLE x (id int);"), [])
        twice = GOOD + "-- migrate:up\nSELECT 1;\n"
        self.assertNotEqual(cm.check_migration_text("20261112130000_x.sql", twice), [])
        reversed_ = "-- migrate:down\nDROP TABLE x;\n-- migrate:up\nCREATE TABLE x (id int);\n"
        self.assertNotEqual(cm.check_migration_text("20261112130000_x.sql", reversed_), [])

    def test_an_empty_up_fails(self):
        self.assertNotEqual(cm.check_migration_text("20261112130000_x.sql", "-- migrate:up\n-- migrate:down\nSELECT 1;\n"), [])

    def test_bad_names_fail(self):
        for name in ("create_x.sql", "2026111213_x.sql", "20261112130000-CreateX.sql", "20261112130000_x.SQL"):
            self.assertTrue(any("name must be" in p for p in cm.check_migration_text(name, GOOD)), name)


class SingleMechanism(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="check-migrations-")
        os.makedirs(os.path.join(self.root, "db", "migrations"))
        with open(os.path.join(self.root, "db", "migrations", "20261112130000_x.sql"), "w") as handle:
            handle.write(GOOD)
        self.write("package.json", json.dumps({"dependencies": {"kysely": "0.29.7"}}))

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def write(self, rel, text):
        path = os.path.join(self.root, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as handle:
            handle.write(text)

    def test_a_clean_tree_passes(self):
        self.assertEqual(cm.check_single_mechanism(self.root), [])
        self.assertEqual(cm.check_migrations(self.root), [])

    def test_an_orm_dependency_fails(self):
        for dep in ("prisma", "typeorm", "knex", "@mikro-orm/postgresql", "drizzle-kit", "node-pg-migrate"):
            self.write("apps/api/package.json", json.dumps({"devDependencies": {dep: "1.0.0"}}))
            self.assertTrue(cm.check_single_mechanism(self.root), dep)

    def test_a_second_migrations_folder_fails(self):
        os.makedirs(os.path.join(self.root, "apps", "api", "src", "migrations"))
        self.assertTrue(any("migrations live only" in p for p in cm.check_single_mechanism(self.root)))

    def test_kysely_migrator_in_code_fails(self):
        self.write("apps/api/src/migrate.ts", "const m = new Migrator({ db, provider: new FileMigrationProvider({}) });")
        problems = cm.check_single_mechanism(self.root)
        self.assertTrue(any("Kysely Migrator" in p for p in problems))

    def test_library_self_migration_fails(self):
        self.write("apps/worker/src/boss.ts", "new PgBoss({ connectionString, migrate: true });")
        self.assertTrue(cm.check_single_mechanism(self.root))


if __name__ == "__main__":
    unittest.main()
