#!/usr/bin/env python3
"""Builds the documentation website: one self-contained index.html.

    python3 scripts/build_docs_site.py            # rebuild index.html
    python3 scripts/build_docs_site.py --render   # also (re)render missing diagrams with mmdc

Every Markdown document of the repository is rendered into the page, with a
sidebar, full-text search, status badges, diagrams and working links. The site
works offline from the file system; it is documentation for developers and the
product owner, not the product's frontend.

Standard library only. Mermaid diagrams are pre-rendered to SVG with the Mermaid
CLI (mmdc) and cached in docs/assets/diagrams/; without mmdc a missing diagram
is shown as its source. scripts/validate_docs.py checks that index.html matches
the documents (source digest).
"""
import datetime
import hashlib
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIAGRAMS = os.path.join(ROOT, "docs", "assets", "diagrams")
OUTPUT = os.path.join(ROOT, "index.html")
TITLE = "Guestit Reservations — Documentation"
VERSION = "v2.0 · 2026-11-11"

# ------------------------------------------------------------------ pages

SKIP_DIRS = {".git", "node_modules", "build", "apps", "packages", "db"}


def page_list():
    """Every Markdown document that belongs on the site, repository-relative."""
    pages = []
    for directory, subdirs, names in os.walk(ROOT):
        subdirs[:] = sorted(d for d in subdirs if d not in SKIP_DIRS)
        rel_dir = os.path.relpath(directory, ROOT)
        for name in sorted(names):
            if not name.endswith(".md"):
                continue
            rel = os.path.normpath(os.path.join(rel_dir, name))
            if rel.startswith("prototype/") and rel != "prototype/README-EN.md":
                continue   # the prototype's own documents are Dutch reference material
            if "/reference-demo/" in rel:
                continue   # a handover's prototype (handover-003) is reference material, like prototype/
            if rel.startswith("archive/") and rel != "archive/README.md":
                continue   # superseded material is not part of the active documentation
            pages.append(rel)
    return sorted(pages)


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as handle:
        return handle.read()


def source_digest():
    """Changes whenever a document or this generator changes."""
    digest = hashlib.sha256()
    digest.update(read("scripts/build_docs_site.py").encode("utf-8"))
    for rel in page_list():
        digest.update(rel.encode("utf-8"))
        digest.update(read(rel).encode("utf-8"))
    return digest.hexdigest()[:16]


NAVIGATION = [
    ("Start", [
        ("overview", "Overview"),
        ("START-HERE.md", "Start here"),
        ("FINAL-HANDOVER.md", "Final handover"),
        ("DEVELOPMENT-STATUS.md", "Development status"),
        ("CLAUDE.md", "Rules for Claude Code"),
        ("README.md", "Repository readme"),
    ]),
    ("Decisions and dependencies", [
        ("GUESTIT-IMPLEMENTATION-MASTER.md", "Implementation master (decisions)"),
        ("docs/decisions/DECISION-REGISTER.md", "Decision register"),
        ("docs/implementation/KNOWN-LIMITATIONS-AND-DECISIONS.md", "Scope and limitations"),
        ("docs/product/PRODUCT-DECISIONS.md", "Product rules"),
    ]),
    ("Product and features", [
        ("docs/product/PRODUCT-OVERVIEW.md", "Product overview"),
        ("features", "Feature index"),
        ("docs/product/FEATURE-INVENTORY.md", "Feature inventory"),
        ("docs/product/FEATURE-MATRIX.md", "Feature matrix"),
        ("@feats", "Feature specifications"),
    ]),
    ("Roadmap", [
        ("roadmap", "Roadmap B01–B37"),
        ("docs/implementation/BUILD-PLAN.md", "Build plan"),
        ("docs/implementation/TRACEABILITY-MATRIX.md", "Traceability"),
        ("docs/implementation/TRACEABILITY-RUNTIME.md", "Traceability (build record)"),
        ("docs/implementation/PRODUCTION-READINESS.md", "Production readiness"),
    ]),
    ("Architecture", [
        ("docs/architecture/ARCHITECTURE.md", "Architecture"),
        ("docs/architecture/ARCHITECTURE-CONSTITUTION.md", "Architecture constitution"),
        ("docs/architecture/CONCURRENCY-AND-TIME.md", "Concurrency and time"),
        ("docs/multistore/MULTI-TENANT-ARCHITECTURE.md", "Multi-tenant and HQ"),
        ("@adrs", "Architecture decisions (ADRs)"),
    ]),
    ("Database and API", [
        ("docs/database/DATA-MODEL.md", "Data model"),
        ("docs/api/API-CONTRACT.md", "API contract"),
    ]),
    ("Security and roles", [
        ("docs/security/AUTHENTICATION.md", "Authentication"),
        ("docs/security/AUTHORIZATION-MATRIX.md", "Roles and permissions"),
        ("docs/security/SECURITY-PLAN.md", "Security plan"),
        ("docs/security/THREAT-MODEL.md", "Threat model"),
        ("SECURITY.md", "Security policy"),
    ]),
    ("Integrations and AI", [
        ("docs/integrations/POS-INTEGRATION.md", "Guestit POS: what exists and what is needed"),
        ("docs/integrations/EXTERNAL-RESTAURANT-DATA.md", "External restaurant data (.NET)"),
        ("docs/integrations/GOOGLE-PARTNER-APPLICATION.md", "Google partner application"),
        ("docs/ai/AI-GOVERNANCE.md", "AI governance"),
        ("docs/ai/AI-MIGRATION-ARCHITECTURE.md", "AI-assisted import"),
        ("docs/ai/IMPORT-PIPELINE.md", "Import pipeline"),
        ("docs/ai/TABLE-OPTIMIZATION-ARCHITECTURE.md", "Table optimization"),
    ]),
    ("Testing and quality", [
        ("docs/testing/TEST-STRATEGY.md", "Test strategy"),
        ("docs/testing/PROTOTYPE-TEST-REPORT.md", "Prototype test report"),
        ("docs/engineering/REVIEW-LOOP.md", "Review and approval"),
        ("docs/engineering/HUMAN-REVIEWS.md", "Five human reviews"),
        ("docs/review/REVIEW-CRITERIA.md", "Review criteria"),
        ("docs/review/ENGINEER-VALIDATION.md", "How to run a review"),
        ("docs/review/OWNERSHIP.md", "Ownership"),
        ("CODEX-REVIEW-GUIDE.md", "Automated review (optional)"),
        ("docs/engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md", "Engineering standard"),
        ("docs/engineering/OBSERVABILITY.md", "Observability"),
        ("docs/engineering/PERFORMANCE-BUDGETS.md", "Performance budgets"),
        ("docs/engineering/MIGRATION-STANDARD.md", "Migration standard"),
        ("docs/engineering/FEATURE-FLAGS.md", "Feature flags"),
    ]),
    ("Deployment and operations", [
        ("docs/operations/DEPLOYMENT-AND-OPERATIONS.md", "Deployment, configuration, operations"),
        ("docs/implementation/GITHUB-WORKFLOW.md", "GitHub workflow"),
    ]),
    ("Handover and history", [
        ("docs/handover/HANDOVER-REGISTER.md", "Handover register"),
        ("docs/handover/handover-002/HANDOVER-SUMMARY.md", "handover-002 (v2.0)"),
        ("docs/handover/handover-001/HANDOVER-SUMMARY.md", "handover-001 (v1.0)"),
        ("CHANGELOG.md", "Changelog"),
        ("prototype/README-EN.md", "Reading the prototype"),
        ("archive/README.md", "Archive"),
    ]),
]

FEAT_SHORT = {"FEAT-001": "Login module (superseded)", "FEAT-002": "Self-registration and trial",
              "FEAT-003": "Reservation types and colours", "FEAT-004": "Paperclip indicator",
              "FEAT-005": "Reservation attachments", "FEAT-006": "Invoice details",
              "FEAT-007": "Booking Experiences", "FEAT-008": "POS integration (walk-ins)",
              "FEAT-009": "Google Reservations", "FEAT-012": "Book passwordless entry"}

