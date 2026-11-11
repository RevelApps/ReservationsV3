#!/usr/bin/env python3
"""Publishes the review result on the Pull Request and sets the loop status.

- posts a summarising PR comment with the status line;
- commits the review file so the evidence lives in the repository;
- sets the label review:pass, review:changes-required or review:escalated.
"""
import argparse, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def gh(*args):
    return subprocess.run(["gh", *args], check=True)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--result", required=True); a = ap.parse_args()
    path = os.path.join(ROOT, a.result)
    if not os.path.isfile(path):
        print("No review result to publish.", file=sys.stderr); sys.exit(1)
    content = open(path, encoding="utf-8").read()
    passed = "REVIEW STATUS: PASS" in content
    iteration = int(re.search(r"-(\d+)\.md$", a.result).group(1))
    label = "review:pass" if passed else ("review:escalated" if iteration >= 3 else "review:changes-required")

    pr = os.environ.get("PR") or os.environ.get("PR_NUMBER")
    kop = ("Automatische review — **PASS**. De ronde is intern afgerond en klaar voor "
           "validatie door de onafhankelijke engineer (`docs/review/ENGINEER-VALIDATION.md`)."
           if passed else
           f"Automatische review, iteration {iteration} — **CHANGES REQUIRED**. "
           "Claude Code verwerkt de bevindingen en legt per bevinding vast: ACCEPTED, "
           "PARTIALLY ACCEPTED of REJECTED WITH TECHNICAL JUSTIFICATION.")
    if not passed and iteration >= 3:
        head = ("Automated review — **ESCALATED**: three iterations without PASS. "
                "Human judgement is now required.")
    body = kop + "\n\n<details><summary>Bevindingen</summary>\n\n" + content + "\n</details>"

    subprocess.run(["git", "add", os.path.relpath(path, ROOT)], cwd=ROOT, check=True)
    subprocess.run(["git", "-c", "user.name=guestit-review-bot",
                    "-c", "user.email=review-bot@guestit.nl",
                    "commit", "-m", f"review: resultaat iteration {iteration}"], cwd=ROOT, check=False)
    subprocess.run(["git", "push"], cwd=ROOT, check=False)
    if pr:
        gh("pr", "comment", pr, "--body", body)
        for l in ("review:pass", "review:changes-required", "review:escalated"):
            subprocess.run(["gh", "pr", "edit", pr, "--remove-label", l], check=False)
        gh("pr", "edit", pr, "--add-label", label)
    print(f"status={label}")

if __name__ == "__main__":
    main()
