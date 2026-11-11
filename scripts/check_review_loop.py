#!/usr/bin/env python3
"""Guards the review loop of a round.

Rules (docs/engineering/REVIEW-LOOP.md):
- at most three iterations without PASS; after that status ESCALATED;
- every iteration with findings must have a response;
- an open BLOCKER or CRITICAL always blocks.
"""
import os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REV = os.path.join(ROOT, "reviews")
MAX = 3

def main():
    blocks = sorted({m.group(1) for f in os.listdir(REV)
                      for m in [re.match(r"(B\d{2})-REVIEW-RESULT-\d+\.md$", f)] if m})
    if not blocks:
        print("No review results yet; nothing to guard."); return 0
    fail = 0
    for block in blocks:
        results = sorted(f for f in os.listdir(REV)
                            if re.match(rf"{block}-REVIEW-RESULT-\d+\.md$", f))
        last = open(os.path.join(REV, results[-1]), encoding="utf-8").read()
        passed = "REVIEW STATUS: PASS" in last
        n = len(results)
        open_blockers = re.findall(r"\b(BLOCKER|CRITICAL)\b", last) if not passed else []
        print(f"{block}: iteratie {n}, status {'PASS' if passed else 'CHANGES REQUIRED'}")
        for r in results:
            i = re.search(r"-(\d+)\.md$", r).group(1)
            resp = os.path.join(REV, f"{block}-RESPONSE-{i}.md")
            content = open(os.path.join(REV, r), encoding="utf-8").read()
            has_findings = "REVIEW STATUS: CHANGES REQUIRED" in content
            if has_findings and not os.path.isfile(resp):
                print(f"  FAIL {r} heeft geen response ({block}-RESPONSE-{i}.md)"); fail += 1
        if not passed and n >= MAX:
            print(f"  ESCALATED {block}: {n} iteraties zonder PASS — menselijke beoordeling vereist")
            fail += 1
        if open_blockers:
            print(f"  FAIL {block}: openstaande {set(open_blockers)} blockkeert de ronde"); fail += 1
    return 1 if fail else 0

if __name__ == "__main__":
    sys.exit(main())