GENERATED = {"overview": "Overview", "roadmap": "Roadmap B01–B37", "features": "Feature index"}

# ------------------------------------------------------------------ helpers


def slugify(text):
    """GitHub-style heading anchor."""
    text = re.sub(r"<[^>]+>", "", text).strip().lower()
    text = re.sub(r"[^\w\- ]", "", text)
    return re.sub(r" ", "-", text)


def plain(fragment):
    return html.unescape(re.sub(r"<[^>]+>", " ", fragment))


STATUS_CLASSES = [
    (r"UNRESOLVED(?: DETAIL)?", "red"), (r"Blocked", "red"),
    (r"PENDING (?:VERIFICATION|LEGAL REVIEW|INPUT|CONFIRMATION)", "amber"), (r"PENDING", "amber"),
    (r"CONTRACT ONLY", "amber"), (r"In review", "amber"), (r"Proposed", "amber"), (r"TO CONFIRM", "amber"),
    (r"DEFERRED(?: \(post-launch\))?", "grey"), (r"Not started", "grey"), (r"Superseded(?: by \d{4})?", "grey"),
    (r"SOURCE-REVIEWED", "green"), (r"RESOLVED", "green"), (r"PROTOTYPE VERIFIED", "green"),
    (r"Accepted(?:, amended by \d{4})?", "green"), (r"Merged", "green"), (r"Approved", "green"),
    (r"NEW IN V2\.0", "blue"), (r"NEW IN PRODUCTION", "blue"), (r"In progress", "blue"),
    (r"Ready for Handover", "blue"),
]
STATUS_RE = re.compile(r"^(?:<code>)?(" + "|".join(p for p, _ in STATUS_CLASSES) + r")(?:</code>)?")
PARA_STATUS_RE = re.compile(r"(<strong>Status:?</strong>:?\s*)((?:all |partly )?)(?:<code>)?("
                            + "|".join(p for p, _ in STATUS_CLASSES) + r")(?:</code>)?")


def badge(text):
    for pattern, colour in STATUS_CLASSES:
        if re.fullmatch(pattern, text):
            return f'<span class="badge {colour}">{html.escape(text)}</span>'
    return html.escape(text)


def badge_cell(cell_html):
    match = STATUS_RE.match(cell_html.strip())
    if not match:
        return cell_html
    token = match.group(1)
    rest = cell_html.strip()[match.end():]
    return badge(token) + rest

# ------------------------------------------------------------------ diagrams


def diagram_svg(source, render):
    key = hashlib.sha1(source.encode("utf-8")).hexdigest()[:12]
    path = os.path.join(DIAGRAMS, f"{key}.svg")
    if not os.path.isfile(path) and render and shutil.which("mmdc"):
        os.makedirs(DIAGRAMS, exist_ok=True)
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "d.mmd")
            with open(src, "w", encoding="utf-8") as handle:
                handle.write(source)
            subprocess.run(["mmdc", "-q", "-i", src, "-o", path, "-t", "neutral", "-b", "white",
                            "-I", f"mmd-{key}"], check=False, capture_output=True)
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as handle:
            svg = handle.read()
        svg = re.sub(r"^<\?xml[^>]*>\s*", "", svg)
        return f'<figure class="diagram">{svg}</figure>'
    return ('<figure class="diagram missing"><figcaption>Diagram source (render with '
            '<code>python3 scripts/build_docs_site.py --render</code>)</figcaption>'
            f'<pre><code>{html.escape(source)}</code></pre></figure>')

# ------------------------------------------------------------------ markdown


