#!/usr/bin/env python3
"""Builds the review request for one round.

Reads the PR (number, title, base/head SHA), determines the build block and
the iteration number, and writes reviews/BXX-CODEX-REVIEW.md. That ties every
review to an exact repository state.
"""
import argparse, json, os, re, subprocess, sys, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def gh(*args):
    return subprocess.run(["gh", *args], capture_output=True, text=True, check=True).stdout

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--pr", required=True); a = ap.parse_args()
    data = json.loads(gh("pr", "view", a.pr, "--json",
                         "number,title,baseRefOid,headRefOid,headRefName,url,body"))
    m = re.match(r"^\[(B\d{2})\]", data["title"])
    if not m:
        print("ERROR: PR title lacks the block id [BXX]; the review cannot be linked.", file=sys.stderr)
        sys.exit(1)
    block = m.group(1)
    revdir = os.path.join(ROOT, "reviews")
    existing = [f for f in os.listdir(revdir) if re.match(rf"{block}-REVIEW-RESULT-\d+\.md$", f)]
    iteration = len(existing) + 1

    plan = open(os.path.join(ROOT, "docs/implementation/BUILD-PLAN.md"), encoding="utf-8").read()
    i = plan.index(f"## {block} — ")
    nxt = re.search(r"^(## B\d{2} — |# Phase |---$)", plan[i + 3:], re.M)
    section = plan[i:(i + 3 + nxt.start()) if nxt else len(plan)].strip()

    path = os.path.join(revdir, f"{block}-CODEX-REVIEW.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write(f"""# Codex Independent Review — {block} (iteration {iteration})

```
Repository:   {os.environ.get('GITHUB_REPOSITORY', '<org/repo>')}
Pull Request: #{data['number']} — {data['url']}
Build block:  {block}
Base SHA:     {data['baseRefOid']}
Head SHA:     {data['headRefOid']}
Branch:       {data['headRefName']}
Iteration:    {iteration} of 3 maximum
Prepared:     {datetime.datetime.now().isoformat(timespec='seconds')}
```

## Assignment

Independently determine whether {block} satisfies the canonical Guestit
requirements, across backend and frontend. Do not trust the builder's
conclusion, the PR description, test names or a green CI. Inspect the actual
diff between base and head.

Method and severities: `../CODEX-REVIEW-GUIDE.md`.
Frame of reference: `../GUESTIT-IMPLEMENTATION-MASTER.md`,
`../docs/architecture/ARCHITECTURE-CONSTITUTION.md` and
`../docs/review/REVIEW-CRITERIA.md`.

## Requirements for this block

{section}

## Earlier iterations

{chr(10).join(f'- `{f}`' for f in sorted(existing)) or '- none'}

From iteration 2 onwards: for each earlier finding, check whether it was
resolved, partly resolved or rejected with justification, and judge that
justification on its merits.

## Closing

End with exactly one line: `REVIEW STATUS: PASS` or
`REVIEW STATUS: CHANGES REQUIRED`.
""")
    print(f"request={os.path.relpath(path, ROOT)}")
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"request={os.path.relpath(path, ROOT)}\niteration={iteration}\nblock={block}\n")

if __name__ == "__main__":
    main()
