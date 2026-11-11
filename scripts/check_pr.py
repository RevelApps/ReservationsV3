#!/usr/bin/env python3
"""PR hygiene: title, branch name, commit messages and base/head SHA.

Runs in CI (pr-hygiene). Outside GitHub Actions the script does nothing.
"""
import os, re, subprocess, sys

title = os.environ.get("PR_TITLE", "")
branch = os.environ.get("HEAD_REF", "")
base, head = os.environ.get("BASE_SHA", ""), os.environ.get("HEAD_SHA", "")
if not title:
    print("No PR context; skipping."); sys.exit(0)

ok = fail = 0
def t(name, good, detail=""):
    global ok, fail
    ok, fout = (ok + 1, fout) if good else (ok, fout + 1)
    print(("PASS " if good else "FAIL ") + naam + ((" — " + str(detail)) if detail else ""))

m = re.match(r"^\[(B\d{2})\] .+", title)
t("PR title has the form [BXX] <name>", bool(m), title)
blok = m.group(1) if m else None
t("branch is named feature/BXX-…", bool(re.match(rf"^feature/{blok}-[a-z0-9-]+$", branch)) if blok else False, branch)
t("base and head SHA present", bool(base and head), f"{base[:8]}…{head[:8]}")

try:
    messages = subprocess.run(["git", "log", "--format=%s", f"{base}..{head}"],
                               capture_output=True, text=True, check=True).stdout.splitlines()
except Exception as e:
    messages = []; print("warning: git log unavailable:", e)
t("the PR contains commits", bool(messages), len(messages))
bad = [b for b in messages if not re.match(r"^B\d{2}: .{8,}", b)]
t("every commit message has the form 'BXX: <what>'", not bad, bad[:5])
vague = [b for b in messages if re.match(r"^(fix|update|changes|wip)\b", b.lower())]
t("no meaningless commit messages", not vague, vague[:5])
other = [b for b in messages if blok and not b.startswith(blok + ":")]
t("all commits belong to this build block", not other, other[:5])

print(f"\nTOTAL {ok} PASS, {fail} FAIL")
sys.exit(1 if fail else 0)
