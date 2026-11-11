#!/usr/bin/env python3
"""Runs the independent review iteration and writes the result.

This script is the connection to the review provider. The review is optional
(register DR-16); the workflow only runs when REVIEW_PROVIDER is set. Two
routes are supported; when switching the review on, pick one and record it in
an ADR:

1. Codex code review in GitHub — the review runs as a GitHub app and posts
   its findings on the PR; this script then only captures those comments into
   reviews/BXX-REVIEW-RESULT-<n>.md. No API key in CI.
2. openai/codex-action — the review runs inside the workflow with an
   OPENAI_API_KEY secret, using the request from prepare_review.py.

Either way the result file must end with the status line. If the configured
route does not answer, this script fails visibly instead of inventing a result
(docs/engineering/REVIEW-LOOP.md).
"""
import argparse, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--request", required=True); a = ap.parse_args()
    request = open(os.path.join(ROOT, a.request), encoding="utf-8").read()
    block = re.search(r"Build block:\s+(B\d{2})", request).group(1)
    iteration = re.search(r"Iteration:\s+(\d+)", request).group(1)
    base = re.search(r"Base SHA:\s+(\S+)", request).group(1)
    head = re.search(r"Head SHA:\s+(\S+)", request).group(1)

    if not (os.environ.get("OPENAI_API_KEY") or os.environ.get("REVIEW_PROVIDER")):
        print("ERROR: no review provider configured (REVIEW_PROVIDER or "
              "OPENAI_API_KEY). The automated review is optional; switch it "
              "on deliberately or skip this workflow.", file=sys.stderr)
        sys.exit(1)

    diff = subprocess.run(["git", "diff", f"{base}..{head}"],
                          capture_output=True, text=True, check=True).stdout
    # --- connection to the review provider --------------------------------
    # Send: the request (assignment + block requirements), the diff, and the
    # canonical documents it references. Expect back: markdown with findings
    # (severity, file, location, problem, why it matters, correction) and, as
    # the last line, exactly "REVIEW STATUS: PASS" or
    # "REVIEW STATUS: CHANGES REQUIRED".
    try:
        from review_provider import review      # project-specific adapter
    except ImportError:
        print("ERROR: scripts/review_provider.py does not exist yet. Write the "
              "adapter for the chosen provider when the review is switched on.",
              file=sys.stderr)
        sys.exit(1)
    outcome = review(request=request, diff=diff, root=ROOT)
    # ---------------------------------------------------------------------

    if not re.search(r"^REVIEW STATUS: (PASS|CHANGES REQUIRED)$", outcome.strip(), re.M):
        print("ERROR: the review result lacks the mandatory status line.", file=sys.stderr)
        sys.exit(1)

    path = os.path.join(ROOT, "reviews", f"{block}-REVIEW-RESULT-{iteration}.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write(outcome.rstrip() + "\n")
    print(f"result=reviews/{os.path.basename(path)}")
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"result=reviews/{os.path.basename(path)}\n")

if __name__ == "__main__":
    main()
