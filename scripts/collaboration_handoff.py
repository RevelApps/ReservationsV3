#!/usr/bin/env python3
"""Prepare/check immutable Git handoffs. No network, commits or scheduling."""
import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess


ACTORS = {"22": "CODEX", "00": "CLAUDE", "02": "CODEX", "04": "CLAUDE", "06": "CODEX", "07": "CLAUDE",
          "08": "CLAUDE", "10": "CODEX", "12": "CLAUDE", "14": "CODEX", "16": "CLAUDE", "18": "CODEX",
          "20": "CLAUDE"}
HEADINGS = ("## Identity", "## Findings", "## Usability", "## Changes made", "## Peer review", "## Verification", "## Next peer prompt")
SHA = re.compile(r"[0-9a-f]{40}")


def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args], stderr=subprocess.PIPE)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def directory(cycle, slot):
    if dt.date.fromisoformat(cycle).isoformat() != cycle or slot not in ACTORS:
        raise ValueError("Invalid cycle or slot")
    return f"collaboration/handoffs/{cycle}/{slot}-{ACTORS[slot]}"


def commit(root, value):
    if not SHA.fullmatch(value):
        raise ValueError("Use a full 40-character commit SHA")
    if git(root, "rev-parse", "--verify", f"{value}^{{commit}}").decode().strip() != value:
        raise ValueError("Commit identity mismatch")
    return value


def ancestor(root, older, newer):
    git(root, "merge-base", "--is-ancestor", older, newer)


# Handoff records that may follow the sealed code commit. Everything else,
# including collaboration/control.json, the protocol, prompts and templates,
# is governed content: it belongs in the code commit and in the reviewed patch.
RECORDS = ("collaboration/handoffs/", "collaboration/STATUS.md", "collaboration/MORNING.md", "index.html")
SLOT_FILES = {"ready.json", "changes.patch"}


def metadata(path):
    return path.startswith(RECORDS[0]) or path in RECORDS[1:]


def changes(root, base, code):
    # Avoid recursively embedding previous handoff patches and generated sites.
    # The exact code SHA still identifies the complete tree for peer inspection.
    return git(root, "diff", "--binary", "--full-index", "--no-ext-diff", "--no-textconv", base, code,
               "--", ".", *(f":(exclude){p.rstrip('/')}" for p in RECORDS))


def sealed_slot(root, folder, code, revision, report):
    # A published slot is immutable: exactly one commit after the code adds it,
    # it holds only its own report, patch and receipt, and nothing rewrites it.
    if git(root, "ls-tree", "--name-only", "-z", code, "--", folder):
        raise ValueError("Slot artifacts already existed before the code seal")
    # Inspect the complete reachable path history: moving codeCommit forward,
    # or deleting the slot before resealing, must not erase a prior publication.
    touched = git(root, "log", "--full-history", "--format=%H", revision, "--", folder).split()
    if len(touched) != 1:
        raise ValueError("Slot artifacts were rewritten or published more than once")
    names = set(git(root, "ls-tree", "--name-only", f"{revision}:{folder}").decode().split("\n")) - {""}
    if names != SLOT_FILES | {PurePosixPath(report).name}:
        raise ValueError("Slot folder must contain exactly one report, its patch and its receipt")


def report_path(value, folder, actor):
    path = PurePosixPath(value)
    if path.parent.as_posix() != folder or not re.fullmatch(
        rf"{actor}_\d{{4}}-\d{{2}}-\d{{2}}_\d{{2}}-\d{{2}}-\d{{2}}_[+-]\d{{4}}\.md", path.name
    ):
        raise ValueError("Report must have the timestamped actor name inside the exact cycle/slot folder")
    return path.as_posix()


def report_check(data):
    text = data.decode("utf-8")
    if any(h not in text.splitlines() for h in HEADINGS):
        raise ValueError("Missing required report sections")