class Renderer:
    """A small Markdown renderer for the constructs these documents use."""

    def __init__(self, path, pages, render_diagrams):
        self.path = path
        self.pages = pages
        self.render_diagrams = render_diagrams
        self.ids = {}
        self.headings = []          # (level, text, id)

    # -------- links
    def resolve(self, target):
        """Return ('page', path, anchor) | ('file', path) | None."""
        target, _, anchor = target.partition("#")
        if not target:
            return ("page", self.path, anchor)
        base = os.path.dirname(self.path)
        candidates = [os.path.normpath(os.path.join(base, target)),
                      os.path.normpath(re.sub(r"^(\.\./|\./)+", "", target))]
        for candidate in candidates:
            if candidate in self.pages:
                return ("page", candidate, anchor)
        for candidate in candidates:
            if os.path.isfile(os.path.join(ROOT, candidate)) and not candidate.startswith(".."):
                return ("file", candidate, anchor)
        return None

    def href(self, target):
        found = self.resolve(target)
        if not found:
            return None
        if found[0] == "page":
            return "#/" + found[1] + ("::" + found[2] if found[2] else "")
        return found[1]

    # -------- inline
    def inline(self, text):
        store = []

        def keep(fragment):
            store.append(fragment)
            return f"\x00{len(store) - 1}\x00"

        def code(match):
            content = match.group(1)
            link = None
            stripped = content.strip()
            if re.fullmatch(r"[\w./-]+\.(md|py|yml|html)(#[\w-]+)?", stripped) or stripped.endswith(".md"):
                link = self.href(stripped)
            rendered = f"<code>{html.escape(content)}</code>"
            if link:
                external = "" if link.startswith("#/") else ' target="_blank" rel="noopener"'
                rendered = f'<a class="code-link" href="{html.escape(link)}"{external}>{rendered}</a>'
            return keep(rendered)

        text = re.sub(r"`([^`]+)`", code, text)
        text = html.escape(text, quote=False)

        def link(match):
            label, target = match.group(1), html.unescape(match.group(2))
            if re.match(r"^(https?:|mailto:)", target):
                return keep(f'<a href="{html.escape(target)}" target="_blank" rel="noopener">{label}</a>')
            resolved = self.href(target)
            if resolved:
                external = "" if resolved.startswith("#/") else ' target="_blank" rel="noopener"'
                return keep(f'<a href="{html.escape(resolved)}"{external}>{label}</a>')
            return keep(f'<span class="dead-link" title="not part of this site">{label}</span>')

        text = re.sub(r"\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)", link, text)
        text = re.sub(r"(?<![\"'=>])\b(https?://[^\s<)]+[^\s<).,;:])",
                      lambda m: keep(f'<a href="{m.group(1)}" target="_blank" rel="noopener">{m.group(1)}</a>'), text)
        text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
        text = re.sub(r"(?<![*\w])\*(?![\s*])(.+?)(?<![\s*])\*(?![*\w])", r"<em>\1</em>", text)
        text = re.sub(r"(?<![\w])_(?![\s_])(.+?)(?<![\s_])_(?![\w])", r"<em>\1</em>", text)
        text = re.sub(r"\x00(\d+)\x00", lambda m: store[int(m.group(1))], text)
        text = re.sub(r"\x00(\d+)\x00", lambda m: store[int(m.group(1))], text)
        return text

    # -------- blocks
    LIST_RE = re.compile(r"^(\s*)([-*+]|\d+\.)\s+(.*)$")

    def starts_block(self, line, in_paragraph=False):
        if re.match(r"^\s*```", line) or re.match(r"^#{1,6}\s", line) or line.lstrip().startswith(("|", ">")):
            return True
        if re.match(r"^\s*(---+|\*\*\*+)\s*$", line):
            return True
        match = self.LIST_RE.match(line)
        if match:
            if not in_paragraph:
                return True
            return match.group(2) in ("-", "*", "+", "1.")
        return False

    def blocks(self, lines):
        out = []
        i = 0
        while i < len(lines):
            line = lines[i]
            if not line.strip():
                i += 1
                continue
            fence = re.match(r"^(\s*)```\s*([\w-]*)\s*$", line)
            if fence:
                indent, lang = len(fence.group(1)), fence.group(2)
                j, buf = i + 1, []
                while j < len(lines) and not re.match(r"^\s*```\s*$", lines[j]):
                    buf.append(lines[j][indent:] if lines[j][:indent].strip() == "" else lines[j])
                    j += 1
                source = "\n".join(buf)
                if lang == "mermaid":
                    out.append(diagram_svg(source, self.render_diagrams))
                else:
                    cls = f' class="lang-{lang}"' if lang else ""
                    out.append(f"<pre><code{cls}>{html.escape(source)}</code></pre>")
                i = j + 1
                continue
            heading = re.match(r"^(#{1,6})\s+(.*?)\s*#*\s*$", line)
            if heading:
                level = len(heading.group(1))
                content = self.inline(heading.group(2))
                anchor = slugify(content)
                count = self.ids.get(anchor, 0)
                self.ids[anchor] = count + 1
                if count:
                    anchor = f"{anchor}-{count}"
                self.headings.append((level, plain(content).strip(), anchor))
                out.append(f'<h{level} id="{anchor}">{content}'
                           f'<a class="anchor" href="#/{self.path}::{anchor}" aria-label="Link to this section">#</a></h{level}>')
                i += 1
                continue
            if re.match(r"^\s*(---+|\*\*\*+)\s*$", line):
                out.append("<hr>")
                i += 1
                continue
            if line.lstrip().startswith("|") and i + 1 < len(lines) and re.match(r"^\s*\|?\s*:?-{3,}", lines[i + 1]):
                j = i
                rows = []
                while j < len(lines) and lines[j].lstrip().startswith("|"):
                    rows.append(lines[j])
                    j += 1
                out.append(self.table(rows))
                i = j
                continue
            if line.lstrip().startswith(">"):
                j, buf = i, []
                while j < len(lines) and lines[j].lstrip().startswith(">"):
                    buf.append(re.sub(r"^\s*>\s?", "", lines[j]))
                    j += 1
                out.append("<blockquote>" + "".join(self.blocks(buf)) + "</blockquote>")
                i = j
                continue
            if self.LIST_RE.match(line):
                j, buf = i, []
                while j < len(lines):
                    current = lines[j]
                    if not current.strip():
                        k = j + 1
                        while k < len(lines) and not lines[k].strip():
                            k += 1
                        if k < len(lines) and (lines[k].startswith(("  ", "\t")) or
                                               (self.LIST_RE.match(lines[k]) and not lines[k].startswith(" ") and
                                                self.LIST_RE.match(lines[k]).group(2)[-1:] == self.LIST_RE.match(line).group(2)[-1:])):
                            buf.append("")
                            j += 1
                            continue
                        break
                    if current.startswith((" ", "\t")) or self.LIST_RE.match(current):
                        buf.append(current)
                        j += 1
                        continue
                    if buf and buf[-1].strip() and not self.starts_block(current):
                        buf.append("   " + current)   # lazy continuation line
                        j += 1
                        continue
                    break
                out.append(self.list_html(buf))
                i = j
                continue
            j, buf = i, []
            while j < len(lines) and lines[j].strip() and not (buf and self.starts_block(lines[j], True)):
                if not buf and self.starts_block(lines[j]):
                    break
                buf.append(lines[j].strip())
                j += 1
            if not buf:            # a line that looked like a block but was not one
                buf, j = [line.strip()], i + 1
            text = self.inline(" ".join(buf))
            text = PARA_STATUS_RE.sub(lambda m: m.group(1) + m.group(2) + badge(m.group(3)), text)
            out.append(f"<p>{text}</p>")
            i = j
        return out

    def list_html(self, lines):
        first = self.LIST_RE.match(lines[0])
        base = len(first.group(1))
        ordered = first.group(2)[0].isdigit()
        items, current = [], None
        for line in lines:
            match = self.LIST_RE.match(line)
            if match and len(match.group(1)) == base:
                current = [match.group(3)]
                items.append(current)
                offset = len(match.group(1)) + len(match.group(2)) + 1
                current_offset = offset
                current.append(("offset", current_offset))
            elif current is not None:
                current.append(line)
        parts = []
        for item in items:
            text_lines = [item[0]]
            offset = next(v for k, v in [x for x in item if isinstance(x, tuple)])
            for line in item[1:]:
                if isinstance(line, tuple):
                    continue
                stripped = line[offset:] if line[:offset].strip() == "" else line.lstrip()
                text_lines.append(stripped)
            inner = self.blocks(text_lines)
            checkbox = ""
            if inner and inner[0].startswith("<p>[ ] "):
                inner[0] = inner[0].replace("<p>[ ] ", "<p>", 1)
                checkbox = '<span class="box" aria-hidden="true">☐</span> '
            elif inner and inner[0].startswith("<p>[x] "):
                inner[0] = inner[0].replace("<p>[x] ", "<p>", 1)
                checkbox = '<span class="box" aria-hidden="true">☑</span> '
            if inner and inner[0].startswith("<p>") and (len(inner) == 1 or not inner[1].startswith("<p>")):
                inner[0] = inner[0][3:-4]
            parts.append(f"<li>{checkbox}{''.join(inner)}</li>")
        if ordered:
            start = int(first.group(2)[:-1])
            start_attr = f' start="{start}"' if start != 1 else ""
            return f"<ol{start_attr}>{''.join(parts)}</ol>"
        return f"<ul>{''.join(parts)}</ul>"

    @staticmethod
    def split_row(row):
        row = row.strip()
        if row.startswith("|"):
            row = row[1:]
        if row.endswith("|") and not row.endswith("\\|"):
            row = row[:-1]
        cells, buf, in_code = [], "", False
        i = 0
        while i < len(row):
            ch = row[i]
            if ch == "\\" and i + 1 < len(row) and row[i + 1] == "|":
                buf += "|"
                i += 2
                continue
            if ch == "`":
                in_code = not in_code
            if ch == "|" and not in_code:
                cells.append(buf.strip())
                buf = ""
            else:
                buf += ch
            i += 1
        cells.append(buf.strip())
        return cells

    def table(self, rows):
        header = self.split_row(rows[0])
        aligns = []
        for cell in self.split_row(rows[1]):
            cell = cell.strip()
            aligns.append("center" if cell.startswith(":") and cell.endswith(":") else
                          "right" if cell.endswith(":") else "")
        body = [self.split_row(r) for r in rows[2:]]

        def cell_html(tag, text, index):
            align = aligns[index] if index < len(aligns) and aligns[index] else ""
            style = f' style="text-align:{align}"' if align else ""
            content = self.inline(text)
            if tag == "td":
                content = badge_cell(content)
            return f"<{tag}{style}>{content}</{tag}>"

        head = "".join(cell_html("th", c, i) for i, c in enumerate(header))
        rows_html = "".join("<tr>" + "".join(cell_html("td", c, i) for i, c in enumerate(r)) + "</tr>" for r in body)
        return f'<div class="table-wrap"><table><thead><tr>{head}</tr></thead><tbody>{rows_html}</tbody></table></div>'

    def render(self, markdown):
        markdown = re.sub(r"<!--.*?-->", "", markdown, flags=re.S)
        return "\n".join(self.blocks(markdown.split("\n")))

# ------------------------------------------------------------------ data for generated pages


def plan_blocks():
    plan = read("docs/implementation/BUILD-PLAN.md")
    heads = re.findall(r"^## (B\d{2}) — (.+)$", plan, re.M)
    info = {}
    for match in re.finditer(r"^## (B\d{2}) — (.+)$", plan, re.M):
        start = match.end()
        nxt = re.search(r"^(## B\d{2} — |# Phase |## Changes from version 1\.0)", plan[start:], re.M)
        body = plan[start:start + (nxt.start() if nxt else len(plan) - start)]
        phase = re.search(r"\*\*Phase\.\*\* (\d)", body)
        risk = re.search(r"\*\*Risk\.\*\* (\w+)", body)
        feats = re.search(r"\*\*Features\.\*\*(.*?)\n\n", body, re.S)
        info[match.group(1)] = {
            "name": match.group(2).strip(),
            "phase": int(phase.group(1)) if phase else 0,
            "risk": risk.group(1) if risk else "normal",
            "features": " ".join(feats.group(1).split()) if feats else "",
            "anchor": slugify(html.escape(f"{match.group(1)} — {match.group(2).strip()}", quote=False)),
        }
    return heads, info


