"""Regression tests for scripts/check_pr.py.

Run: python3 -m unittest discover -s scripts/tests -v
"""
import importlib.util
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "check_pr.py")
spec = importlib.util.spec_from_file_location("check_pr", SCRIPT)
check_pr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check_pr)

GOOD_TITLE = "[B01] Platform setup"
GOOD_BRANCH = "feature/B01-platform-setup"
GOOD_COMMIT = "B01: platform setup — monorepo, apps, contracts, local environment"


def run(title=GOOD_TITLE, branch=GOOD_BRANCH, base_ref="main", base_sha="a" * 40, head_sha="b" * 40,
        messages=(GOOD_COMMIT,)):
    return {name: (status, detail) for status, name, detail in
            check_pr.evaluate(title, branch, base_ref, base_sha, head_sha, list(messages))}


def failed(results):
    return sorted(name for name, (status, _) in results.items() if status == check_pr.FAIL)


class ValidPullRequest(unittest.TestCase):
    def test_b01_metadata_passes_every_check(self):
        self.assertEqual(failed(run()), [])

    def test_block_bounds_and_branch_suffixes(self):
        for block in ("B01", "B09", "B10", "B29", "B37"):
            r = run(title=f"[{block}] Some block", branch=f"feature/{block}-some-block",
                    messages=(f"{block}: change something real",))
            self.assertEqual(failed(r), [], block)
        self.assertEqual(failed(run(branch="feature/B01-platform-setup--ci-fix")), [])

    def test_the_parts_of_block_b22(self):
        # Register DR-72: block B22 is built as B22a, B22b and B22c.
        for block in ("B22a", "B22b", "B22c"):
            r = run(title=f"[{block}] Some part", branch=f"feature/{block}-some-part",
                    messages=(f"{block}: change something real",))
            self.assertEqual(failed(r), [], block)
        for block in ("B22d", "B23a", "B22A", "B22ab"):
            r = run(title=f"[{block}] Some part", branch=f"feature/{block}-some-part",
                    messages=(f"{block}: change something real",))
            self.assertIn(TitleChecks.TITLE, failed(r), block)
        # A part's pull request holds only that part's commits, not B22 or another part.
        for other in ("B22: change something real", "B22a: change something real"):
            r = run(title="[B22b] Notifications", branch="feature/B22b-notifications",
                    messages=("B22b: change something real", other))
            self.assertEqual(failed(r), ["all commits belong to this build block"], other)
        r = run(title="[B22b] Notifications", branch="feature/B22a-settings",
                messages=("B22b: change something real",))
        self.assertIn("PR title and branch name the same build block", failed(r))

    def test_the_parts_of_block_b27(self):
        # Register DR-79 d: block B27 is built as B27a and B27b.
        for block in ("B27a", "B27b"):
            r = run(title=f"[{block}] Some part", branch=f"feature/{block}-some-part",
                    messages=(f"{block}: change something real",))
            self.assertEqual(failed(r), [], block)
        for block in ("B27c", "B26a", "B27A"):
            r = run(title=f"[{block}] Some part", branch=f"feature/{block}-some-part",
                    messages=(f"{block}: change something real",))
            self.assertIn(TitleChecks.TITLE, failed(r), block)
        r = run(title="[B27b] Links", branch="feature/B27b-links",
                messages=("B27b: change something real", "B27a: change something real"))
        self.assertEqual(failed(r), ["all commits belong to this build block"])

    def test_the_parts_of_block_b28(self):
        # Register DR-81 a: block B28 is built as B28a and B28b.
        for block in ("B28a", "B28b"):
            r = run(title=f"[{block}] Some part", branch=f"feature/{block}-some-part",
                    messages=(f"{block}: change something real",))
            self.assertEqual(failed(r), [], block)
        for block in ("B28c", "B28A"):
            r = run(title=f"[{block}] Some part", branch=f"feature/{block}-some-part",
                    messages=(f"{block}: change something real",))
            self.assertIn(TitleChecks.TITLE, failed(r), block)
        r = run(title="[B28a] Sign-up", branch="feature/B28a-sign-up",
                messages=("B28a: change something real", "B28b: change something real"))
        self.assertEqual(failed(r), ["all commits belong to this build block"])


    def test_the_parts_of_block_b21(self):
        # Register DR-88 a: block B21 is built as B21a and B21b.
        for block in ("B21a", "B21b"):
            r = run(title=f"[{block}] Some part", branch=f"feature/{block}-some-part",
                    messages=(f"{block}: change something real",))
            self.assertEqual(failed(r), [], block)
        for block in ("B21c", "B21A"):
            r = run(title=f"[{block}] Some part", branch=f"feature/{block}-some-part",
                    messages=(f"{block}: change something real",))
            self.assertIn(TitleChecks.TITLE, failed(r), block)
        r = run(title="[B21a] Reporting", branch="feature/B21a-reporting",
                messages=("B21a: change something real", "B21b: change something real"))
        self.assertEqual(failed(r), ["all commits belong to this build block"])

