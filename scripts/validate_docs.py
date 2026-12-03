#!/usr/bin/env python3
"""Validates the documentation package (version 2.0).

Runs in CI (docs-validate) and locally:  python3 scripts/validate_docs.py [--junit]

Goal: zero FAIL, without dropping a requirement to turn a check green. Writes a
machine-readable report to build/validation-report.json (and JUnit XML with
--junit). Needs only the Python standard library; the script lint uses pyflakes
when it is installed (CI installs it) and is skipped otherwise.
"""
import datetime
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RESULTS = []
counts = {"PASS": 0, "FAIL": 0, "SKIP": 0}


def check(name, good, detail=""):
    status = "PASS" if good else "FAIL"
    counts[status] += 1
    RESULTS.append({"check": name, "status": status, "detail": str(detail)})
    print(f"{status} {name}" + (f" — {detail}" if detail and not good else ""))


def skip(name, reason):
    counts["SKIP"] += 1
    RESULTS.append({"check": name, "status": "SKIP", "detail": reason})
    print(f"SKIP {name} — {reason}")


def read(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as handle:
        return handle.read()


def exists(path):
    return os.path.isfile(os.path.join(ROOT, path))


EXCLUDED_DIRS = {".git", "node_modules", "build", "prototype", "archive", "reference-demo"}  # reference-demo: a handover's prototype (handover-003)


def markdown_files(include_history=True):
    files = []
    for directory, subdirs, names in os.walk(ROOT):
        subdirs[:] = [d for d in subdirs if d not in EXCLUDED_DIRS]
        for name in names:
            if name.endswith(".md"):
                files.append(os.path.relpath(os.path.join(directory, name), ROOT))
    if not include_history:
        files = [f for f in files if not f.startswith(("docs/features/", "docs/handover/"))
                 and f != "CHANGELOG.md"]
    return sorted(files)


def without_code(text):
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    return re.sub(r"`[^`\n]*`", "", text)


def paragraphs(text):
    return [" ".join(p.split()) for p in re.split(r"\n\s*\n", text)]


# ---------------------------------------------------------------- 1. files
REQUIRED = [
    "GUESTIT-IMPLEMENTATION-MASTER.md", "CLAUDE.md", "START-HERE.md", "FINAL-HANDOVER.md",
    "DEVELOPMENT-STATUS.md", "README.md", "SECURITY.md", "CHANGELOG.md", "CODEX-REVIEW-GUIDE.md",
    "index.html",
    ".github/PULL_REQUEST_TEMPLATE.md", ".github/CODEOWNERS",
    ".github/ISSUE_TEMPLATE/build-block.md", ".github/ISSUE_TEMPLATE/documentation-defect.md",
    ".github/ISSUE_TEMPLATE/review-finding.md",
    ".github/workflows/pr-checks.yml", ".github/workflows/block-tests.yml",
    ".github/workflows/full-regression.yml", ".github/workflows/codex-review.yml",
    "reviews/README.md", "reviews/_TEMPLATE-BXX-REVIEW.md", "reviews/_TEMPLATE-CODEX-REVIEW.md",
    "reviews/_TEMPLATE-REVIEW-N.md",
    "scripts/validate_docs.py", "scripts/build_docs_site.py", "scripts/check_pr.py",
    "scripts/select_suites.py", "scripts/prepare_review.py", "scripts/check_review_loop.py",
    "scripts/run_codex_review.py", "scripts/post_review.py",
    "prototype/README-EN.md", "archive/README.md",
    "docs/decisions/DECISION-REGISTER.md",
    "docs/product/PRODUCT-OVERVIEW.md", "docs/product/PRODUCT-DECISIONS.md",
    "docs/product/FEATURE-INVENTORY.md", "docs/product/FEATURE-MATRIX.md",
    "docs/architecture/ARCHITECTURE.md", "docs/architecture/ARCHITECTURE-CONSTITUTION.md",
    "docs/architecture/CONCURRENCY-AND-TIME.md", "docs/multistore/MULTI-TENANT-ARCHITECTURE.md",
    "docs/database/DATA-MODEL.md", "docs/api/API-CONTRACT.md",
    "docs/security/AUTHENTICATION.md", "docs/security/AUTHORIZATION-MATRIX.md",
    "docs/security/SECURITY-PLAN.md", "docs/security/THREAT-MODEL.md",
    "docs/integrations/EXTERNAL-RESTAURANT-DATA.md",
    "docs/operations/DEPLOYMENT-AND-OPERATIONS.md",
    "docs/ai/AI-GOVERNANCE.md", "docs/ai/AI-MIGRATION-ARCHITECTURE.md",
    "docs/ai/IMPORT-PIPELINE.md", "docs/ai/TABLE-OPTIMIZATION-ARCHITECTURE.md",
    "docs/testing/TEST-STRATEGY.md", "docs/review/REVIEW-CRITERIA.md", "docs/review/OWNERSHIP.md",
    "docs/review/ENGINEER-VALIDATION.md",
    "docs/implementation/BUILD-PLAN.md", "docs/implementation/GITHUB-WORKFLOW.md",
    "docs/implementation/TRACEABILITY-MATRIX.md", "docs/implementation/TRACEABILITY-RUNTIME.md",
    "docs/implementation/PRODUCTION-READINESS.md",
    "docs/implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md",
    "docs/engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md", "docs/engineering/REVIEW-LOOP.md",
    "docs/engineering/HUMAN-REVIEWS.md", "docs/engineering/OBSERVABILITY.md",
    "docs/engineering/PERFORMANCE-BUDGETS.md", "docs/engineering/MIGRATION-STANDARD.md",
    "docs/engineering/FEATURE-FLAGS.md",
    "docs/adr/README.md", "docs/adr/_TEMPLATE.md",
    "docs/handover/HANDOVER-REGISTER.md", "docs/handover/handover-001/HANDOVER-SUMMARY.md",
    "docs/handover/handover-002/HANDOVER-SUMMARY.md",
]
missing = [p for p in REQUIRED if not exists(p) or os.path.getsize(os.path.join(ROOT, p)) < 200]
check(f"all {len(REQUIRED)} required files present and non-trivial", not missing, missing)
for n in range(1, 10):
    folder = [d for d in os.listdir(os.path.join(ROOT, "docs/features")) if d.startswith(f"FEAT-00{n}-")]
    ok = bool(folder) and all(exists(f"docs/features/{folder[0]}/{f}")
                              for f in ("FEATURE-PROMPT.md", "FEATURE-HANDOVER.md"))
    check(f"FEAT-00{n} has a feature prompt and a handover document", ok, folder)
updates = [d for d in os.listdir(os.path.join(ROOT, "docs/features"))
           if d.startswith("FEAT-") and "## v2.0 decision update" not in
           read(f"docs/features/{d}/FEATURE-PROMPT.md")]
check("every feature prompt starts with a v2.0 decision update", not updates, updates)

# ---------------------------------------------------------------- 2. build plan
plan = read("docs/implementation/BUILD-PLAN.md")
heads = re.findall(r"^## (B\d{2}) — (.+)$", plan, re.M)
ids = [b for b, _ in heads]
check("the build plan defines 37 blocks", len(ids) == 37, len(ids))
check("block ids are exactly B01 to B37, each once",
      sorted(ids) == [f"B{i:02d}" for i in range(1, 38)], sorted(set(ids) ^ {f"B{i:02d}" for i in range(1, 38)}))

sections = {}
for match in re.finditer(r"^## (B\d{2}) — .+$", plan, re.M):
    start = match.end()
    nxt = re.search(r"^(## B\d{2} — |# Phase |## Changes from version 1\.0)", plan[start:], re.M)
    sections[match.group(1)] = plan[start:start + (nxt.start() if nxt else len(plan) - start)]

FIELDS = ["Phase.", "Objective.", "Features.", "Prerequisites.", "Modules and files.",
          "Database changes.", "API endpoints.", "Frontend screens.", "Business logic.",
          "Required tests.", "Acceptance criteria.", "Definition of Done."]
lacking = {b: [f for f in FIELDS if f"**{f}**" not in t] for b, t in sections.items()}
lacking = {b: v for b, v in lacking.items() if v}
check("every block has all twelve fields (objective … definition of done)", not lacking, lacking)
few = [b for b, t in sections.items()
       if len(re.findall(r"^\d+\.\s", t.split("**Acceptance criteria.**")[-1].split("**Definition of Done.**")[0], re.M)) < 2]
check("every block has at least two numbered acceptance criteria", not few, few)
stale = [b for b, t in sections.items()
         if any(re.search(r"existing (Guestit )?backend|backend discovery|compatibility.review", p, re.I)
                and not re.search(r"version 1\.0|no longer", p) for p in paragraphs(t))]
check("no block assumes an existing Guestit backend", not stale, stale)
check("block B01 sets up the new platform", "Platform setup" in dict(heads)["B01"], dict(heads)["B01"])
check("no version 1.0 STOP gates or round-approval lines remain in the plan",
      "**STOP.**" not in plan and "MERGE AND RELEASE NEXT ROUND" not in plan)

table = dict(re.findall(r"^\| (B\d{2}) \| [^|]+ \| \d \| ([^|]+) \|$", plan, re.M))
deps = {b: re.findall(r"B\d{2}", d) for b, d in table.items()}
check("the dependency table covers all 37 blocks", len(deps) == 37, len(deps))
unknown = {b: [d for d in ds if d not in deps] for b, ds in deps.items() if any(d not in deps for d in ds)}
check("dependencies refer to existing blocks", not unknown, unknown)


def cyclic(graph):
    colour = {}

    def visit(node):
        colour[node] = 1
        for nxt_node in graph.get(node, []):
            if colour.get(nxt_node) == 1 or (colour.get(nxt_node, 0) == 0 and visit(nxt_node)):
                return True
        colour[node] = 2
        return False

    return any(visit(n) for n in graph if colour.get(n, 0) == 0)


check("the dependency graph is acyclic", not cyclic(deps))
position = {b: i for i, b in enumerate(ids)}
late = {b: [d for d in ds if position.get(d, -1) > position[b]] for b, ds in deps.items()}
late = {b: v for b, v in late.items() if v}
check("the execution order runs every prerequisite first", not late, late)
phase_rows = re.findall(r"^\| (\d) — [^|]+ \| ([^|]+) \|", plan, re.M)
phase_order = [b for _, row in phase_rows for b in re.findall(r"B\d{2}", row)]
check("the phase table lists the blocks in the same order as the plan", phase_order == ids,
      [x for x in zip(phase_order, ids) if x[0] != x[1]][:3])
named_missing = {}
for b, text in sections.items():
    match = re.search(r"\*\*Prerequisites\.\*\*(.*?)\n\n", text, re.S)
    named = set(re.findall(r"B\d{2}", match.group(1))) if match else set()
    if not set(deps.get(b, [])) <= named:
        named_missing[b] = sorted(set(deps.get(b, [])) - named)
check("each block's prerequisites name every dependency in the table", not named_missing, named_missing)

risk_high = sorted(b for b, t in sections.items() if re.search(r"\*\*Risk\.\*\* high", t))
listed = re.search(r"\*\*High-risk blocks\*\*.*?\):(.*?)and any block", plan, re.S)
listed_ids = sorted(set(re.findall(r"B\d{2}", listed.group(1)))) if listed else []
check("the high-risk list matches the blocks marked high risk", risk_high == listed_ids,
      {"marked": risk_high, "listed": listed_ids})
for n, block in [(1, "B16"), (2, "B15"), (3, "B28"), (4, "B25"), (5, "B26")]:
    check(f"human review #{n} closes block {block}", f"human review #{n}" in sections[block].lower())

# ---------------------------------------------------------------- 3. features
inventory = read("docs/product/FEATURE-INVENTORY.md")
feature_ids = set(re.findall(r"^### ([A-Z]+-\d{3})\b", inventory, re.M))
v2 = inventory.split("## Features added in v2.0", 1)[1]
for cell in re.findall(r"^\| ([A-Z]+-\d{3}(?:…[A-Z]+-\d{3})?) \|", v2, re.M):
    if "…" in cell:
        a, b = cell.split("…")
        for i in range(int(a[-3:]), int(b[-3:]) + 1):
            feature_ids.add(f"{a.split('-')[0]}-{i:03d}")
    else:
        feature_ids.add(cell)
check("the inventory holds at least 140 feature ids", len(feature_ids) >= 140, len(feature_ids))


def expand(text):
    found = set()
    for a, b in re.findall(r"([A-Z]+-\d{3})\s+to\s+([A-Z]+-\d{3})", text):
        for i in range(int(a[-3:]), int(b[-3:]) + 1):
            found.add(f"{a.split('-')[0]}-{i:03d}")
    found |= set(re.findall(r"\b([A-Z]{2,6}-\d{3})\b", re.sub(r"[A-Z]+-\d{3}\s+to\s+[A-Z]+-\d{3}", "", text)))
    return found


plan_map = {}
for b, text in sections.items():
    match = re.search(r"\*\*Features\.\*\*(.*?)\n\n", text, re.S)
    for fid in expand(match.group(1) if match else ""):
        plan_map.setdefault(fid, set()).add(b)
invented = sorted(set(plan_map) - feature_ids)
check("blocks name only feature ids that exist in the inventory", not invented, invented)
NOT_BUILT = {"HQ-008", "POS-002", "GGL-002", "GGL-003", "AIMIG-014", "IMPORT-010"}
orphans = sorted(f for f in feature_ids - NOT_BUILT if f not in plan_map)
check("every feature to build in V1 has a block (development path)", not orphans, orphans)
check("features that are not built are not assigned to a block", not (NOT_BUILT & set(plan_map)),
      sorted(NOT_BUILT & set(plan_map)))
matrix = read("docs/product/FEATURE-MATRIX.md")
drift = []
for line in matrix.splitlines():
    match = re.match(r"^\| ([A-Z]+)-(\d{3})(?:\.\.(\d{3}))? \|", line)
    if not match:
        continue
    prefix, first, last = match.group(1), int(match.group(2)), int(match.group(3) or match.group(2))
    expected = set()
    for i in range(first, last + 1):
        expected |= plan_map.get(f"{prefix}-{i:03d}", set())
    cell = line.rstrip(" |").split("|")[-1]
    if set(re.findall(r"B\d{2}", re.sub(r"decisions? B\d{1,2}", "", cell))) != expected:
        drift.append((f"{prefix}-{first:03d}", cell.strip(), sorted(expected)))
check("the feature matrix's block column matches the build plan", not drift, drift[:4])


def covered(fid, text):
    if re.search(rf"\b{fid}\b", text):
        return True
    prefix, number = fid.rsplit("-", 1)
    n = int(number)
    ranges = re.findall(rf"{prefix}-(\d{{3}})(?:\.\.|\s+to\s+{prefix}-|…{prefix}-)(\d{{3}})", text)
    pairs = re.findall(rf"{prefix}-(\d{{3}}), {prefix}-(\d{{3}})", text)
    return any(int(a) <= n <= int(b) for a, b in ranges) or any(n in (int(a), int(b)) for a, b in pairs)


trace = read("docs/implementation/TRACEABILITY-MATRIX.md")
gaps = sorted(f for f in feature_ids if not covered(f, matrix))
check("every feature appears in the feature matrix", not gaps, gaps[:8])
gaps = sorted(f for f in feature_ids - NOT_BUILT if not covered(f, trace))
check("every V1 feature has an acceptance criterion in the traceability matrix", not gaps, gaps[:8])
implemented = []
for path in markdown_files():
    text = read(path)
    for pattern in (r"\*\*Status:?\*\*:?\s*(Implemented|Verified)\b", r"\|\s*(Implemented|Verified)\s*\|",
                    r"Status:\s*`?(IMPLEMENTED|VERIFIED)`?"):
        if re.search(pattern, text) and path not in ("CLAUDE.md",):
            implemented.append(path)
check("no feature or block is marked implemented or verified", not implemented, implemented)
status = read("DEVELOPMENT-STATUS.md")
rows = re.findall(r"^\| (B\d{2}) \| [^|]+ \| ([^|]+) \|", status, re.M)
check("DEVELOPMENT-STATUS lists all 37 blocks", sorted(b for b, _ in rows) == sorted(ids), len(rows))
# From block B01 on, blocks move through the documented status values only
# (DEVELOPMENT-STATUS.md § Blocks); "Merged" is set in the merged pull request.
BLOCK_STATUSES = ("Not started", "In progress", "In review", "Merged", "Blocked")
check("DEVELOPMENT-STATUS uses only the documented block statuses",
      all(s.strip() in BLOCK_STATUSES for _, s in rows), [r for r in rows if r[1].strip() not in BLOCK_STATUSES][:3])

# ---------------------------------------------------------------- 4. decisions
master = read("GUESTIT-IMPLEMENTATION-MASTER.md")
check("the master lists decisions B1–B22 and T1–T17",
      all(f"### B{i} —" in master for i in range(1, 23)) and all(f"### T{i} —" in master for i in range(1, 18)))
register = read("docs/decisions/DECISION-REGISTER.md")
STATUSES = ("UNRESOLVED", "PENDING VERIFICATION", "PENDING LEGAL REVIEW", "PENDING INPUT",
            "PENDING CONFIRMATION", "DEFERRED", "SOURCE-REVIEWED", "RESOLVED", "PENDING")
items = dict(re.findall(r"^\| (DR-\d{2}) \| ([A-Z -]+?) \|", register, re.M))
check("the register holds DR-01 to DR-26", all(f"DR-{i:02d}" in items for i in range(1, 27)), sorted(items)[-1:] )
bad_status = {k: v for k, v in items.items() if not v.strip().startswith(STATUSES)}
check("every register item has a known status", not bad_status, bad_status)
applied = re.findall(r"^\| ([BT]\d{1,2}) \|", register.split("## 2.")[0], re.M)
check("the register shows where each of the 39 decisions is applied",
      sorted(set(applied)) == sorted({f"B{i}" for i in range(1, 23)} | {f"T{i}" for i in range(1, 18)}), len(set(applied)))

ambiguous = []
for path in markdown_files(include_history=False):
    if path in ("GUESTIT-IMPLEMENTATION-MASTER.md",):
        continue
    for para in paragraphs(without_code(read(path))):
        if para.startswith("|") or re.match(r"^#{1,6} B\d{2} — ", para):
            continue
        for match in re.finditer(r"\bB(1\d|2[0-2])\b", para):
            before = para[max(0, match.start() - 60):match.start()].lower()
            if not re.search(r"decisions?\b|blocks?\b|review #", before):
                ambiguous.append((path, para[max(0, match.start() - 30):match.end() + 10]))
check("decision numbers (B1–B22) and block numbers (B01–B37) are never ambiguous in prose",
      not ambiguous, ambiguous[:5])

dotnet = []
for path in markdown_files(include_history=False):
    for para in paragraphs(read(path)):
        if ".NET" in para and not re.search(r"third[- ]party|external|provider|not (our|the) backend|isolated", para, re.I):
            dotnet.append((path, para[:90]))
check("the .NET system appears only as a third-party, external source", not dotnet, dotnet[:4])
check("ADR 0014 fixes Node.js/NestJS, PostgreSQL, Kysely and dbmate",
      all(x in read("docs/adr/0014-technology-stack.md") for x in ("NestJS", "PostgreSQL", "Kysely", "dbmate", "React")))
passwordless = []
email_code_amendment = (
    "DR-119" in read("GUESTIT-IMPLEMENTATION-MASTER.md")
    and "DR-119" in read("docs/decisions/DECISION-REGISTER.md")
    and exists("docs/features/FEAT-012-book-passwordless-login/FEATURE-PROMPT.md")
)
email_code_docs = {
    "GUESTIT-IMPLEMENTATION-MASTER.md", "DEVELOPMENT-STATUS.md",
    "docs/security/AUTHENTICATION.md", "docs/implementation/BOOK-LOGIN-2026-11-23.md",
}
for path in markdown_files(include_history=False):
    if path.startswith("docs/decisions/") or path == "docs/adr/0001-guestit-identity.md":
        continue
    # DR-119 explicitly supersedes the original B1 password-only requirement.
    # Keep the old drift check for unrelated documents and historical features.
    if email_code_amendment and (path in email_code_docs or
            path.startswith("docs/features/FEAT-012-book-passwordless-login/")):
        continue
    for para in paragraphs(read(path)):
        if re.search(r"passwordless|magic link|login code", para, re.I) and not re.search(
                r"superseded|was |obsolete|version 1\.0|v1\.0|replaced|instead of|no longer|simulated|"
                r"demo|not a model|previous|earlier|not chosen", para, re.I):
            passwordless.append((path, para[:90]))
check("email-code sign-in is limited to DR-119 scope or historical/demo descriptions", not passwordless, passwordless[:4])

# ---------------------------------------------------------------- 5. links
FUTURE = (re.compile(r"(^|/)reviews/(B\d\d|REVIEW-\d)"), re.compile(r"PHASE-0-PLAN\.md$"),
          re.compile(r"docs/adr/00(08|11|12)-"), re.compile(r"(^|/)docs/operations/runbooks/"),
          re.compile(r"BXX|REVIEW-<n>|<"))


def is_future(ref):
    return any(p.search(ref) for p in FUTURE)


broken = []
ACTIVE_NAMES = set()
for directory, subdirs, names in os.walk(ROOT):
    subdirs[:] = [d for d in subdirs if d not in {".git", "node_modules", "build", "archive"}]
    ACTIVE_NAMES |= set(names)
for path in markdown_files():
    text = read(path)
    base = os.path.dirname(os.path.join(ROOT, path))
    refs = re.findall(r"\]\(([^)#:\s]+)(?:#[^)]*)?\)", text)
    refs += re.findall(r"`((?:\.\./)*(?:docs|reviews|scripts|prototype|archive|\.github)/[A-Za-z0-9_./-]+\.(?:md|py|yml|html))`", text)
    refs += re.findall(r"`((?:\.\./)+[A-Za-z0-9_./-]+\.md)`", text)
    bare = re.findall(r"`([A-Z][A-Z0-9-]+\.md)`", text)
    for ref in refs:
        if ref.startswith(("http", "mailto")) or is_future(ref):
            continue
        rel = os.path.normpath(os.path.join(base, ref))
        top = os.path.normpath(os.path.join(ROOT, re.sub(r"^(\.\./|\./)+", "", ref)))
        if not (os.path.exists(rel) or os.path.exists(top)):
            broken.append((path, ref))
    for name in bare:  # a bare file name must exist somewhere active (not only in the archive)
        if name not in ACTIVE_NAMES and not is_future(name):
            broken.append((path, name))
check("no broken document references", not broken, broken[:8])

# ---------------------------------------------------------------- 6. working files
claude = " ".join(read("CLAUDE.md").split()).lower()
check("CLAUDE.md: how to start and continue a session",
      "development-status.md" in claude and "start every session" in claude)
check("CLAUDE.md: never merge your own pull request", "never merge your own pull request" in claude)
check("CLAUDE.md: inspect existing code before changing it, no duplicates",
      "inspect before you change" in claude and "exists exactly once" in claude)
check("CLAUDE.md: run tests and report progress", "npm run verify" in claude and "report" in claude)
check("CLAUDE.md: project commands", all(c in claude for c in ("npm ci", "docker compose up -d", "npm run db:up", "npm run dev")))
check("CLAUDE.md: the .NET system is not our backend", "third-party .net system is not our backend" in claude)
final = read("FINAL-HANDOVER.md")
check("FINAL-HANDOVER.md covers its twelve points", len(re.findall(r"^## (\d+)\. ", final, re.M)) == 12)
start = read("START-HERE.md")
check("START-HERE.md gives exact commands",
      all(c in start for c in ("python3 scripts/validate_docs.py", "npm ci", "docker compose up -d", "npm run dev")))
std = read("docs/engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md")
check("the engineering standard records the Reservations exception (decision B21)",
      "Approved project exceptions" in std and "DR-16" in std)
loop = read("docs/engineering/REVIEW-LOOP.md")
check("review process: five human reviews, high-risk approval, optional automated review",
      "HUMAN-REVIEWS.md" in loop and "High-risk blocks" in loop and "not required" in loop)
check("the five human reviews are defined", len(re.findall(r"^\| \*\*#\d", read("docs/engineering/HUMAN-REVIEWS.md"), re.M)) == 5)
guide = read("CODEX-REVIEW-GUIDE.md")
check("the automated review guide marks the review optional and PASS as not merging",
      "optional" in guide.lower() and "does **not** merge" in guide)
check("ADR index lists every ADR", all(f[:4] in read("docs/adr/README.md")
                                       for f in os.listdir(os.path.join(ROOT, "docs/adr")) if re.match(r"\d{4}-", f)))
bad_adr = [f for f in os.listdir(os.path.join(ROOT, "docs/adr")) if re.match(r"\d{4}-", f)
           and not all(x in read("docs/adr/" + f) for x in ("## Context", "## Decision", "## Consequences", "Status:"))]
check("every ADR has context, decision, consequences and a status", not bad_adr, bad_adr)
rules = len(re.findall(r"^\| \d+ \|", read("docs/architecture/ARCHITECTURE-CONSTITUTION.md"), re.M))
check("the architecture constitution has its testable rules", rules >= 14, rules)

# Suite activation (docs/testing/TEST-STRATEGY.md § Suite activation): every CI
# suite has an activating block, and no suite activates later than the first
# block (in build order, scripts/select_suites.py) whose CI run selects it.
if os.path.exists(os.path.join(ROOT, "scripts/test-suite-activation.json")):
    import ast
    activation = json.loads(read("scripts/test-suite-activation.json")).get("suites", {})
    ci_suites = ["unit", "integration", "contract", "concurrency", "security", "tenant-isolation",
                 "migration", "e2e", "performance"]
    check("every CI suite has an activating block from B01 to B37",
          sorted(activation) == sorted(ci_suites)
          and all(v.get("activatedBy") in ids for v in activation.values()), sorted(activation))
    tree = ast.parse(read("scripts/select_suites.py"))
    per_block = next(ast.literal_eval(n.value) for n in tree.body
                     if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "PER_BLOCK")
    order = list(per_block)
    late = []
    for suite, entry in activation.items():
        selecting = [b for b in order if suite in per_block[b]]
        block = entry.get("activatedBy")
        if suite == "unit":
            late += [] if block == "B01" else [(suite, block, "B01")]
        elif selecting and (block not in order or order.index(block) > order.index(selecting[0])):
            late.append((suite, block, selecting[0]))
    check("no suite activates after the first block whose CI selects it", not late, late)

# ---------------------------------------------------------------- 7. hygiene
todo = [(p, m) for p in markdown_files() for m in re.findall(r"\b(TODO|TBD|FIXME)\b", read(p))]
check("no stray TODO, TBD or FIXME markers", not todo, todo[:5])
empty = []
for directory, subdirs, names in os.walk(ROOT):
    subdirs[:] = [d for d in subdirs if d not in {".git", "node_modules"}]
    empty += [os.path.relpath(os.path.join(directory, n), ROOT) for n in names
              if os.path.getsize(os.path.join(directory, n)) == 0]
check("no empty files", not empty, empty[:5])
DUTCH = re.compile(r"\b(de|het|een|wordt|niet|voor|van|naar|zonder|altijd|nooit|geen|bouwblok|reservering)\b")
prose = {p: without_code(read(p)) for p in markdown_files()}
dutch = [p for p, t in prose.items() if len(DUTCH.findall(t)) > 5 and p != "prototype/README-EN.md"]
check("documentation is in English", not dutch, dutch[:5])
# Block B26 (human review #4 finding 4): the local template names every documented variable.
_config = read("docs/operations/DEPLOYMENT-AND-OPERATIONS.md").split("## Configuration and environment variables")[1]
_config = _config.split("\n## ")[0]
_documented = {name for line in _config.splitlines() if line.startswith("| `")
               for name in re.findall(r"`([A-Z][A-Z0-9_]+)`", line.split("|")[1])}
_template = set(re.findall(r"^#?\s*([A-Z][A-Z0-9_]+)=", read(".env.example"), re.M))
check(".env.example lists every variable of the operations guide", _documented <= _template,
      sorted(_documented - _template))
# Block B26 (register DR-109): the alerts page names every alert rule; every runbook a rule names exists.
_rules_src = read("packages/observability/src/alert-rules.ts")
_rule_ids = set(re.findall(r"^\s+id: '([a-z-]+)',", _rules_src, re.M))
_alerts_doc = read("docs/operations/ALERTS.md")
_listed = set(re.findall(r"^\| `([a-z-]+)` \|", _alerts_doc, re.M))
check("ALERTS.md lists exactly the alert rules of alert-rules.ts", bool(_rule_ids) and _rule_ids == _listed,
      sorted(_rule_ids ^ _listed))
_runbooks = set(re.findall(r"runbook: '([a-z-]+\.md)'", _rules_src))
_missing_runbooks = sorted(r for r in _runbooks if not os.path.exists(os.path.join(ROOT, "docs/operations/runbooks", r)))
check("every runbook an alert rule names exists", bool(_runbooks) and not _missing_runbooks, _missing_runbooks)
workflow_files = [os.path.join(".github/workflows", f) for f in os.listdir(os.path.join(ROOT, ".github/workflows"))]
dutch_yml = [p for p in workflow_files if len(DUTCH.findall(read(p))) > 2]
check("workflows are in English", not dutch_yml, dutch_yml)
scripts = [os.path.join("scripts", f) for f in os.listdir(os.path.join(ROOT, "scripts")) if f.endswith(".py")]
dutch_py = [p for p in scripts
            if len(DUTCH.findall("\n".join(l for l in read(p).splitlines() if "DUTCH = re.compile" not in l))) > 3]
check("scripts are in English", not dutch_py, dutch_py)
try:
    lint = subprocess.run([sys.executable, "-m", "pyflakes", *[os.path.join(ROOT, s) for s in scripts]],
                          capture_output=True, text=True)
    if "No module named pyflakes" in lint.stderr:
        skip("scripts pass pyflakes (no undefined names)", "pyflakes not installed")
    else:
        check("scripts pass pyflakes (no undefined names)", lint.returncode == 0, lint.stdout.strip()[:300])
except OSError as exc:
    skip("scripts pass pyflakes (no undefined names)", str(exc))

# ---------------------------------------------------------------- 8. website
try:
    sys.path.insert(0, os.path.join(ROOT, "scripts"))
    import build_docs_site  # noqa: E402
    site = read("index.html")
    digest = build_docs_site.source_digest()
    check("the documentation website is up to date with the documents",
          f'data-source-digest="{digest}"' in site, "run: python3 scripts/build_docs_site.py")
    missing_pages = [p for p in build_docs_site.page_list() if f'data-path="{p}"' not in site]
    check("the website contains every documentation page", not missing_pages, missing_pages[:5])
except Exception as exc:  # the site generator is part of the package; report, do not crash
    check("the documentation website can be checked", False, exc)

# ---------------------------------------------------------------- report
report = {"tool": "validate_docs.py", "version": "2.0",
          "timestamp": datetime.datetime.now().isoformat(timespec="seconds"),
          "pass": counts["PASS"], "fail": counts["FAIL"], "skip": counts["SKIP"], "checks": RESULTS}
build = os.path.join(ROOT, "build")
os.makedirs(build, exist_ok=True)
with open(os.path.join(build, "validation-report.json"), "w", encoding="utf-8") as handle:
    json.dump(report, handle, indent=1, ensure_ascii=False)
if "--junit" in sys.argv:
    def esc(value):
        return value.replace("&", "&amp;").replace("<", "&lt;").replace('"', "&quot;")
    lines = ['<?xml version="1.0" encoding="UTF-8"?>',
             f'<testsuite name="documentation-validation" tests="{len(RESULTS)}" '
             f'failures="{counts["FAIL"]}" skipped="{counts["SKIP"]}">']
    for r in RESULTS:
        if r["status"] == "PASS":
            lines.append(f'  <testcase name="{esc(r["check"])}"/>')
        elif r["status"] == "SKIP":
            lines.append(f'  <testcase name="{esc(r["check"])}"><skipped message="{esc(r["detail"])}"/></testcase>')
        else:
            lines.append(f'  <testcase name="{esc(r["check"])}"><failure message="{esc(r["detail"])[:400]}"/></testcase>')
    lines.append("</testsuite>")
    with open(os.path.join(build, "validation-report.xml"), "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")

print(f"\nTOTAL {counts['PASS']} PASS, {counts['FAIL']} FAIL, {counts['SKIP']} SKIP")
print("report: build/validation-report.json")
sys.exit(1 if counts["FAIL"] else 0)