def expand_ids(text):
    found = set()
    for a, b in re.findall(r"([A-Z]+-\d{3})\s+to\s+([A-Z]+-\d{3})", text):
        for i in range(int(a[-3:]), int(b[-3:]) + 1):
            found.add(f"{a.split('-')[0]}-{i:03d}")
    found |= set(re.findall(r"\b([A-Z]{2,6}-\d{3})\b", re.sub(r"[A-Z]+-\d{3}\s+to\s+[A-Z]+-\d{3}", "", text)))
    return found


def block_status():
    status = {}
    for block, state in re.findall(r"^\| (B\d{2}) \| [^|]+ \| ([^|]+) \|", read("DEVELOPMENT-STATUS.md"), re.M):
        status[block] = state.strip()
    return status


def register_items():
    items = []
    for row in re.findall(r"^\| (DR-\d{2}) \| ([^|]+) \| ([^|]+) \|", read("docs/decisions/DECISION-REGISTER.md"), re.M):
        items.append((row[0], row[1].strip(), plain(row[2]).strip()))
    return items


FEATURE_STATUS_TOKENS = ["PROTOTYPE VERIFIED", "NEW IN PRODUCTION", "NEW IN V2.0", "CONTRACT ONLY",
                         "DEFERRED", "PENDING", "UNRESOLVED"]


def feature_rows(feature_blocks):
    """One row per inventory heading (and per v2.0 table row), with its status.

    In the inventory a status line often closes a run of headings ("Status: all
    PROTOTYPE VERIFIED"); it applies to every heading since the previous status.
    """
    text = read("docs/product/FEATURE-INVENTORY.md")
    base, added = text.split("## Features added in v2.0", 1)
    token_re = "|".join(re.escape(t) for t in FEATURE_STATUS_TOKENS)
    rows, pending, domain_default = [], [], ""

    def assign(status_line, default):
        explicit = {}
        for fid, last, status in re.findall(rf"([A-Z]+-\d{{3}})(?:\.\.(\d{{3}}))?\s+`?({token_re})", status_line):
            first = int(fid[-3:])
            for i in range(first, int(last or first) + 1):
                explicit[f"{fid.split('-')[0]}-{i:03d}"] = status
        first_token = re.search(token_re, status_line)
        for row in pending:
            row[2] = explicit.get(row[0]) or (first_token.group(0) if first_token else default)
        pending.clear()

    for part in re.split(r"(?=^## |^### )", base, flags=re.M):
        if part.startswith("## "):
            assign("", domain_default)
            match = re.search(r"(?:[Ee]very feature below\s+is|All features)\s+`?([A-Z ]+?)`?[,.;:]", part)
            domain_default = match.group(1).strip() if match else ""
            continue
        match = re.match(r"^### ([A-Z]+-\d{3}) — (.+)$", part, re.M)
        if not match:
            continue
        fid, name = match.group(1), match.group(2).strip()
        anchor = slugify(html.escape(f"{fid} — {name}", quote=False))
        row = [fid, name, "", anchor]
        rows.append(row)
        status_line = re.search(r"\*\*Status:?\*\*:?(.*)", part)
        if domain_default and not status_line:
            row[2] = domain_default          # the domain states one status for all its features
            continue
        pending.append(row)
        if status_line:
            assign(status_line.group(1), domain_default)
    assign("", domain_default)
    for row in rows:
        if row[0] in ("AIMIG-014", "IMPORT-010"):
            row[2] = "DEFERRED"
    for line in added.splitlines():
        match = re.match(r"^\| ([A-Z]+-\d{3}(?:…[A-Z]+-\d{3})?) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|", line)
        if match:
            rows.append([match.group(1), match.group(2).strip(), match.group(4).strip(), "features-added-in-v20"])
    out = []
    for fid, name, status, anchor in rows:
        ids = [fid]
        if "…" in fid:
            a, b = fid.split("…")
            ids = [f"{a.split('-')[0]}-{i:03d}" for i in range(int(a[-3:]), int(b[-3:]) + 1)]
        blocks = sorted({b for i in ids for b in feature_blocks.get(i, set())}, key=lambda x: int(x[1:]))
        out.append((fid, name, status, anchor, blocks))
    return out

# ------------------------------------------------------------------ generated pages


def status_badge_for_block(state):
    return badge(state) if state else badge("Not started")


def page_overview(heads, info, statuses, register, features):
    merged = sum(1 for s in statuses.values() if s == "Merged")
    open_items = [r for r in register if not r[1].startswith(("RESOLVED", "SOURCE-REVIEWED", "DEFERRED"))]
    deferred = [r for r in register if r[1].startswith("DEFERRED")]
    feature_ids = set()
    for fid, *_ in features:
        if "…" in fid:
            a, b = fid.split("…")
            feature_ids |= {f"{a.split('-')[0]}-{i:03d}" for i in range(int(a[-3:]), int(b[-3:]) + 1)}
        else:
            feature_ids.add(fid)
    cards = [
        ("#/docs/product/PRODUCT-OVERVIEW.md", "Project overview", "What the product does, for whom"),
        ("#/docs/adr/0014-technology-stack.md", "Technology stack", "NestJS, PostgreSQL, React — fixed in ADR 0014"),
        ("#/docs/architecture/ARCHITECTURE.md", "Architecture", "Modules, diagrams, failure modes"),
        ("#/features", "Feature list", f"{len(feature_ids)} feature ids with status and block"),
        ("#/docs/features/FEAT-002-prospect-self-service-signup/FEATURE-PROMPT.md", "FEAT-001 … FEAT-009", "Feature specifications with v2.0 decisions"),
        ("#/roadmap", "Roadmap B01–B37", "37 blocks in six phases, five human reviews"),
        ("#/docs/database/DATA-MODEL.md", "Database", "Entities, constraints, retention"),
        ("#/docs/api/API-CONTRACT.md", "API", "REST endpoints, errors, idempotency"),
        ("#/docs/security/AUTHORIZATION-MATRIX.md", "Roles and permissions", "Eight roles, Floor Staff, HQ"),
        ("#/docs/integrations/EXTERNAL-RESTAURANT-DATA.md", "Third-party integrations", ".NET data, POS walk-ins, Google, messaging"),
        ("#/docs/testing/TEST-STRATEGY.md", "Testing", "Vitest, Supertest, Testcontainers, Playwright"),
        ("#/docs/operations/DEPLOYMENT-AND-OPERATIONS.md", "Deployment", "Environments, variables, backups"),
        ("#/DEVELOPMENT-STATUS.md", "Implementation status", f"{merged} of {len(heads)} blocks merged"),
        ("#/docs/decisions/DECISION-REGISTER.md", "Decisions and dependencies", f"{len(open_items)} open items, {len(deferred)} deferred"),
    ]
    card_html = "".join(f'<a class="card" href="{h}"><span class="card-title">{html.escape(t)}</span>'
                        f'<span class="card-text">{html.escape(d)}</span></a>' for h, t, d in cards)
    needs_input = [r for r in register if r[1].startswith(("UNRESOLVED", "PENDING INPUT", "PENDING CONFIRMATION"))]
    open_rows = "".join(f'<tr><td><a href="#/docs/decisions/DECISION-REGISTER.md::2-open-items">{r[0]}</a></td>'
                        f'<td>{badge_cell(html.escape(r[1]))}</td><td>{html.escape(r[2][:160])}</td></tr>'
                        for r in needs_input)
    stack = [("Backend", "Node.js + TypeScript, NestJS modular monolith, REST"),
             ("Background jobs", "pg-boss in a separate NestJS worker"),
             ("Database", "PostgreSQL (EU, managed); Kysely; dbmate migrations"),
             ("Contracts", "Zod schemas → OpenAPI and a typed client"),
             ("Frontend", "React + Vite + TypeScript, TanStack Query; Dutch and English"),
             ("Tests", "Vitest, Supertest, Testcontainers, Playwright"),
             ("Delivery", "Docker, GitHub Actions, self-managed EU servers"),
             ("External", "third-party .NET system: inbound data only, behind an adapter")]
    stack_rows = "".join(f"<tr><th scope=\"row\">{a}</th><td>{html.escape(b)}</td></tr>" for a, b in stack)
    final = read("FINAL-HANDOVER.md")
    diagram = re.search(r"```mermaid\n(.*?)```", final, re.S)
    diagram_html = diagram_svg(diagram.group(1).rstrip("\n"), False) if diagram else ""
    return f"""
<section class="hero">
  <p class="eyebrow">Documentation package {html.escape(VERSION)}</p>
  <h1>Guestit Reservations</h1>
  <p class="lead">A standalone, multi-tenant reservation system for restaurants: public booking pages,
  a staff workspace, HQ administration and a Guestit Admin console.</p>
  <p class="state"><span class="badge green">Specification approved</span>
  <span class="badge grey">No production code yet</span>
  <span class="badge blue">Next: Phase 0 plan, then block B01</span></p>
</section>
<section class="tiles">
  <div class="tile"><span class="tile-num">39</span><span class="tile-label">approved decisions</span></div>
  <div class="tile"><span class="tile-num">{len(open_items)}</span><span class="tile-label">open register items</span></div>
  <div class="tile"><span class="tile-num">{merged}/{len(heads)}</span><span class="tile-label">blocks merged</span></div>
  <div class="tile"><span class="tile-num">{len(feature_ids)}</span><span class="tile-label">feature ids</span></div>
</section>
<h2 id="read-first">Read first</h2>
<ol class="read-first">
  <li><a href="#/FINAL-HANDOVER.md">Final handover</a> — what this is, what is decided, what comes first.</li>
  <li><a href="#/GUESTIT-IMPLEMENTATION-MASTER.md">Implementation master</a> — the 39 approved decisions; it wins over every other document.</li>
  <li><a href="#/roadmap">Roadmap</a> and <a href="#/docs/implementation/BUILD-PLAN.md">build plan</a> — the order of work.</li>
  <li><a href="#/DEVELOPMENT-STATUS.md">Development status</a> — where things stand and what is blocked.</li>
</ol>
<h2 id="topics">Everything in this documentation</h2>
<div class="cards">{card_html}</div>
<h2 id="architecture">Architecture at a glance</h2>
{diagram_html}
<h2 id="stack">Confirmed technology stack</h2>
<div class="table-wrap"><table class="stack"><tbody>{stack_rows}</tbody></table></div>
<p>Details: <a href="#/docs/adr/0014-technology-stack.md">ADR 0014</a>, <a href="#/docs/architecture/ARCHITECTURE.md">architecture</a>.</p>
<h2 id="needs-input">Waiting for a decision or input</h2>
<div class="table-wrap"><table><thead><tr><th>Item</th><th>Status</th><th>Issue</th></tr></thead><tbody>{open_rows}</tbody></table></div>
<p>External dependencies (providers, legal, Google, POS, the .NET API) are listed in the
<a href="#/docs/decisions/DECISION-REGISTER.md::2-open-items">decision register</a> and in
<a href="#/FINAL-HANDOVER.md::11-known-external-dependencies">Final handover § 11</a>.</p>
"""


