#!/usr/bin/env python3
"""PR hygiene: title, branch name, commit messages and base/head SHA.

Runs in CI (pr-hygiene). Outside GitHub Actions the script does nothing.
Block ids run from B01 to B37 (docs/implementation/BUILD-PLAN.md).
"""
import os, re, subprocess, sys

BLOCK = r"B(0[1-9]|[12]\d|3[0-7])"

title = os.environ.get("PR_TITLE", "")
branch = os.environ.get("HEAD_REF", "")
base, head = os.environ.get("BASE_SHA", ""), os.environ.get("HEAD_SHA", "")
if not title:
    print("No PR context; skipping.")
    sys.exit(0)

passed = failed = 0


def check(name, good, detail=""):
    global passed, failed
    if good:
        passed += 1
    else:
        failed += 1
    print(("PASS " if good else "FAIL ") + name + ((" — " + str(detail)) if detail else ""))


m = re.match(rf"^\[({BLOCK})\] .+", title)
check("PR title has the form [BXX] <name> with a block from B01 to B37", bool(m), title)
block = m.group(1) if m else None
check("branch is named feature/BXX-<short-name>",
      bool(block and re.match(rf"^feature/{block}-[a-z0-9-]+$", branch)), branch)
check("base and head SHA present", bool(base and head), f"{base[:8]}…{head[:8]}")

try:
    messages = subprocess.run(["git", "log", "--format=%s", f"{base}..{head}"],
                              capture_output=True, text=True, check=True).stdout.splitlines()
except Exception as exc:  # git missing or SHAs unknown in this checkout
    messages = []
    print("warning: git log unavailable:", exc)
check("the PR contains commits", bool(messages), len(messages))
bad = [msg for msg in messages if not re.match(rf"^{BLOCK}: .{{8,}}", msg)]
check("every commit message has the form 'BXX: <what changes>'", not bad, bad[:5])
vague = [msg for msg in messages if re.match(r"^(fix|update|changes|wip)\b", msg.lower())]
check("no meaningless commit messages", not vague, vague[:5])
other = [msg for msg in messages if block and not msg.startswith(block + ":")]
check("all commits belong to this build block", not other, other[:5])

print(f"\nTOTAL {passed} PASS, {failed} FAIL")
sys.exit(1 if failed else 0)
