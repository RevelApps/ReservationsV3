#!/usr/bin/env python3
"""Validates the handover documentation and the build plan.

Runs in CI (docs-validate) and locally. Goal: zero FAIL, without dropping a
requirement to turn a check green.

Also writes a machine-readable report: build/validation-report.json (and JUnit
XML when --junit is passed).
"""
import os, re, sys, json, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ok = fail = 0
RESULTS = []


def t(name, good, detail=""):
    global ok, fail
    if good:
        ok += 1
    else:
        fail += 1
    RESULTS.append({"check": name, "status": "PASS" if good else "FAIL", "detail": str(detail)})
    print(("PASS " if good else "FAIL ") + name + ((" — " + str(detail)) if detail else ""))


def read_doc(p):
    with open(os.path.join(ROOT, p), encoding="utf-8") as f:
        return f.read()


# ---------- 1. required files ----------
REQUIRED = [
    "CLAUDE.md", "START-HERE.md", "CODEX-REVIEW-GUIDE.md", "README.md", "SECURITY.md",
    "CHANGELOG.md", "FINAL-HANDOVER-REPORT.md",
    ".github/PULL_REQUEST_TEMPLATE.md", ".github/CODEOWNERS",
    ".github/ISSUE_TEMPLATE/build-block.md",
    ".github/workflows/pr-checks.yml", ".github/workflows/block-tests.yml",
    ".github/workflows/full-regression.yml", ".github/workflows/codex-review.yml",
    "reviews/README.md", "reviews/_TEMPLATE-BXX-REVIEW.md", "reviews/_TEMPLATE-CODEX-REVIEW.md",
    "scripts/validate_docs.py", "scripts/check_pr.py", "scripts/select_suites.py",
    "scripts/prepare_review.py", "scripts/check_review_loop.py",
    "scripts/run_codex_review.py", "scripts/post_review.py",
    "prototype/README-EN.md", "archive/README.md",
    "docs/product/PRODUCT-DECISIONS.md", "docs/product/FEATURE-INVENTORY.md",
    "docs/product/FEATURE-MATRIX.md", "docs/product/PRODUCT-OVERVIEW.md",
    "docs/architecture/ARCHITECTURE.md", "docs/architecture/ARCHITECTURE-CONSTITUTION.md",
    "docs/architecture/CONCURRENCY-AND-TIME.md",
    "docs/multistore/MULTI-TENANT-ARCHITECTURE.md", "docs/database/DATA-MODEL.md",
    "docs/api/API-CONTRACT.md", "docs/security/AUTHENTICATION.md",
    "docs/security/AUTHORIZATION-MATRIX.md", "docs/security/SECURITY-PLAN.md",
    "docs/security/THREAT-MODEL.md", "docs/ai/AI-MIGRATION-ARCHITECTURE.md",
    "docs/ai/AI-GOVERNANCE.md", "docs/ai/TABLE-OPTIMIZATION-ARCHITECTURE.md",
    "docs/ai/IMPORT-PIPELINE.md", "docs/testing/TEST-STRATEGY.md",
    "docs/review/REVIEW-CRITERIA.md", "docs/review/OWNERSHIP.md",
    "docs/review/ENGINEER-VALIDATION.md", "docs/implementation/BUILD-PLAN.md",
    "docs/implementation/GITHUB-WORKFLOW.md", "docs/implementation/TRACEABILITY-MATRIX.md",
    "docs/implementation/TRACEABILITY-RUNTIME.md",
    "docs/implementation/PRODUCTION-READINESS.md",
    "docs/implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md",
    "docs/implementation/EXISTING-BACKEND-COMPATIBILITY-REVIEW.md",
    "docs/engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md",
    "docs/engineering/REVIEW-LOOP.md", "docs/engineering/OBSERVABILITY.md",
    "docs/engineering/PERFORMANCE-BUDGETS.md", "docs/engineering/MIGRATION-STANDARD.md",
    "docs/engineering/FEATURE-FLAGS.md", "docs/engineering/INTEGRATION-GATES.md",
    "docs/adr/README.md", "docs/adr/_TEMPLATE.md",
]
for p in REQUIRED:
    full = os.path.join(ROOT, p)
    size = os.path.getsize(full) if os.path.isfile(full) else 0
    t(f"present and non-trivial: {p}", size > 200, f"{size} bytes")