def page_roadmap(heads, info, statuses):
    plan = read("docs/implementation/BUILD-PLAN.md")
    phases = re.findall(r"^\| (\d) — ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|", plan, re.M)
    blocks_href = "#/docs/implementation/BUILD-PLAN.md::"
    parts = ["<h1>Roadmap B01–B37</h1>",
             "<p class=\"lead\">Six phases, executed in this order. Block numbers are names, not the order: "
             "B01–B26 kept their version 1.0 numbers; B27–B37 are new. Status comes from "
             "<a href=\"#/DEVELOPMENT-STATUS.md\">DEVELOPMENT-STATUS.md</a>.</p>",
             "<p class=\"legend\">" + " ".join(badge(s) for s in ("Not started", "In progress", "In review", "Merged", "Blocked"))
             + ' <span class="badge red-outline">high risk</span></p>']
    parts.append('<div class="phase"><div class="phase-head"><span class="phase-num">0</span>'
                 '<div><h2 id="phase-0">Specification check</h2><p>A Phase 0 plan, no code — approved by the product owner.</p></div></div></div>')
    for number, name, blocks, ends, outcome in phases:
        ids = re.findall(r"B\d{2}", blocks)
        if not ids:
            continue
        items = []
        for block in ids:
            data = info[block]
            risk = '<span class="badge red-outline">high risk</span>' if data["risk"] == "high" else ""
            items.append(f'<li class="block"><a href="{blocks_href}{data["anchor"]}"><span class="block-id">{block}</span>'
                         f'<span class="block-name">{html.escape(data["name"])}</span></a>'
                         f'<span class="block-meta">{status_badge_for_block(statuses.get(block, ""))} {risk}</span>'
                         f'<span class="block-features">{html.escape(data["features"][:180])}</span></li>')
        parts.append(f'<div class="phase"><div class="phase-head"><span class="phase-num">{number}</span>'
                     f'<div><h2 id="phase-{number}">{html.escape(name.strip())}</h2>'
                     f'<p>{html.escape(plain(outcome).strip())} · ends with {html.escape(plain(ends).replace("**", "").strip())}</p></div></div>'
                     f'<ol class="blocks">{"".join(items)}</ol></div>')
    parts.append('<p>Prerequisites per block, the dependency table and the common Definition of Done: '
                 '<a href="#/docs/implementation/BUILD-PLAN.md">build plan</a>.</p>')
    return "\n".join(parts)


def page_features(rows):
    counts = {}
    for _, _, status, _, _ in rows:
        key = status.split(" (")[0] if status else "—"
        counts[key] = counts.get(key, 0) + 1
    summary = " ".join(f"{badge_cell(html.escape(k))} <span class=\"count\">{v}</span>" for k, v in sorted(counts.items()))
    body = []
    for fid, name, status, anchor, blocks in rows:
        block_links = " ".join(f'<a href="#/roadmap">{b}</a>' for b in blocks) or "—"
        body.append(f'<tr><td><a href="#/docs/product/FEATURE-INVENTORY.md::{anchor}"><code>{html.escape(fid)}</code></a></td>'
                    f"<td>{html.escape(name)}</td><td>{badge_cell(html.escape(status)) if status else '—'}</td>"
                    f"<td>{block_links}</td></tr>")
    return f"""<h1>Feature index</h1>
<p class="lead">Every feature of the inventory with its status and the blocks that build it. Rules, edge cases
and acceptance criteria: <a href="#/docs/product/FEATURE-INVENTORY.md">feature inventory</a> and, for FEAT-002 to
FEAT-009, the feature specifications. Status describes the specification and the prototype — nothing is
implemented in production code yet.</p>
<p class="legend">{summary}</p>
<input class="filter" type="search" placeholder="Filter features…" aria-label="Filter features" data-filter="feature-table">
<div class="table-wrap"><table id="feature-table"><thead><tr><th>Feature</th><th>Name</th><th>Status</th><th>Blocks</th></tr></thead>
<tbody>{''.join(body)}</tbody></table></div>"""

# ------------------------------------------------------------------ assembly


def nav_title(path):
    for _, items in NAVIGATION:
        for key, title in items:
            if key == path:
                return title
    return None


def doc_title(path, markdown):
    match = re.search(r"^# (.+)$", markdown, re.M)
    return re.sub(r"[`*]", "", match.group(1)).strip() if match else os.path.basename(path)


def feat_status(path):
    match = re.search(r"\*\*Status: ([^*]+?)\*\*", read(path))
    if not match:
        return ""
    text = match.group(1).lower()
    if "superseded" in text:
        return "Superseded"
    return "Approved"