class TitleChecks(unittest.TestCase):
    TITLE = "PR title has the form [BXX] <name> with a block from B01 to B37"

    def test_malformed_titles_fail(self):
        for title in ("B01: platform setup — monorepo, apps, contracts, local environment",
                      "[B01]Platform setup", "[B01] ", "[B1] Platform setup", "[B00] Platform setup",
                      "[B38] Platform setup", "(B01) Platform setup", "Platform setup", ""):
            self.assertEqual(run(title=title)[self.TITLE][0], check_pr.FAIL, repr(title))

    def test_bad_title_does_not_fail_a_valid_branch(self):
        # The original defect: the branch check reused the block parsed from the title.
        r = run(title="B01: platform setup — monorepo, apps, contracts, local environment")
        self.assertEqual(failed(r), [self.TITLE])


class BranchChecks(unittest.TestCase):
    BRANCH = "branch is named feature/BXX-<short-name> with a block from B01 to B37"

    def test_malformed_branches_fail(self):
        for branch in ("B01-platform-setup", "feature/B01", "feature/B01-", "feature/B01_platform",
                       "feature/B01-Platform-Setup", "feature/b01-platform-setup", "feature/B38-x",
                       "bugfix/B01-platform-setup", "feature/B01-platform setup", ""):
            self.assertEqual(run(branch=branch)[self.BRANCH][0], check_pr.FAIL, repr(branch))

    def test_title_and_branch_must_name_the_same_block(self):
        r = run(branch="feature/B02-ci-cd")
        self.assertEqual(r["PR title and branch name the same build block"][0], check_pr.FAIL)

    def test_base_must_be_main(self):
        self.assertEqual(run(base_ref="develop")["pull request targets main"][0], check_pr.FAIL)
        self.assertEqual(run(base_ref="")["pull request targets main"][0], check_pr.SKIP)


class CommitChecks(unittest.TestCase):
    FORM = "every commit message has the form 'BXX: <what changes>'"
    BLOCK = "all commits belong to this build block"

    def test_malformed_commit_messages_fail(self):
        for message in ("platform setup", "B01 platform setup", "B01:short", "B01: tiny", "b01: lower case block"):
            self.assertEqual(run(messages=(GOOD_COMMIT, message))[self.FORM][0], check_pr.FAIL, message)

    def test_unrelated_block_commit_fails(self):
        r = run(messages=(GOOD_COMMIT, "B02: add the CI summary job"))
        self.assertEqual(r[self.BLOCK][0], check_pr.FAIL)

    def test_vague_and_missing_commits_fail(self):
        self.assertEqual(run(messages=("fix things up again",))["no meaningless commit messages"][0], check_pr.FAIL)
        self.assertEqual(run(messages=())["the PR contains commits"][0], check_pr.FAIL)

    def test_missing_shas_fail(self):
        self.assertEqual(run(base_sha="")["base and head SHA present"][0], check_pr.FAIL)


class CommandLine(unittest.TestCase):
    def test_no_pr_context_is_a_no_op(self):
        env = {k: v for k, v in os.environ.items() if k != "PR_TITLE"}
        out = subprocess.run([sys.executable, SCRIPT], capture_output=True, text=True, env=env)
        self.assertEqual(out.returncode, 0)
        self.assertIn("No PR context", out.stdout)


if __name__ == "__main__":
    unittest.main()