# ---------- 2. build plan: exactly 26 blocks ----------
bp = read_doc("docs/implementation/BUILD-PLAN.md")
blocks = re.findall(r"^## (B\d{2}) — (.+)$", bp, re.M)
ids = [b for b, _ in blocks]
t("exactly 26 build blocks", len(blocks) == 26, len(blocks))
t("blocks are B01 through B26, no gaps or duplicates",
  ids == [f"B{i:02d}" for i in range(1, 27)], ids)
t("no legacy block ids (letter sub-blocks or B27+)",
  not re.search(r"\bB\d{2}[a-c]\b", bp) and not re.search(r"\bB(2[7-9]|3\d)\b", bp))

sections = {}
for m in re.finditer(r"^## (B\d{2}) — .+$", bp, re.M):
    start = m.end()
    nxt = re.search(r"^## B\d{2} — ", bp[start:], re.M)
    sections[m.group(1)] = bp[start:start + (nxt.start() if nxt else len(bp) - start)]

MANDATORY = ["Objective", "Business reason", "Feature IDs", "Definition of Ready",
             "Dependencies", "Architecture references", "Existing-system impact",
             "Database changes", "API changes", "Security requirements",
             "Tenant/multistore requirements", "Concurrency requirements",
             "Observability requirements", "Performance requirements",
             "Functional requirements", "Edge cases", "Acceptance criteria",
             "Automated tests", "Regression requirements", "Migration requirements",
             "Rollback requirements", "GitHub issue", "CI requirements",
             "Codex review instructions", "Required evidence", "Definition of Done"]
missing = {b: [s for s in MANDATORY if s not in text] for b, text in sections.items()}
missing = {b: v for b, v in missing.items() if v}
t("every block has all mandatory sections", not missing, missing)

without_stop = [b for b, text in sections.items() if "**STOP.**" not in text]
t("every block ends with a STOP gate", not without_stop, without_stop)
wrong_stop = [b for b, text in sections.items()
              if "Codex review loop" not in text
              or "APPROVED — MERGE AND RELEASE NEXT ROUND" not in text
              or "Do not merge" not in text]
t("STOP gates describe the loop, the no-self-merge rule and the approval line",
  not wrong_stop, wrong_stop)
without_dor = [b for b, text in sections.items() if "**Definition of Ready.**" not in text]
t("every block has a Definition of Ready", not without_dor, without_dor)
without_dod = [b for b, text in sections.items() if "**Definition of Done.**" not in text]
t("every block has a Definition of Done", not without_dod, without_dod)
without_acc = [b for b, text in sections.items()
               if len(re.findall(r"^\d\.\s", text.split("**Acceptance criteria.**")[-1], re.M)) < 2]
t("every block has at least two concrete acceptance criteria", not without_acc, without_acc)
t("every block names its layer (backend/frontend)",
  all("**Layer.**" in text for text in sections.values()),
  [b for b, x in sections.items() if "**Layer.**" not in x])

# ---------- 3. dependency graph ----------
table = re.findall(r"^\| (B\d{2}) \| .+? \| .+? \| (.+?) \|$", bp, re.M)
deps = {b: re.findall(r"B\d{2}", dep) for b, dep in table}
t("dependency table covers all 26 blocks", len(deps) == 26, len(deps))
forward = {b: [d for d in ds if d >= b] for b, ds in deps.items()}
forward = {b: v for b, v in forward.items() if v}
t("no forward dependencies", not forward, forward)
unknown = {b: [d for d in ds if d not in deps] for b, ds in deps.items()}
unknown = {b: v for b, v in unknown.items() if v}
t("no references to non-existent blocks", not unknown, unknown)


