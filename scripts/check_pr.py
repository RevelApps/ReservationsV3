#!/usr/bin/env python3
"""PR hygiene: title, branch name, base branch, commit messages and base/head SHA.

Runs in CI (pr-hygiene). Outside GitHub Actions the script does nothing unless
the PR metadata is supplied through the same environment variables:

    PR_TITLE="[B01] Platform setup" HEAD_REF=feature/B01-platform-setup \\
    BASE_REF=main BASE_SHA=$(git rev-parse main) HEAD_SHA=$(git rev-parse HEAD) \\
    python3 scripts/check_pr.py

Block ids run from B01 to B37 (docs/implementation/BUILD-PLAN.md); block B22 is
built in three parts B22a, B22b and B22c (register DR-72) and block B27 in two,
B27a and B27b (register DR-79 d), block B28 in B28a and B28b (register DR-81 a)
and block B21 in B21a and B21b (register DR-88 a), each its own block id here, so a part's pull request holds only that part's commits. Naming rules
come from docs/implementation/GITHUB-WORKFLOW.md. Every check is evaluated on
its own input, so one wrong value never makes an unrelated check fail.
Regression tests: scripts/tests/test_check_pr.py.
"""
import os
import re
import subprocess
import sys

BLOCK = r"B(?:21[ab]|22[abc]|27[ab]|28[ab]|0[1-9]|[12]\d|3[0-7])"
TITLE_RE = re.compile(rf"^\[({BLOCK})\] \S.*$")
BRANCH_RE = re.compile(rf"^feature/({BLOCK})-[a-z0-9-]+$")
COMMIT_RE = re.compile(rf"^({BLOCK}): .{{8,}}$")
VAGUE_RE = re.compile(r"^(fix|update|changes|wip)\b", re.IGNORECASE)
PROTECTED_BASE = "main"

PASS, FAIL, SKIP = "PASS", "FAIL", "SKIP"


def evaluate(title, branch, base_ref, base_sha, head_sha, messages):
    """Return a list of (status, check name, detail). Pure: no git, no environment."""
    results = []

    def add(name, good, detail=""):
        results.append((PASS if good else FAIL, name, detail))

    title_match = TITLE_RE.match(title or "")
    title_block = title_match.group(1) if title_match else None
    add("PR title has the form [BXX] <name> with a block from B01 to B37", bool(title_match), title)

    branch_match = BRANCH_RE.match(branch or "")
    branch_block = branch_match.group(1) if branch_match else None
    add("branch is named feature/BXX-<short-name> with a block from B01 to B37", bool(branch_match), branch)

    if title_block and branch_block:
        add("PR title and branch name the same build block", title_block == branch_block,
            f"title {title_block}, branch {branch_block}")
    else:
        results.append((SKIP, "PR title and branch name the same build block",
                        "needs a valid title and a valid branch"))

    if base_ref:
        add(f"pull request targets {PROTECTED_BASE}", base_ref == PROTECTED_BASE, base_ref)
    else:
        results.append((SKIP, f"pull request targets {PROTECTED_BASE}", "BASE_REF not supplied"))

    add("base and head SHA present", bool(base_sha and head_sha), f"{(base_sha or '')[:8]}…{(head_sha or '')[:8]}")

    add("the PR contains commits", bool(messages), len(messages))
    bad = [m for m in messages if not COMMIT_RE.match(m)]
    add("every commit message has the form 'BXX: <what changes>'", not bad, bad[:5])
    vague = [m for m in messages if VAGUE_RE.match(m)]
    add("no meaningless commit messages", not vague, vague[:5])

    block = title_block or branch_block
    if block:
        other = [m for m in messages if not m.startswith(block + ":")]
        add("all commits belong to this build block", not other, other[:5])
    else:
        add("all commits belong to this build block", False, "no valid block id in the title or the branch")
    return results


def commit_messages(base_sha, head_sha):
    try:
        out = subprocess.run(["git", "log", "--format=%s", f"{base_sha}..{head_sha}"],
                             capture_output=True, text=True, check=True).stdout
        return out.splitlines()
    except Exception as exc:  # git missing or SHAs unknown in this checkout
        print("warning: git log unavailable:", exc)
        return []


def main(env):
    title = env.get("PR_TITLE", "")
    if not title:
        print("No PR context; skipping.")
        return 0
    base_sha, head_sha = env.get("BASE_SHA", ""), env.get("HEAD_SHA", "")
    results = evaluate(title, env.get("HEAD_REF", ""), env.get("BASE_REF", ""),
                       base_sha, head_sha, commit_messages(base_sha, head_sha))
    for status, name, detail in results:
        print(f"{status} {name}" + (f" — {detail}" if detail not in ("", None) else ""))
    passed = sum(1 for r in results if r[0] == PASS)
    failed = sum(1 for r in results if r[0] == FAIL)
    skipped = sum(1 for r in results if r[0] == SKIP)
    print(f"\nTOTAL {passed} PASS, {failed} FAIL, {skipped} SKIP")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(os.environ))