def prepare(root, cycle, slot, base, code, report):
    folder = directory(cycle, slot)
    base, code = commit(root, base), commit(root, code)
    ancestor(root, base, code)
    if git(root, "rev-parse", "HEAD").decode().strip() != code:
        raise ValueError("Outgoing code must be the current committed HEAD")
    dirty = git(root, "diff", "HEAD", "--name-only", "-z").split(b"\0")
    dirty += git(root, "ls-files", "--others", "--exclude-standard", "-z").split(b"\0")
    if any(p and not metadata(p.decode()) for p in dirty):
        raise ValueError("Commit application changes before preparing the handoff")
    report = report_path(report, folder, ACTORS[slot])
    target = (root / folder).resolve()
    if not target.is_relative_to(root.resolve()) or (root / report).is_symlink():
        raise ValueError("Handoff paths must remain inside the checkout")
    receipt_path = target / "ready.json"
    if receipt_path.exists() or (target / "changes.patch").exists():
        raise ValueError("Slot already prepared; do not overwrite immutable artifacts")
    data = (root / report).read_bytes()
    report_check(data)
    patch = changes(root, base, code)
    receipt = {
        "schemaVersion": 1, "cycle": cycle, "slot": slot, "actor": ACTORS[slot],
        "baseCommit": base, "codeCommit": code,
        "report": report, "reportSha256": digest(data),
        "patch": f"{folder}/changes.patch", "patchSha256": digest(patch),
    }
    # A partial local write is not publication. The next peer reads only a
    # committed receipt and verifies both artifacts against Git objects.
    with (target / "changes.patch").open("xb") as handle:
        handle.write(patch)
    with receipt_path.open("x", encoding="utf-8") as handle:
        json.dump(receipt, handle, indent=2)
        handle.write("\n")
    return {"status": "PREPARED_NOT_PUBLISHED", "receipt": f"{folder}/ready.json", "codeCommit": code}


def check(root, ref, cycle, slot):
    folder = directory(cycle, slot)
    if ref.startswith("-"):
        raise ValueError("Invalid Git ref")
    revision = git(root, "rev-parse", "--verify", f"{ref}^{{commit}}").decode().strip()
    if git(root, "rev-parse", "--is-shallow-repository").strip() == b"true":
        raise ValueError("Full Git history is required to verify slot immutability")
    try:
        receipt = json.loads(git(root, "show", f"{revision}:{folder}/ready.json"))
    except subprocess.CalledProcessError:
        raise ValueError(f"No committed receipt {folder}/ready.json at {ref} ({revision})") from None
    for key, expected in (("schemaVersion", 1), ("cycle", cycle), ("slot", slot), ("actor", ACTORS[slot])):
        if receipt.get(key) != expected:
            raise ValueError(f"Receipt {key} does not match the requested handoff")
    base, code = commit(root, receipt["baseCommit"]), commit(root, receipt["codeCommit"])
    ancestor(root, base, code)
    ancestor(root, code, revision)
    after_code = git(root, "diff", "--name-only", "-z", code, revision, "--").split(b"\0")
    if any(p and not metadata(p.decode()) for p in after_code):
        raise ValueError("Application code changed after the sealed code commit")
    report = report_path(receipt["report"], folder, ACTORS[slot])
    if receipt["patch"] != f"{folder}/changes.patch":
        raise ValueError("Patch must be in the same slot directory")
    for field, path in (("report", report), ("patch", receipt["patch"])):
        data = git(root, "show", f"{revision}:{path}")
        if digest(data) != receipt[f"{field}Sha256"]:
            raise ValueError(f"{field} hash mismatch")
        if field == "report":
            report_check(data)
        elif data != changes(root, base, code):
            raise ValueError("Patch does not match the actual Git code diff")
    sealed_slot(root, folder, code, revision, report)
    return {"status": "VALID_COMMITTED_HANDOFF", "handoffCommit": revision, "receipt": f"{folder}/ready.json", **receipt}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    prep = sub.add_parser("prepare")
    verify = sub.add_parser("check")
    for child in (prep, verify):
        child.add_argument("--cycle", required=True)
        child.add_argument("--slot", required=True, choices=ACTORS)
    prep.add_argument("--base", required=True)
    prep.add_argument("--code", required=True)
    prep.add_argument("--report", required=True)
    verify.add_argument("--ref", required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent
    try:
        if args.command == "prepare":
            result = prepare(root, args.cycle, args.slot, args.base, args.code, args.report)
        else:
            result = check(root, args.ref, args.cycle, args.slot)
        print(json.dumps(result, indent=2))
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"Handoff rejected: {exc}\n")


if __name__ == "__main__":
    main()