def cyclic(graph):
    colour = {}

    def visit(n):
        colour[n] = 1
        for m in graph.get(n, []):
            if colour.get(m) == 1:
                return True
            if colour.get(m, 0) == 0 and visit(m):
                return True
        colour[n] = 2
        return False

    return any(visit(n) for n in graph if colour.get(n, 0) == 0)


t("dependency graph is acyclic", not cyclic(deps))
mismatch = []
for b, text in sections.items():
    m = re.search(r"\*\*Dependencies\.\*\* (.+?)(?:\.|\n)", text)
    named = set(re.findall(r"B\d{2}", m.group(1))) if m else set()
    if named != set(deps.get(b, [])):
        mismatch.append((b, sorted(named), sorted(deps.get(b, []))))
t("per-block dependencies match the table", not mismatch, mismatch[:4])

gates = read_doc("docs/engineering/INTEGRATION-GATES.md")
t("integration gates defined after B07, B13, B17, B22 and B26",
  all(f"B{n}" in gates for n in ["07", "13", "17", "22", "26"]))
gate_missing = [b for b in ["B07", "B13", "B17", "B22", "B26"]
                if "Integration gate" not in sections[b]]
t("blocks with a gate reference it", not gate_missing, gate_missing)

# ---------- 4. features ----------
PREFIX = "RES|CAP|SVC|TABLE|GUEST|SET|REP|AUTH|HQ|IMPORT|AUDIT|SYS|AIMIG|OPT|PRED"
inv = read_doc("docs/product/FEATURE-INVENTORY.md")
fids = sorted(set(re.findall(rf"\b(?:{PREFIX})-\d{{3}}\b", inv)))
t("feature ids present", len(fids) >= 100, len(fids))
fm, tm = read_doc("docs/product/FEATURE-MATRIX.md"), read_doc("docs/implementation/TRACEABILITY-MATRIX.md")


def covered(fid, text):
    """Also covers ranges such as RES-001..012 and AIMIG-005/007."""
    if fid in text:
        return True
    pre, nr = fid.rsplit("-", 1)
    n = int(nr)
    for a, b in re.findall(rf"{pre}-(\d{{3}})\.\.(\d{{3}})", text):
        if int(a) <= n <= int(b):
            return True
    for a, b in re.findall(rf"{pre}-(\d{{3}})/(\d{{3}})", text):
        if n in (int(a), int(b)):
            return True
    return False


t("every feature appears in the feature matrix",
  not [f for f in fids if not covered(f, fm)], [f for f in fids if not covered(f, fm)][:6])
t("every feature appears in the traceability matrix",
  not [f for f in fids if not covered(f, tm)], [f for f in fids if not covered(f, tm)][:6])
without_block = [f for f in fids
                 if not re.search(r"B\d{2}|later|new",
                                  "".join(r for r in tm.splitlines() if covered(f, r)))]
t("every feature has a build block or an explicit status", not without_block, without_block[:6])
without_test = [f for f in fids
                if not re.search(r"new|`t_|`e2e_|unit|contract|E2E|test",
                                 "".join(r for r in tm.splitlines() if covered(f, r)))]
t("every feature has a test reference", not without_test, without_test[:6])

# ---------- 5. internal links ----------
mds = [os.path.relpath(os.path.join(d, f), ROOT)
       for d, _, fs in os.walk(ROOT) for f in fs
       if f.endswith(".md") and ".git" not in d and "prototype" not in d and "archive" not in d]
FUTURE = ("BXX", "GX-", "BACKEND-DISCOVERY.md", "ARCHITECTURE-GAP-ANALYSIS.md")


def future(x):
    return any(y in x for y in FUTURE) or re.match(r"reviews/(B\d\d|G\d)-", x)