def build(render_diagrams=False):
    pages = page_list()
    page_set = set(pages)
    heads, info = plan_blocks()
    statuses = block_status()
    register = register_items()
    feature_blocks = {}
    for block, data in info.items():
        for fid in expand_ids(data["features"]):
            feature_blocks.setdefault(fid, set()).add(block)
    features = feature_rows(feature_blocks)

    articles, index, titles = [], [], {}
    for path in pages:
        markdown = read(path)
        renderer = Renderer(path, page_set, render_diagrams)
        body = renderer.render(markdown)
        title = doc_title(path, markdown)
        titles[path] = title
        sections, current = [], {"h": title, "a": "", "x": []}
        for block_html in body.split("\n"):
            match = re.match(r'<h([1-6]) id="([^"]+)">(.*?)<a class="anchor"', block_html)
            if match:
                sections.append(current)
                current = {"h": plain(match.group(3)).strip(), "a": match.group(2), "x": []}
            else:
                current["x"].append(plain(block_html))
        sections.append(current)
        index.append({"p": path, "t": title,
                      "s": [{"h": s["h"], "a": s["a"], "x": " ".join(" ".join(s["x"]).split())[:6000]}
                            for s in sections if s["h"] or s["x"]]})
        source_link = f'<a class="source" href="{html.escape(path)}" target="_blank" rel="noopener">Source: {html.escape(path)}</a>'
        articles.append(f'<article class="doc" data-path="{html.escape(path)}" data-title="{html.escape(title)}" hidden>'
                        f'<div class="crumbs">{source_link}</div>{body}</article>')

    generated = {
        "overview": page_overview(heads, info, statuses, register, features),
        "roadmap": page_roadmap(heads, info, statuses),
        "features": page_features(features),
    }
    for key, content in generated.items():
        articles.insert(0, f'<article class="doc generated" data-path="{key}" data-title="{GENERATED[key]}" hidden>{content}</article>')
        index.insert(0, {"p": key, "t": GENERATED[key], "s": [{"h": GENERATED[key], "a": "", "x": " ".join(plain(content).split())[:6000]}]})

    used = set()
    nav = []
    for group, items in NAVIGATION:
        links = []
        for key, title in items:
            if key == "@feats":
                feats = sorted(p for p in pages if p.startswith("docs/features/") and p.endswith("FEATURE-PROMPT.md"))
                for prompt in feats:
                    folder = prompt.split("/")[2]
                    number = folder[:8]
                    handover = prompt.replace("FEATURE-PROMPT.md", "FEATURE-HANDOVER.md")
                    status = feat_status(prompt)
                    dot = f'<span class="dot {"grey" if status == "Superseded" else "green"}" title="{status}"></span>'
                    name = FEAT_SHORT.get(number, titles[prompt].split("—", 1)[-1].strip())
                    links.append(f'<a class="nav-link sub" href="#/{prompt}" data-nav="{prompt}">{dot}{number} · {html.escape(name)}</a>')
                    links.append(f'<a class="nav-link subsub" href="#/{handover}" data-nav="{handover}">handover</a>')
                    used |= {prompt, handover}
                continue
            if key == "@adrs":
                for adr in sorted(p for p in pages if re.match(r"docs/adr/\d{4}-", p)):
                    links.append(f'<a class="nav-link sub" href="#/{adr}" data-nav="{adr}">{html.escape(titles[adr])}</a>')
                    used.add(adr)
                if "docs/adr/README.md" in page_set:
                    links.append('<a class="nav-link sub" href="#/docs/adr/README.md" data-nav="docs/adr/README.md">ADR index</a>')
                    used.add("docs/adr/README.md")
                continue
            if key not in GENERATED and key not in page_set:
                raise SystemExit(f"navigation entry not found: {key}")
            used.add(key)
            links.append(f'<a class="nav-link" href="#/{key}" data-nav="{key}">{html.escape(title)}</a>')
        nav.append(f'<details open><summary>{html.escape(group)}</summary>{"".join(links)}</details>')
    rest = [p for p in pages if p not in used]
    if rest:
        links = "".join(f'<a class="nav-link" href="#/{p}" data-nav="{p}">{html.escape(titles[p])}</a>' for p in rest)
        nav.append(f'<details><summary>More documents</summary>{links}</details>')

    digest = source_digest()
    built = datetime.date.today().isoformat()
    search_json = json.dumps(index, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    page = (TEMPLATE.replace("%%TITLE%%", html.escape(TITLE))
            .replace("%%VERSION%%", html.escape(VERSION))
            .replace("%%NAV%%", "\n".join(nav))
            .replace("%%ARTICLES%%", "\n".join(articles))
            .replace("%%INDEX%%", search_json)
            .replace("%%DIGEST%%", digest)
            .replace("%%BUILT%%", built)
            .replace("%%COUNT%%", str(len(pages))))
    with open(OUTPUT, "w", encoding="utf-8") as handle:
        handle.write(page)
    missing = [p for p in pages if f'data-path="{p}"' not in page]
    print(f"index.html written: {len(pages)} documents + {len(GENERATED)} generated pages, "
          f"{len(page) // 1024} KB, digest {digest}")
    if missing:
        raise SystemExit(f"pages missing from the site: {missing}")


TEMPLATE = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>%%TITLE%%</title>
<meta name="description" content="Developer and product-owner documentation for Guestit Reservations, %%VERSION%%.">
<style>
:root{--bg:#f7f8fa;--surface:#fff;--surface-2:#f0f2f5;--text:#1c2430;--muted:#5b6574;--border:#dfe3e8;
--accent:#0f766e;--accent-soft:#e6f4f2;--code-bg:#f2f4f7;--shadow:0 1px 2px rgba(16,24,40,.06),0 1px 3px rgba(16,24,40,.08);
--red:#b42318;--red-bg:#fef3f2;--amber:#9a5b00;--amber-bg:#fff7e6;--green:#067647;--green-bg:#ecfdf3;
--blue:#175cd3;--blue-bg:#eff4ff;--grey:#475467;--grey-bg:#f2f4f7;--sidebar:288px;--toc:230px}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0f1419;--surface:#161c24;--surface-2:#1d2530;
--text:#e6e9ee;--muted:#9aa4b2;--border:#2a3441;--accent:#5eead4;--accent-soft:#12302d;--code-bg:#1d2530;--shadow:none;
--red:#fda29b;--red-bg:#3a1714;--amber:#fec84b;--amber-bg:#3a2a0b;--green:#75e0a7;--green-bg:#0f2e1f;--blue:#84adff;
--blue-bg:#14223f;--grey:#c0c7d1;--grey-bg:#242d38}}
:root[data-theme="dark"]{--bg:#0f1419;--surface:#161c24;--surface-2:#1d2530;--text:#e6e9ee;--muted:#9aa4b2;--border:#2a3441;
--accent:#5eead4;--accent-soft:#12302d;--code-bg:#1d2530;--shadow:none;--red:#fda29b;--red-bg:#3a1714;--amber:#fec84b;
--amber-bg:#3a2a0b;--green:#75e0a7;--green-bg:#0f2e1f;--blue:#84adff;--blue-bg:#14223f;--grey:#c0c7d1;--grey-bg:#242d38}
*{box-sizing:border-box}
html{scroll-padding-top:72px}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
.topbar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:12px;height:60px;padding:0 16px;background:var(--surface);border-bottom:1px solid var(--border)}
.brand{display:flex;flex-direction:column;line-height:1.2;min-width:0;margin-right:auto}
.brand b{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.brand span{font-size:12px;color:var(--muted)}
.iconbtn{display:inline-flex;align-items:center;justify-content:center;min-width:44px;height:44px;border:1px solid var(--border);border-radius:10px;background:var(--surface);color:var(--text);cursor:pointer;font-size:18px}
.menu-btn{display:none}
.search{position:relative;width:min(440px,46vw)}
.search input{width:100%;height:44px;padding:0 40px 0 14px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);color:var(--text);font-size:15px}
.search kbd{position:absolute;right:10px;top:11px;font:12px/20px ui-monospace,monospace;padding:0 6px;border:1px solid var(--border);border-radius:6px;color:var(--muted)}
.results{position:absolute;top:50px;left:0;right:0;max-height:70vh;overflow:auto;background:var(--surface);border:1px solid var(--border);border-radius:12px;box-shadow:0 8px 24px rgba(16,24,40,.18);padding:6px}
.results a{display:block;padding:10px 12px;border-radius:8px;color:var(--text)}
.results a:hover,.results a.sel{background:var(--accent-soft);text-decoration:none}
.results .r-title{font-weight:600;font-size:14px}.results .r-sec{color:var(--muted);font-size:13px}
.results .r-snip{display:block;font-size:13px;color:var(--muted);margin-top:2px}
.results mark{background:transparent;color:var(--accent);font-weight:600}
.results .none{padding:12px;color:var(--muted);font-size:14px}
.layout{display:grid;grid-template-columns:var(--sidebar) minmax(0,1fr) var(--toc);min-height:calc(100vh - 60px)}
.sidebar{position:sticky;top:60px;height:calc(100vh - 60px);overflow:auto;padding:12px 10px 40px;border-right:1px solid var(--border);background:var(--surface)}
.sidebar details{margin:2px 0 8px}
.sidebar summary{cursor:pointer;list-style:none;padding:8px 10px;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)}
.sidebar summary::-webkit-details-marker{display:none}
.nav-link{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:8px;color:var(--text);font-size:14px;line-height:1.35}
.nav-link:hover{background:var(--surface-2);text-decoration:none}
.nav-link.active{background:var(--accent-soft);color:var(--accent);font-weight:600}
.nav-link.sub{padding-left:18px}.nav-link.subsub{padding:3px 10px 5px 40px;font-size:13px;color:var(--muted)}
.dot{width:8px;height:8px;border-radius:50%;flex:none}.dot.green{background:var(--green)}.dot.grey{background:var(--grey)}
main{padding:28px clamp(16px,4vw,48px) 80px;min-width:0}
article{max-width:880px;margin:0 auto}
.crumbs{font-size:13px;margin-bottom:8px}.crumbs a{color:var(--muted)}
h1,h2,h3,h4{line-height:1.25;margin:1.6em 0 .6em;scroll-margin-top:72px}
h1{font-size:32px;margin-top:.2em;letter-spacing:-.01em}h2{font-size:23px;padding-top:.4em;border-top:1px solid var(--border)}
h3{font-size:18px}h4{font-size:16px}
article>h2:first-child,article>h1+h2{border-top:0}
.anchor{opacity:0;margin-left:8px;font-weight:400;color:var(--muted)}h1:hover .anchor,h2:hover .anchor,h3:hover .anchor,h4:hover .anchor{opacity:1}
p,li{max-width:76ch}
code{font:.88em/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--code-bg);padding:.1em .35em;border-radius:5px;overflow-wrap:anywhere}
pre{background:var(--code-bg);border:1px solid var(--border);border-radius:10px;padding:14px 16px;overflow:auto;line-height:1.5}
pre code{background:none;padding:0;font-size:13.5px;overflow-wrap:normal}
.code-link code{color:var(--accent)}
blockquote{margin:1em 0;padding:.4em 1em;border-left:4px solid var(--accent);background:var(--accent-soft);border-radius:0 8px 8px 0}
blockquote p{margin:.5em 0}
.table-wrap{overflow-x:auto;margin:1em 0;border:1px solid var(--border);border-radius:10px;background:var(--surface)}
table{border-collapse:collapse;width:100%;font-size:14px}
th,td{text-align:left;vertical-align:top;padding:9px 12px;border-bottom:1px solid var(--border)}
thead th{background:var(--surface-2);font-weight:600;white-space:nowrap;position:sticky;top:0}
tbody tr:last-child td,tbody tr:last-child th{border-bottom:0}
td code{font-size:12.5px;white-space:nowrap;overflow-wrap:normal}
tbody td:first-child{white-space:nowrap}
hr{border:0;border-top:1px solid var(--border);margin:2em 0}
.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;line-height:20px;white-space:nowrap;border:1px solid transparent}
.badge.red{color:var(--red);background:var(--red-bg)}.badge.amber{color:var(--amber);background:var(--amber-bg)}
.badge.green{color:var(--green);background:var(--green-bg)}.badge.blue{color:var(--blue);background:var(--blue-bg)}
.badge.grey{color:var(--grey);background:var(--grey-bg)}.badge.red-outline{color:var(--red);border-color:var(--red)}
.box{font-size:1.05em}
.dead-link{border-bottom:1px dotted var(--muted)}
.diagram{margin:1.2em 0;padding:16px;background:#fff;border:1px solid var(--border);border-radius:12px;overflow-x:auto;text-align:center}
.diagram svg{max-width:100%;height:auto}
.diagram.missing{text-align:left;background:var(--surface)}
.toc{position:sticky;top:60px;height:calc(100vh - 60px);overflow:auto;padding:28px 16px;font-size:13px;border-left:1px solid var(--border)}
.toc b{display:block;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);margin-bottom:8px}
.toc a{display:block;padding:4px 0;color:var(--muted);line-height:1.35}.toc a.l3{padding-left:12px}
.toc a:hover{color:var(--accent)}
.hero{padding:8px 0 4px}.eyebrow{color:var(--accent);font-weight:600;font-size:13px;letter-spacing:.04em;text-transform:uppercase;margin:0}
.lead{font-size:18px;color:var(--muted)}.state{display:flex;flex-wrap:wrap;gap:8px}
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:20px 0}
.tile{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px;box-shadow:var(--shadow)}
.tile-num{display:block;font-size:28px;font-weight:700;font-variant-numeric:tabular-nums}.tile-label{color:var(--muted);font-size:13px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}
.card{display:flex;flex-direction:column;gap:4px;padding:14px 16px;background:var(--surface);border:1px solid var(--border);border-radius:12px;color:var(--text);box-shadow:var(--shadow);min-height:84px}
.card:hover{border-color:var(--accent);text-decoration:none}.card-title{font-weight:600}.card-text{font-size:13px;color:var(--muted)}
.read-first li{margin:.3em 0}
.stack th{width:170px;background:var(--surface-2)}
.legend{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.count{color:var(--muted);font-size:13px;margin-right:6px}
.phase{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:16px 18px;margin:16px 0;box-shadow:var(--shadow)}
.phase-head{display:flex;gap:14px;align-items:flex-start}.phase-head h2{border:0;margin:0;padding:0;font-size:19px}.phase-head p{margin:.2em 0 0;color:var(--muted);font-size:14px}
.phase-num{flex:none;width:36px;height:36px;border-radius:10px;background:var(--accent-soft);color:var(--accent);font-weight:700;display:flex;align-items:center;justify-content:center}
.blocks{list-style:none;margin:12px 0 0;padding:0;display:grid;gap:8px}
.block{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;padding:10px 12px;border:1px solid var(--border);border-radius:10px}
.block a{display:flex;gap:10px;color:var(--text);font-weight:600}.block-id{color:var(--accent);font-variant-numeric:tabular-nums}
.block-meta{display:flex;gap:6px;align-items:flex-start;justify-content:flex-end}
.block-features{grid-column:1/-1;font-size:13px;color:var(--muted)}
.filter{width:100%;max-width:420px;height:44px;padding:0 12px;border:1px solid var(--border);border-radius:10px;background:var(--surface);color:var(--text);font-size:15px;margin:8px 0}
footer{max-width:880px;margin:48px auto 0;padding-top:16px;border-top:1px solid var(--border);font-size:13px;color:var(--muted)}
.scrim{display:none}
@media (max-width:1279px){.layout{grid-template-columns:var(--sidebar) minmax(0,1fr)}.toc{display:none}}
@media (max-width:900px){
.layout{grid-template-columns:minmax(0,1fr)}
.menu-btn{display:inline-flex}
.sidebar{position:fixed;top:60px;left:0;bottom:0;width:min(320px,86vw);z-index:30;transform:translateX(-100%);transition:transform .2s ease;height:auto}
body.nav-open .sidebar{transform:none;box-shadow:0 8px 24px rgba(16,24,40,.25)}
body.nav-open .scrim{display:block;position:fixed;inset:60px 0 0 0;background:rgba(0,0,0,.3);z-index:25}
.brand span{display:none}.search{width:auto;flex:1}.search kbd{display:none}
.tiles{grid-template-columns:repeat(2,1fr)}h1{font-size:26px}
}
@media (max-width:600px){.brand{display:none}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
@media print{.topbar,.sidebar,.toc{display:none}.layout{display:block}article[hidden]{display:none}}
</style>
</head>
<body data-source-digest="%%DIGEST%%">
<header class="topbar">
  <button class="iconbtn menu-btn" type="button" aria-label="Open navigation" aria-expanded="false" id="menu">☰</button>
  <div class="brand"><b>Guestit Reservations</b><span>Documentation %%VERSION%% · %%COUNT%% documents</span></div>
  <div class="search" role="search">
    <input id="q" type="search" placeholder="Search the documentation" autocomplete="off" aria-label="Search the documentation" aria-controls="results">
    <kbd>/</kbd>
    <div class="results" id="results" hidden></div>
  </div>
  <button class="iconbtn" type="button" id="theme" aria-label="Switch light or dark theme">◐</button>
</header>
<div class="scrim" id="scrim"></div>
<div class="layout">
  <nav class="sidebar" id="sidebar" aria-label="Documentation">%%NAV%%</nav>
  <main id="main">
%%ARTICLES%%
    <footer>Generated from the repository on %%BUILT%% by <code>scripts/build_docs_site.py</code> · source digest <code>%%DIGEST%%</code>.
    This site documents the project; it is not the product's frontend.</footer>
  </main>
  <aside class="toc" id="toc" aria-label="On this page"></aside>
</div>
<script type="application/json" id="search-index">%%INDEX%%</script>
<script>
(function(){
  var articles = {};
  document.querySelectorAll("article.doc").forEach(function(a){ articles[a.dataset.path] = a; });
  var index = JSON.parse(document.getElementById("search-index").textContent);
  var current = null;
  var root = document.documentElement;
  try { var saved = localStorage.getItem("gr-docs-theme"); if (saved) root.setAttribute("data-theme", saved); } catch (e) {}
  document.getElementById("theme").addEventListener("click", function(){
    var dark = root.getAttribute("data-theme") === "dark" ||
      (!root.getAttribute("data-theme") && window.matchMedia("(prefers-color-scheme: dark)").matches);
    var next = dark ? "light" : "dark";
    root.setAttribute("data-theme", next);
    try { localStorage.setItem("gr-docs-theme", next); } catch (e) {}
  });
  function norm(s){ return (s || "").toLowerCase().replace(/[^a-z0-9]/g, ""); }
  function findAnchor(article, anchor){
    if (!anchor) return null;
    var el = article.querySelector('[id="' + anchor.replace(/"/g, "") + '"]');
    if (el) return el;
    var wanted = norm(anchor), found = null;
    article.querySelectorAll("h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]").forEach(function(h){
      if (!found && norm(h.id) === wanted) found = h;
    });
    return found;
  }
  function buildToc(article){
    var toc = document.getElementById("toc");
    var heads = article.querySelectorAll("h2[id],h3[id]");
    if (heads.length < 2) { toc.innerHTML = ""; return; }
    var html = "<b>On this page</b>";
    heads.forEach(function(h){
      var text = h.textContent.replace(/#$/, "");
      html += '<a class="' + (h.tagName === "H3" ? "l3" : "l2") + '" href="#/' + article.dataset.path + "::" + h.id + '">' +
        text.replace(/&/g,"&amp;").replace(/</g,"&lt;") + "</a>";
    });
    toc.innerHTML = html;
  }
  function route(){
    var hash = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    var parts = hash.split("::"), path = parts[0] || "overview", anchor = parts[1] || "";
    var article = articles[path] || articles["overview"];
    if (current !== article) {
      if (current) current.hidden = true;
      article.hidden = false;
      current = article;
      document.title = article.dataset.title + " — Guestit Reservations docs";
      buildToc(article);
    }
    document.querySelectorAll(".nav-link").forEach(function(a){
      var on = a.dataset.nav === article.dataset.path;
      a.classList.toggle("active", on);
      if (on) { a.setAttribute("aria-current", "page"); var d = a.closest("details"); if (d) d.open = true; }
      else a.removeAttribute("aria-current");
    });
    var target = findAnchor(article, anchor);
    if (target) target.scrollIntoView(); else window.scrollTo(0, 0);
    document.body.classList.remove("nav-open");
    document.getElementById("menu").setAttribute("aria-expanded", "false");
  }
  window.addEventListener("hashchange", route);
  route();
  var menu = document.getElementById("menu");
  menu.addEventListener("click", function(){
    var open = document.body.classList.toggle("nav-open");
    menu.setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.getElementById("scrim").addEventListener("click", function(){ document.body.classList.remove("nav-open"); });
  var q = document.getElementById("q"), results = document.getElementById("results"), selected = -1;
  function escapeHtml(s){ return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
  function highlight(text, terms){
    var out = escapeHtml(text);
    terms.forEach(function(t){
      if (t.length < 2) return;
      out = out.replace(new RegExp("(" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig"), "<mark>$1</mark>");
    });
    return out;
  }
  function search(query){
    var terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    var hits = [];
    index.forEach(function(page){
      var title = page.t.toLowerCase();
      page.s.forEach(function(sec){
        var head = (sec.h || "").toLowerCase(), text = (sec.x || "").toLowerCase(), score = 0, all = true;
        terms.forEach(function(t){
          var inHead = head.indexOf(t) >= 0, inTitle = title.indexOf(t) >= 0, at = text.indexOf(t);
          if (!inHead && !inTitle && at < 0) { all = false; return; }
          score += (inHead ? 6 : 0) + (inTitle ? 3 : 0) + (at >= 0 ? 1 + Math.min(4, text.split(t).length - 1) * 0.3 : 0);
        });
        if (all) {
          var at = text.indexOf(terms[0]), start = Math.max(0, at - 60);
          var snippet = at >= 0 ? (start > 0 ? "…" : "") + sec.x.substr(start, 170) + "…" : "";
          hits.push({ p: page.p, a: sec.a, t: page.t, h: sec.h, s: snippet, score: score });
        }
      });
    });
    hits.sort(function(a, b){ return b.score - a.score; });
    return hits.slice(0, 30);
  }
  function show(){
    var query = q.value.trim();
    if (query.length < 2) { results.hidden = true; return; }
    var hits = search(query), terms = query.toLowerCase().split(/\s+/);
    selected = -1;
    if (!hits.length) { results.innerHTML = '<div class="none">No results for “' + escapeHtml(query) + '”.</div>'; results.hidden = false; return; }
    results.innerHTML = hits.map(function(h){
      return '<a href="#/' + h.p + (h.a ? "::" + h.a : "") + '"><span class="r-title">' + highlight(h.t, terms) + "</span>" +
        (h.h && h.h !== h.t ? ' <span class="r-sec">› ' + highlight(h.h, terms) + "</span>" : "") +
        (h.s ? '<span class="r-snip">' + highlight(h.s, terms) + "</span>" : "") + "</a>";
    }).join("");
    results.hidden = false;
  }
  q.addEventListener("input", show);
  q.addEventListener("keydown", function(e){
    var links = results.querySelectorAll("a");
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!links.length) return;
      e.preventDefault();
      selected = (selected + (e.key === "ArrowDown" ? 1 : -1) + links.length) % links.length;
      links.forEach(function(l, i){ l.classList.toggle("sel", i === selected); });
      links[selected].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && links.length) {
      e.preventDefault();
      location.hash = links[Math.max(0, selected)].getAttribute("href");
      results.hidden = true; q.blur();
    } else if (e.key === "Escape") { q.value = ""; results.hidden = true; q.blur(); }
  });
  results.addEventListener("click", function(e){ if (e.target.closest("a")) { results.hidden = true; } });
  document.addEventListener("click", function(e){ if (!e.target.closest(".search")) results.hidden = true; });
  document.addEventListener("keydown", function(e){
    if (e.key === "/" && document.activeElement.tagName !== "INPUT") { e.preventDefault(); q.focus(); }
  });
  document.querySelectorAll("input[data-filter]").forEach(function(input){
    var table = document.getElementById(input.dataset.filter);
    input.addEventListener("input", function(){
      var term = input.value.toLowerCase();
      table.querySelectorAll("tbody tr").forEach(function(tr){ tr.hidden = term && tr.textContent.toLowerCase().indexOf(term) < 0; });
    });
  });
})();
</script>
</body>
</html>
"""


if __name__ == "__main__":
    build(render_diagrams="--render" in sys.argv)
