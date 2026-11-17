"""Regression test for scripts/validate_docs.py: a broken document link fails it.

Block B02, acceptance 2. The validator always checks the tree it lives in, so
the test runs it on a temporary copy of the repository and breaks a link there.

Run: python3 -m unittest discover -s scripts/tests -v
"""
import os
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SKIP = shutil.ignore_patterns("node_modules", ".git", "dist", "test-results", "playwright-report", "build",
                             ".collaboration-local")
CHECK = "no broken document references"


def run_validator(root):
    out = subprocess.run([sys.executable, os.path.join(root, "scripts", "validate_docs.py")],
                         capture_output=True, text=True, cwd=root)
    return out.returncode, out.stdout


def status_of(stdout, check):
    for line in stdout.splitlines():
        if line.split(" ", 1)[-1].startswith(check):
            return line.split(" ", 1)[0]
    return None


class BrokenLinkFailsValidation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="validate-docs-")
        cls.copy = os.path.join(cls.tmp, "repo")
        shutil.copytree(ROOT, cls.copy, ignore=SKIP, symlinks=True)

    def setUp(self):
        self.doc = os.path.join(self.copy, "docs", "testing", "TEST-STRATEGY.md")
        with open(self.doc, encoding="utf-8") as handle:
            self.original = handle.read()

    def tearDown(self):
        with open(self.doc, "w", encoding="utf-8") as handle:
            handle.write(self.original)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_links_pass_on_the_unchanged_copy(self):
        _, stdout = run_validator(self.copy)
        self.assertEqual(status_of(stdout, CHECK), "PASS", stdout[-2000:])

    def test_a_broken_link_fails_the_validator(self):
        with open(self.doc, "a", encoding="utf-8") as handle:
            handle.write("\nSee [the missing page](../does-not-exist/MISSING-PAGE.md).\n")
        code, stdout = run_validator(self.copy)
        self.assertEqual(code, 1, stdout[-2000:])
        self.assertEqual(status_of(stdout, CHECK), "FAIL", stdout[-2000:])
        self.assertIn("MISSING-PAGE.md", stdout)

    def test_empty_private_runtime_lock_is_not_a_project_defect(self):
        private = os.path.join(self.copy, ".collaboration-local")
        os.makedirs(private)
        self.addCleanup(shutil.rmtree, private)
        with open(os.path.join(private, "launcher.lock"), "w"):
            pass
        _, stdout = run_validator(self.copy)
        self.assertEqual(status_of(stdout, "no empty files"), "PASS", stdout[-2000:])

    def test_empty_governed_document_still_fails(self):
        path = os.path.join(self.copy, "docs", "testing", "EMPTY-FILE.md")
        self.addCleanup(os.remove, path)
        with open(path, "w"):
            pass
        code, stdout = run_validator(self.copy)
        self.assertEqual(code, 1, stdout[-2000:])
        self.assertEqual(status_of(stdout, "no empty files"), "FAIL", stdout[-2000:])
        self.assertIn("docs/testing/EMPTY-FILE.md", stdout)

    def test_private_runtime_file_cannot_satisfy_a_document_reference(self):
        private = os.path.join(self.copy, ".collaboration-local")
        os.makedirs(private)
        self.addCleanup(shutil.rmtree, private)
        with open(os.path.join(private, "PRIVATE-ONLY-PAGE.md"), "w") as handle:
            handle.write("Private runtime note.\n")
        with open(self.doc, "a", encoding="utf-8") as handle:
            handle.write("\nSee `PRIVATE-ONLY-PAGE.md`.\n")
        code, stdout = run_validator(self.copy)
        self.assertEqual(code, 1, stdout[-2000:])
        self.assertEqual(status_of(stdout, CHECK), "FAIL", stdout[-2000:])
        self.assertIn("PRIVATE-ONLY-PAGE.md", stdout)

    def empty_handoff(self):
        folder = Path(self.copy) / "collaboration/handoffs/2099-01-01/02-CODEX"
        folder.mkdir(parents=True)
        self.addCleanup(shutil.rmtree, folder)
        report = folder / "CODEX_2099-01-02_02-00-00_+0100.md"
        report.write_text("\n".join("## " + heading for heading in (
            "Identity", "Findings", "Usability", "Changes made", "Peer review",
            "Verification", "Next peer prompt")) + "\n", encoding="utf-8")
        patch = folder / "changes.patch"
        patch.write_bytes(b"")
        receipt = {
            "schemaVersion": 1, "cycle": "2099-01-01", "slot": "02", "actor": "CODEX",
            "baseCommit": "a" * 40, "codeCommit": "b" * 40,
            "report": report.relative_to(self.copy).as_posix(),
            "reportSha256": hashlib.sha256(report.read_bytes()).hexdigest(),
            "patch": patch.relative_to(self.copy).as_posix(),
            "patchSha256": hashlib.sha256(b"").hexdigest(),
        }
        return folder, receipt

    def test_receipted_empty_review_patch_passes_hygiene(self):
        folder, receipt = self.empty_handoff()
        (folder / "ready.json").write_text(json.dumps(receipt), encoding="utf-8")
        index = Path(self.copy) / "index.html"
        self.addCleanup(index.write_bytes, index.read_bytes())
        subprocess.run([sys.executable, str(Path(self.copy) / "scripts/build_docs_site.py")],
                       cwd=self.copy, check=True, capture_output=True)
        code, stdout = run_validator(self.copy)
        self.assertEqual(code, 0, stdout[-2000:])
        self.assertEqual(status_of(stdout, "no empty files"), "PASS", stdout[-2000:])

    def test_empty_patch_without_receipt_still_fails(self):
        folder, _ = self.empty_handoff()
        code, stdout = run_validator(self.copy)
        self.assertEqual(code, 1, stdout[-2000:])
        self.assertEqual(status_of(stdout, "no empty files"), "FAIL", stdout[-2000:])
        self.assertIn((folder / "changes.patch").relative_to(self.copy).as_posix(), stdout)

    def test_invalid_empty_patch_receipt_still_fails(self):
        folder, receipt = self.empty_handoff()
        invalid = [dict(receipt, patchSha256="0" * 64),
                   dict(receipt, actor="CLAUDE"),
                   dict(receipt, cycle="2099-01-02"),
                   dict(receipt, reportSha256="0" * 64),
                   dict(receipt, report="../outside.md"),
                   dict(receipt, schemaVersion=99),
                   dict(receipt, patch="docs/changes.patch"),
                   dict(receipt, baseCommit="invalid"), [], "malformed-json"]
        for bad in invalid:
            with self.subTest(receipt=bad):
                (folder / "ready.json").write_text(
                    bad if isinstance(bad, str) else json.dumps(bad), encoding="utf-8")
                code, stdout = run_validator(self.copy)
                self.assertEqual(code, 1, stdout[-2000:])
                self.assertEqual(status_of(stdout, "no empty files"), "FAIL", stdout[-2000:])

    def test_unrelated_empty_patch_still_fails(self):
        patch = Path(self.copy) / "docs/testing/changes.patch"
        patch.write_bytes(b"")
        self.addCleanup(patch.unlink)
        code, stdout = run_validator(self.copy)
        self.assertEqual(code, 1, stdout[-2000:])
        self.assertEqual(status_of(stdout, "no empty files"), "FAIL", stdout[-2000:])
        self.assertIn("docs/testing/changes.patch", stdout)


if __name__ == "__main__":
    unittest.main()