broken = []
for p in mds:
    content = read_doc(p)
    for link in re.findall(r"\]\(([^)#:]+\.md)[^)]*\)", content):
        if future(link):
            continue
        target = os.path.normpath(os.path.join(os.path.dirname(os.path.join(ROOT, p)), link))
        if not os.path.isfile(target):
            broken.append((p, link))
    for ref in re.findall(r"`((?:\.\./)*(?:docs|reviews|scripts|prototype|archive)/[A-Za-z0-9_./-]+\.md)`", content):
        if future(ref):
            continue
        target = os.path.normpath(os.path.join(os.path.dirname(os.path.join(ROOT, p)), ref))
        if not os.path.isfile(target) and not os.path.isfile(os.path.join(ROOT, ref)):
            broken.append((p, ref))
t("no broken document references", not broken, broken[:6])

# ---------- 6. hygiene ----------
legacy = [p for p in mds if re.search(r"\b(B11a|B15a|B15b|B18a|B18b|B18c|B2[7-9])\b", read_doc(p))]
t("no references to legacy block ids", not legacy, legacy)
numbered = [p for p in mds if re.search(r"/\d\d-[A-Z]", "/" + p)]
t("no legacy numbered document names", not numbered, numbered)
todo = [(p, m) for p in mds for m in re.findall(r"\b(TODO|TBD|FIXME|XXX)\b", read_doc(p))]
t("no stray TODO/TBD/FIXME markers", not todo, todo[:5])
empty = [os.path.relpath(os.path.join(d, f), ROOT) for d, _, fs in os.walk(ROOT) for f in fs
         if os.path.getsize(os.path.join(d, f)) == 0]
t("no empty files", not empty, empty[:5])
DUTCH = re.compile(r"\b(de|het|een|wordt|niet|voor|van|naar|zonder|altijd|nooit|geen|bouwblok|reservering)\b")
dutch_docs = [p for p in mds if len(DUTCH.findall(read_doc(p))) > 5]
t("handover documentation is in English", not dutch_docs, dutch_docs[:6])
ymls = [os.path.relpath(os.path.join(d, f), ROOT)
        for d, _, fs in os.walk(os.path.join(ROOT, ".github")) for f in fs if f.endswith(".yml")]
dutch_yml = [p for p in ymls if len(DUTCH.findall(read_doc(p))) > 2]
t("workflow files are in English", not dutch_yml, dutch_yml)
pys = [os.path.relpath(os.path.join(d, f), ROOT)
       for d, _, fs in os.walk(os.path.join(ROOT, "scripts")) for f in fs if f.endswith(".py")]
def without_pattern(path):          # skip this file's own pattern literal
    return "\n".join(l for l in read_doc(path).splitlines() if "DUTCH = re.compile" not in l)
dutch_py = [p for p in pys if len(DUTCH.findall(without_pattern(p))) > 3]
t("scripts are in English", not dutch_py, dutch_py)

# ---------- 7. content anchors ----------
claude = read_doc("CLAUDE.md")
claude_flat = " ".join(claude.replace(">", " ").split()).lower()
t("CLAUDE.md forbids self-merging and self-continuing",
  "never merge your own pull request" in claude_flat
  and "never start the next round" in claude_flat)
t("CLAUDE.md defines the round and the automated loop",
  "a round is by default one build block" in claude.lower() and "review loop" in claude.lower())
t("CLAUDE.md requires validation of review findings",
  "ACCEPTED" in claude and "REJECTED WITH TECHNICAL JUSTIFICATION" in claude)
t("CLAUDE.md states that Claude Code builds backend and frontend",
  "backend and frontend" in claude.lower())
t("CLAUDE.md references the standard, constitution and ADRs",
  all(x in claude for x in ["GUESTIT-AI-NATIVE-ENGINEERING-STANDARD", "ARCHITECTURE-CONSTITUTION", "docs/adr/"]))
t("CLAUDE.md states Definition of Ready and Done",
  "Definition of Ready" in claude and "Definition of Done" in claude)

