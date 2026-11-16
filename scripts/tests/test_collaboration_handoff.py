"""Real Git object tests, including a separate checkout with no shared paths."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest


SPEC = importlib.util.spec_from_file_location("collaboration_handoff", Path(__file__).resolve().parents[1] / "collaboration_handoff.py")
handoff = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(handoff)


class HandoffTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="handoff with spaces ")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "author"
        self.root.mkdir()
        self.run_git("init", "-q")
        self.run_git("config", "user.email", "test@example.invalid")
        self.run_git("config", "user.name", "Test")
        self.run_git("config", "commit.gpgsign", "false")
        (self.root / "app.txt").write_text("before\n")
        self.base = self.commit()
        (self.root / "app.txt").write_text("after\n")
        (self.root / "binary.bin").write_bytes(bytes(range(256)))
        self.code = self.commit()
        self.folder = handoff.directory("2026-11-16", "22")
        (self.root / self.folder).mkdir(parents=True)
        self.report = f"{self.folder}/CODEX_2026-11-16_22-10-00_+0100.md"
        (self.root / self.report).write_text("\n".join(handoff.HEADINGS) + "\n")

    def run_git(self, *args):
        return handoff.git(self.root, *args)

    def commit(self):
        self.run_git("add", "--all")
        self.run_git("commit", "-qm", "B02: synthetic transport fixture")
        return self.run_git("rev-parse", "HEAD").decode().strip()

    def prepare(self):
        return handoff.prepare(self.root, "2026-11-16", "22", self.base, self.code, self.report)

    def check(self, root=None, cycle="2026-11-16", slot="22"):
        return handoff.check(root or self.root, "HEAD", cycle, slot)

    def publish_local(self):
        self.prepare()
        return self.commit()

    def test_different_checkout_reads_exact_committed_report_and_binary_patch(self):
        published = self.publish_local()
        peer = Path(self.tmp.name) / "peer elsewhere"
        subprocess.run(["git", "clone", "-q", str(self.root), str(peer)], check=True, capture_output=True)
        result = self.check(peer)
        self.assertEqual(result["handoffCommit"], published)
        self.assertEqual(result["codeCommit"], self.code)
        self.assertIn(b"GIT binary patch", (peer / result["patch"]).read_bytes())

    def test_uncommitted_draft_is_not_a_handoff(self):
        self.prepare()
        with self.assertRaisesRegex(ValueError, "No committed receipt"):
            self.check()

    def test_dirty_application_is_rejected(self):
        (self.root / "app.txt").write_text("uncommitted")
        with self.assertRaisesRegex(ValueError, "Commit application"):
            self.prepare()

    def test_untracked_application_is_rejected(self):
        (self.root / "new.txt").write_text("uncommitted")
        with self.assertRaisesRegex(ValueError, "Commit application"):
            self.prepare()

    def test_duplicate_slot_is_not_overwritten(self):
        self.prepare()
        with self.assertRaisesRegex(ValueError, "already prepared"):
            self.prepare()

    def test_changed_report_hash_is_rejected(self):
        self.publish_local()
        with (self.root / self.report).open("a") as handle:
            handle.write("tampered\n")
        self.commit()
        with self.assertRaisesRegex(ValueError, "report hash"):
            self.check()

    def test_changed_application_after_seal_is_rejected(self):
        self.publish_local()
        (self.root / "app.txt").write_text("later edit")
        self.commit()
        with self.assertRaisesRegex(ValueError, "after the sealed"):
            self.check()

    def test_wrong_cycle_and_missing_slot_are_rejected(self):
        self.publish_local()
        for cycle, slot in (("2026-11-15", "22"), ("2026-11-16", "00")):
            with self.subTest(cycle=cycle, slot=slot), self.assertRaisesRegex(ValueError, "No committed receipt"):
                self.check(cycle=cycle, slot=slot)

    def test_forged_patch_with_matching_hash_is_rejected(self):
        self.prepare()
        receipt_path = self.root / self.folder / "ready.json"
        receipt = json.loads(receipt_path.read_text())
        fake = b"not the code diff"
        (self.root / receipt["patch"]).write_bytes(fake)
        receipt["patchSha256"] = handoff.digest(fake)
        receipt_path.write_text(json.dumps(receipt))
        self.commit()
        with self.assertRaisesRegex(ValueError, "actual Git code diff"):
            self.check()

    def test_receipt_role_cannot_select_another_actor(self):
        self.prepare()
        path = self.root / self.folder / "ready.json"
        receipt = json.loads(path.read_text())
        receipt["actor"] = "CLAUDE"
        path.write_text(json.dumps(receipt))
        self.commit()
        with self.assertRaisesRegex(ValueError, "actor"):
            self.check()

    def test_report_outside_slot_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "exact cycle/slot"):
            handoff.prepare(self.root, "2026-11-16", "22", self.base, self.code, "../outside.md")

    def test_incomplete_report_is_rejected(self):
        (self.root / self.report).write_text("Not complete")
        with self.assertRaisesRegex(ValueError, "sections"):
            self.prepare()

    def test_missing_patch_is_rejected(self):
        self.prepare()
        (self.root / self.folder / "changes.patch").unlink()
        self.commit()
        with self.assertRaises(subprocess.CalledProcessError):
            self.check()

    def test_metadata_only_after_code_is_allowed(self):
        self.publish_local()
        (self.root / "collaboration" / "STATUS.md").write_text("pending peer review")
        (self.root / "index.html").write_text("generated docs")
        self.commit()
        self.assertEqual(self.check()["status"], "VALID_COMMITTED_HANDOFF")

    def test_patch_does_not_recursively_embed_older_handoffs(self):
        # Published handoff patches live under collaboration/handoffs/ (PROTOCOL.md).
        old = self.root / "collaboration" / "handoffs" / "2026-11-15" / "22-CODEX"
        old.mkdir(parents=True)
        (old / "changes.patch").write_text("PRIVATE_PATCH_SENTINEL")
        (self.root / "index.html").write_text("GENERATED_SITE_SENTINEL")
        draft = (self.root / self.report).read_bytes()
        (self.root / self.report).unlink()
        self.code = self.commit()
        (self.root / self.report).write_bytes(draft)
        self.prepare()
        patch = (self.root / self.folder / "changes.patch").read_bytes()
        self.assertNotIn(b"PRIVATE_PATCH_SENTINEL", patch)
        self.assertNotIn(b"GENERATED_SITE_SENTINEL", patch)
        self.assertIn(b"app.txt", patch)

    # Claude review of the setup branch, 2026-11-16 (findings SETUP-101..104).

    def test_report_without_identity_is_rejected(self):
        (self.root / self.report).write_text("\n".join(h for h in handoff.HEADINGS if h != "## Identity") + "\n")
        with self.assertRaisesRegex(ValueError, "sections"):
            self.prepare()

    def test_control_or_protocol_change_after_seal_is_rejected(self):
        for name in ("control.json", "PROTOCOL.md", "CLAUDE_PROMPT.md"):
            with self.subTest(name=name):
                self.setUp()
                self.publish_local()
                (self.root / "collaboration" / name).write_text('{"status": "ACTIVE"}')
                self.commit()
                with self.assertRaisesRegex(ValueError, "after the sealed"):
                    self.check()

    def test_control_change_in_code_commit_is_in_the_patch(self):
        (self.root / "collaboration" / "control.json").write_text('{"status": "ACTIVE"}')
        draft = (self.root / self.report).read_bytes()
        (self.root / self.report).unlink()
        self.code = self.commit()
        (self.root / self.report).write_bytes(draft)
        self.publish_local()
        patch = (self.root / self.folder / "changes.patch").read_bytes()
        self.assertIn(b"collaboration/control.json", patch)
        self.assertEqual(self.check()["status"], "VALID_COMMITTED_HANDOFF")

    def test_published_receipt_cannot_be_replaced_by_a_later_commit(self):
        self.publish_local()
        second = f"{self.folder}/CODEX_2026-11-16_22-40-00_+0100.md"
        (self.root / second).write_text("\n".join(handoff.HEADINGS) + "\nsecond run\n")
        path = self.root / self.folder / "ready.json"
        receipt = json.loads(path.read_text())
        receipt["report"], receipt["reportSha256"] = second, handoff.digest((self.root / second).read_bytes())
        path.write_text(json.dumps(receipt))
        self.commit()
        with self.assertRaisesRegex(ValueError, "rewritten or published more than once"):
            self.check()

    def test_second_report_in_the_same_slot_is_rejected(self):
        self.prepare()
        (self.root / f"{self.folder}/CODEX_2026-11-16_22-40-00_+0100.md").write_text("duplicate run")
        self.commit()
        with self.assertRaisesRegex(ValueError, "exactly one report"):
            self.check()

    def test_old_slot_cannot_be_resealed_against_a_new_code_commit(self):
        self.publish_local()
        (self.root / "app.txt").write_text("new implementation\n")
        new_code = self.commit()
        path = self.root / self.folder / "ready.json"
        receipt = json.loads(path.read_text())
        patch = handoff.changes(self.root, self.base, new_code)
        receipt["codeCommit"] = new_code
        receipt["patchSha256"] = handoff.digest(patch)
        (self.root / receipt["patch"]).write_bytes(patch)
        path.write_text(json.dumps(receipt))
        self.commit()
        with self.assertRaisesRegex(ValueError, "before the code seal"):
            self.check()

    def test_deleted_published_slot_cannot_be_created_again(self):
        self.publish_local()
        for name in ("ready.json", "changes.patch", Path(self.report).name):
            (self.root / self.folder / name).unlink()
        self.code = self.commit()
        (self.root / self.report).write_text("\n".join(handoff.HEADINGS) + "\n")
        self.publish_local()
        with self.assertRaisesRegex(ValueError, "rewritten or published more than once"):
            self.check()

    def test_shallow_history_cannot_prove_slot_immutability(self):
        self.publish_local()
        peer = Path(self.tmp.name) / "shallow peer"
        subprocess.run(["git", "clone", "-q", "--depth=1", self.root.as_uri(), str(peer)],
                       check=True, capture_output=True)
        with self.assertRaisesRegex(ValueError, "Full Git history"):
            self.check(peer)


if __name__ == "__main__":
    unittest.main()
