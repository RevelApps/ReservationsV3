#!/usr/bin/env python3
"""Runs the independent review iteration and writes the result.

This script is the connection to the review provider. Two routes are
supported; pick one in B02 and record it in an ADR:

1. Codex code review in GitHub — the review runs as a GitHub app and posts
   its findings on the PR; this script then only captures those comments into
   reviews/BXX-REVIEW-RESULT-<n>.md. No API key in CI.
2. openai/codex-action — the review runs inside the workflow with an
   OPENAI_API_KEY secret, using the request from prepare_review.py.

Either way the result file must end with the status line. If the configured
route is unavailable this script fails deliberately: a round may not continue
without an independent review (docs/engineering/REVIEW-LOOP.md).
"""
import argparse, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--request", required=True); a = ap.parse_args()
    request = open(os.path.join(ROOT, a.request), encoding="utf-8").read()
    blok = re.search(r"Build block:\s+(B\d{2})", request).group(1)
    iteratie = re.search(r"Iteratie:\s+(\d+)", request).group(1)
    base = re.search(r"Base SHA:\s+(\S+)", request).group(1)
    head = re.search(r"Head SHA:\s+(\S+)", request).group(1)

    if not (os.environ.get("OPENAI_API_KEY") or os.environ.get("REVIEW_PROVIDER")):
        print("ERROR: no review provider configured (OPENAI_API_KEY or "
              "REVIEW_PROVIDER). The round cannot continue without an "
              "independent review.", file=sys.stderr)
        sys.exit(1)

    diff = subprocess.run(["git", "diff", f"{base}..{head}"],
                          capture_output=True, text=True, check=True).stdout
    # --- connection to the review provider --------------------------------
    # Send: the request (assignment + block requirements), the diff, and the
    # canonical documents it references. Expect back: markdown with
    # bevindingen (severity, bestand, locatie, probleem, waarom, correctie) en
    # als laatste regel exact "REVIEW STATUS: PASS" of
    # "REVIEW STATUS: CHANGES REQUIRED".
    from review_provider import review          # project-specific adapter
    outcome = review(request=request, diff=diff, root=ROOT)
    # ---------------------------------------------------------------------

    if not re.search(r"^REVIEW STATUS: (PASS|CHANGES REQUIRED)$", outcome.strip(), re.M):
        print("ERROR: the review result lacks the mandatory status line.", file=sys.stderr)
        sys.exit(1)

    path = os.path.join(ROOT, "reviews", f"{blok}-REVIEW-RESULT-{iteratie}.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write(outcome.rstrip() + "\n")
    print(f"result=reviews/{os.path.basename(path)}")
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"result=reviews/{os.path.basename(path)}\n")

if __name__ == "__main__":
    main()