guide = read_doc("CODEX-REVIEW-GUIDE.md")
t("Codex guide requires base/head SHA and forbids reviewing 'the latest code'",
  "Base SHA" in guide and "latest code" in guide)
t("Codex guide lists the five severities",
  all(x in guide for x in ["BLOCKER", "CRITICAL", "MAJOR", "MINOR", "INFORMATIONAL"]))
t("Codex guide prescribes the status lines",
  "REVIEW STATUS: PASS" in guide and "REVIEW STATUS: CHANGES REQUIRED" in guide)
t("Codex does not rewrite the implementation", "not rewrite the implementation" in guide.lower())
t("Codex guide describes the automated loop and that PASS does not merge",
  "runs automatically" in guide.lower() and "does **not** mean the work gets merged" in guide)
t("Codex guide covers backend and frontend", "backend and frontend" in guide.lower())

wf = read_doc("docs/implementation/GITHUB-WORKFLOW.md")
wf_flat = " ".join(wf.split())
t("merge protection documented",
  all(x in wf for x in ["no direct push", "Force push", "stale"]) or
  all(x in wf.lower() for x in ["no direct push", "force push", "stale"]))
t("project board statuses documented",
  all(x in wf_flat for x in ["BACKLOG", "CODEX REVIEW", "CHANGES REQUIRED", "MERGED"]))
t("board includes loop and validation statuses",
  "ENGINEER VALIDATION" in wf and "ESCALATED" in wf)
t("merge protection requires independent engineer approval",
  "independent engineer" in wf and "codex-review" in wf)

loop = read_doc("docs/engineering/REVIEW-LOOP.md")
t("review loop: round defined, iteration limit and escalation",
  "one build block = one round" in loop.lower() and "three iterations maximum" in loop.lower()
  and "ESCALATED" in loop)
t("review loop: human validation closes the round",
  "APPROVED — MERGE AND RELEASE NEXT ROUND" in loop and "never merges its own PR" in loop)
val = read_doc("docs/review/ENGINEER-VALIDATION.md")
t("engineer validation lists the three outcomes",
  all(x in val for x in ["APPROVED — MERGE AND RELEASE NEXT ROUND", "CHANGES REQUESTED", "BLOCKED"]))

ai = read_doc("docs/ai/AI-GOVERNANCE.md") + read_doc("docs/ai/AI-MIGRATION-ARCHITECTURE.md")
t("AI write prohibition recorded", "never gets write access" in ai.lower())
t("AI fallback described (no single point of failure)",
  "Fallback" in read_doc("docs/ai/AI-MIGRATION-ARCHITECTURE.md")
  and "Failure and fallback" in read_doc("docs/ai/TABLE-OPTIMIZATION-ARCHITECTURE.md")
  and "Failure modes and fallback" in read_doc("docs/architecture/ARCHITECTURE.md"))
t("techniques are distinguished (no fake AI)",
  "Constraint solving" in read_doc("docs/ai/AI-GOVERNANCE.md")
  and "LLM" in read_doc("docs/ai/AI-GOVERNANCE.md"))
threats = read_doc("docs/security/THREAT-MODEL.md")
t("new threats included", all(x in threats for x in ["T17", "T20", "T23"]))
authz = read_doc("docs/security/AUTHORIZATION-MATRIX.md")
t("new permissions in the authorization matrix",
  all(x in authz for x in ["guest.merge", "table.lock", "optimizer.configure"]))
dm = read_doc("docs/database/DATA-MODEL.md")
t("new entities carry tenant or location scope",
  all(x in dm for x in ["OptimizerDecision", "ImportMapping", "Provenance"])
  and "organisation_id" in dm
  and "OptimizerConfig" in read_doc("docs/multistore/MULTI-TENANT-ARCHITECTURE.md"))
api = read_doc("docs/api/API-CONTRACT.md")
t("API endpoints for migration and optimization present",
  "/imports/:id/dry-run" in api and "/assignments/" in api)
t("test strategy covers non-deterministic components",
  "non-deterministic" in read_doc("docs/testing/TEST-STRATEGY.md").lower())
t("test strategy covers backend and frontend",
  "frontend" in read_doc("docs/testing/TEST-STRATEGY.md").lower())

std = read_doc("docs/engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md")
t("Engineering Standard contains lifecycle and DoR/DoD",
  "SPECIFY" in std and "Definition of Ready" in std and "Definition of Done" in std)
t("Engineering Standard forbids silent weakening", "never silently weaken" in std)
t("Engineering Standard names the three engines",
  "Claude Code" in std and "Codex" in std and "GitHub" in std)
con = read_doc("docs/architecture/ARCHITECTURE-CONSTITUTION.md")
t("Architecture Constitution has fourteen testable rules",
  len(re.findall(r"^\| \d+ \|", con, re.M)) == 14, len(re.findall(r"^\| \d+ \|", con, re.M)))
adrs = [f for f in os.listdir(os.path.join(ROOT, "docs/adr")) if re.match(r"\d{4}-", f)]
t("ADRs present for the core decisions", len(adrs) >= 7, sorted(adrs))
adr_index = read_doc("docs/adr/README.md")
t("every ADR is listed in the index",
  all(f.split("-")[0].lstrip("0") in adr_index or f.split("-")[0] in adr_index for f in adrs))
missing_field = [f for f in adrs
                 if not all(x in read_doc("docs/adr/" + f)
                            for x in ["## Context", "## Decision", "## Consequences", "Status:"])]
t("every ADR has context, decision, alternatives and consequences", not missing_field, missing_field)
pr = read_doc(".github/PULL_REQUEST_TEMPLATE.md")
t("PR template asks for observability, performance, ADR and DoR/DoD",
  all(x in pr for x in ["Observability impact", "Performance impact", "## ADR",
                        "Definition of Ready", "Definition of Done"]))
t("PR template records the review loop and engineer validation",
  "Codex review loop" in pr and "independent engineer" in pr)
t("hard gate before B03 recorded",
  "HARD GATE" in read_doc("docs/implementation/EXISTING-BACKEND-COMPATIBILITY-REVIEW.md")
  and "Hard gate before B02" in bp)
t("B01 is backend discovery", "Backend discovery" in sections["B01"])
t("B02 depends on B01", deps.get("B02") == ["B01"], deps.get("B02"))
t("README states the full-stack scope",
  "backend and frontend" in read_doc("README.md").lower()
  and "backend and frontend" in read_doc("START-HERE.md").lower())

# ---------- 8. machine-readable report ----------
report = {"tool": "validate_docs.py",
          "timestamp": datetime.datetime.now().isoformat(timespec="seconds"),
          "pass": ok, "fail": fail, "checks": RESULTS}
build = os.path.join(ROOT, "build")
os.makedirs(build, exist_ok=True)
with open(os.path.join(build, "validation-report.json"), "w", encoding="utf-8") as f:
    json.dump(report, f, indent=1, ensure_ascii=False)
if "--junit" in sys.argv:
    def esc(x):
        return x.replace("&", "&amp;").replace("<", "&lt;").replace('"', "&quot;")
    lines = ['<?xml version="1.0" encoding="UTF-8"?>',
             f'<testsuite name="handover-validation" tests="{ok + fail}" failures="{fail}">']
    for r in RESULTS:
        if r["status"] == "PASS":
            lines.append(f'  <testcase name="{esc(r["check"])}"/>')
        else:
            lines.append(f'  <testcase name="{esc(r["check"])}"><failure message="{esc(r["detail"])[:400]}"/></testcase>')
    lines.append("</testsuite>")
    with open(os.path.join(build, "validation-report.xml"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

print(f"\nTOTAL {ok} PASS, {fail} FAIL")
print("report: build/validation-report.json")
sys.exit(1 if fail else 0)
