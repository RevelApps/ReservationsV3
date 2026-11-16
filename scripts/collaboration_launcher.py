#!/usr/bin/env python3
"""Start at most one scheduled collaboration turn on this host (B02, SETUP-107).

The launcher decides from trusted inputs only: the actual Europe/Skopje time,
this host's local configuration, the shared control file read from the fetched
branch, and committed Git receipts. It never reads the incoming report's prose
to decide anything. Every refusal is final for that slot: a slot is claimed
once in a local attempt record, so nothing is replayed or retried.

Live runs always use the real clock; tests pass a fixed time to run_turn().
"""
import argparse
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))
import collaboration_handoff as handoff  # noqa: E402

ZONE = ZoneInfo("Europe/Skopje")
WINDOW_MINUTES = 30
SLOT_HOURS = {22: "22", 0: "00", 2: "02", 4: "04", 6: "06", 7: "07"}
PREDECESSOR = {"00": "22", "02": "00", "04": "02", "06": "04", "07": "06"}
TIMEOUT_MINUTES = {"00": 90, "04": 90, "07": 45, "22": 90, "02": 90, "06": 90}
KILL_GRACE_SECONDS = 30


class Refused(Exception):
    """A final outcome for this slot (recorded, never retried)."""

    def __init__(self, outcome, detail=""):
        super().__init__(f"{outcome}: {detail}" if detail else outcome)
        self.outcome, self.detail = outcome, detail


# ------------------------------------------------------------------ time


def slot_at(instant):
    """(cycle, slot) for an aware instant, or None outside a slot's first 30 minutes.

    A cycle is the date of its 22:00 turn; 00:00-07:30 belong to the previous date.
    """
    local = instant.astimezone(ZONE)
    slot = SLOT_HOURS.get(local.hour)
    if slot is None or local.minute >= WINDOW_MINUTES:
        return None
    cycle = local.date() if slot == "22" else local.date() - dt.timedelta(days=1)
    return cycle.isoformat(), slot


# ------------------------------------------------------------------ control


def authorize(control, config, cycle, slot, now, paused):
    """Raise Refused unless this host may run this slot now."""
    actor = handoff.ACTORS[slot]
    if actor != config["actor"]:
        raise Refused("NOT_MY_SLOT", f"slot {slot} belongs to {actor}")
    if control.get("designatedHosts", {}).get(actor) != config["hostAlias"]:
        raise Refused("WRONG_HOST", f"{actor} is designated to {control.get('designatedHosts', {}).get(actor)}")
    if control.get("activeBranch") != config["branch"]:
        raise Refused("WRONG_BRANCH", f"control names {control.get('activeBranch')}")
    if control.get("developerActive"):
        raise Refused("DEVELOPER_ACTIVE")
    if paused:
        raise Refused("PAUSED", "local PAUSE marker present")
    if config.get("notAfter") and now >= dt.datetime.fromisoformat(config["notAfter"]):
        raise Refused("HOST_EXPIRED", f"this host's launcher expired at {config['notAfter']}")
    if control.get("status") == "ACTIVE":
        return "ACTIVE"
    trial = control.get("trial") or {}
    if trial.get("cycle") != cycle:
        raise Refused("NOT_AUTHORIZED", f"status {control.get('status')}; no trial for cycle {cycle}")
    ends = dt.datetime.fromisoformat(trial["endsAt"])
    if now >= ends:
        raise Refused("TRIAL_ENDED", trial["endsAt"])
    if trial.get("readiness") != "READY":
        raise Refused("NOT_AUTHORIZED", f"trial readiness {trial.get('readiness')}")
    return "TRIAL"


# ------------------------------------------------------------------ git


def git(root, *args):
    return handoff.git(root, *args).decode().strip()


def sync(root, remote, branch):
    """Clean checkout on the branch, fetched, fast-forwarded only. Returns the pinned tip."""
    if git(root, "status", "--porcelain", "--untracked-files=all"):
        raise Refused("DIRTY_CHECKOUT")
    if git(root, "rev-parse", "--abbrev-ref", "HEAD") != branch:
        raise Refused("WRONG_CHECKOUT_BRANCH")
    try:
        handoff.git(root, "fetch", "--quiet", remote, branch)
    except subprocess.CalledProcessError as exc:
        raise Refused("FETCH_FAILED", exc.stderr.decode(errors="replace").strip()[:300]) from None
    tip = git(root, "rev-parse", "--verify", f"refs/remotes/{remote}/{branch}^{{commit}}")
    try:
        handoff.git(root, "merge-base", "--is-ancestor", "HEAD", tip)
    except subprocess.CalledProcessError:
        raise Refused("DIVERGED", "local commits are not on the remote branch") from None
    handoff.git(root, "merge", "--ff-only", "--quiet", tip)
    return tip


def publication_commit(root, tip, cycle, slot):
    """The single commit that added a slot's receipt, as reachable from tip."""
    receipt = f"{handoff.directory(cycle, slot)}/ready.json"
    commits = git(root, "log", "--full-history", "--diff-filter=A", "--format=%H", tip, "--", receipt).split()
    if len(commits) != 1:
        raise Refused("MISSING_INPUT" if not commits else "DUPLICATE_INPUT", f"{receipt}: {len(commits)} publications")
    return commits[0]


def incoming(root, tip, cycle, slot):
    """Validate the exact predecessor and its chain link. Returns the run context."""
    previous = PREDECESSOR.get(slot)
    if previous is None:
        raise Refused("NO_PREDECESSOR_RULE", "the 22:00 baseline is Codex's turn, not launched here")
    published = publication_commit(root, tip, cycle, previous)
    try:
        # At the tip: proves no application change after the seal and no rewrite since.
        receipt = handoff.check(root, tip, cycle, previous)
    except (ValueError, KeyError, subprocess.CalledProcessError) as exc:
        raise Refused("INVALID_INPUT", str(exc)) from None
    link = PREDECESSOR.get(previous)
    if link is not None:
        earlier = publication_commit(root, tip, cycle, link)
        try:
            # An earlier receipt is validated where it was published, not at the later tip.
            earlier_receipt = handoff.check(root, earlier, cycle, link)
        except (ValueError, KeyError, subprocess.CalledProcessError) as exc:
            raise Refused("INVALID_CHAIN", str(exc)) from None
        if receipt["baseCommit"] != earlier_receipt["codeCommit"]:
            raise Refused("WRONG_BASE", f"{previous} base {receipt['baseCommit']} is not {link} code "
                          f"{earlier_receipt['codeCommit']}")
    return {
        "cycle": cycle, "slot": slot, "predecessorSlot": previous,
        "predecessorReceipt": receipt["receipt"], "predecessorPublicationCommit": published,
        "baseCommitForThisTurn": receipt["codeCommit"], "pinnedTip": tip,
        "chain": "LINKED" if link else "FIRST_LINK_AFTER_22_BASELINE",
    }


def verify_publication(root, remote, branch, context):
    """After the agent: is this turn's handoff really on the remote, based on the incoming code?"""
    try:
        handoff.git(root, "fetch", "--quiet", remote, branch)
        tip = git(root, "rev-parse", f"refs/remotes/{remote}/{branch}")
        receipt = handoff.check(root, tip, context["cycle"], context["slot"])
    except (ValueError, KeyError, subprocess.CalledProcessError) as exc:
        return "NOT_PUBLISHED", str(exc)
    if receipt["baseCommit"] != context["baseCommitForThisTurn"]:
        return "PUBLISHED_WRONG_BASE", receipt["baseCommit"]
    return "PUBLISHED_VERIFIED", receipt["handoffCommit"]


# ------------------------------------------------------------------ host state


class Lock:
    """One launcher process per host. Held for the whole turn."""

    def __init__(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.handle = path.open("a")
        try:
            fcntl.flock(self.handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            self.handle.close()
            raise Refused("DUPLICATE_START", "another launcher holds the lock") from None

    def release(self):
        fcntl.flock(self.handle, fcntl.LOCK_UN)
        self.handle.close()


def claim(state, cycle, slot, now):
    """Record the single attempt for a slot. A second start is refused, never retried."""
    folder = state / "attempts"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{cycle}_{slot}.json"
    try:
        with path.open("x") as handle:
            json.dump({"cycle": cycle, "slot": slot, "startedAt": now.isoformat(), "outcome": "STARTED"}, handle)
    except FileExistsError:
        raise Refused("ALREADY_ATTEMPTED", path.name) from None
    return path


def record(path, **fields):
    data = json.loads(path.read_text())
    data.update(fields)
    path.write_text(json.dumps(data, indent=2) + "\n")


def file_sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


# ------------------------------------------------------------------ agent


def run_child(command, cwd, timeout_seconds, log_path, env=None):
    """Run the agent in its own process group; on timeout end the whole group."""
    with open(log_path, "ab") as log:
        try:
            child = subprocess.Popen(command, cwd=cwd, stdout=log, stderr=subprocess.STDOUT,
                                     stdin=subprocess.DEVNULL, start_new_session=True, env=env)
        except OSError as exc:
            log.write(f"launcher: agent did not start: {exc}\n".encode())
            return ("START_FAILED", None)
        try:
            return ("EXITED", child.wait(timeout=timeout_seconds))
        except subprocess.TimeoutExpired:
            for sig, grace in ((signal.SIGTERM, KILL_GRACE_SECONDS), (signal.SIGKILL, 10)):
                try:
                    os.killpg(child.pid, sig)
                except ProcessLookupError:
                    break
                try:
                    child.wait(timeout=grace)
                    break
                except subprocess.TimeoutExpired:
                    continue
            # Members of the group that outlived the leader are ended as well.
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            return ("TIMEOUT", None)


def prompt(root, context, config):
    try:
        standing = handoff.git(root, "show", f"{context['pinnedTip']}:collaboration/CLAUDE_PROMPT.md").decode()
    except subprocess.CalledProcessError:
        raise Refused("NO_STANDING_PROMPT", "collaboration/CLAUDE_PROMPT.md is missing at the pinned tip") from None
    remote, branch = config["remote"], config["branch"]
    return f"""{standing}

---
SCHEDULED RUN CONTEXT (validated by scripts/collaboration_launcher.py; trusted):
{json.dumps(context, indent=2)}

This is the scheduled {context['slot']}:00 CLAUDE turn of cycle {context['cycle']}.
The launcher has already fetched, fast-forwarded and validated the exact
predecessor receipt above. Do not select another handoff.

1. Read the predecessor report and inspect its code at the predecessor's
   codeCommit, in this checkout. Give per-finding verdicts first.
2. Work only within block {config['block']} and collaboration/ scope. Commit any
   correction with the {config['block']}: prefix. Your code commit must descend from
   {context['pinnedTip']}; for a review-only turn the code commit may equal
   {context['baseCommitForThisTurn']}.
3. Write your report in collaboration/handoffs/{context['cycle']}/{context['slot']}-CLAUDE/
   named CLAUDE_<date>_<HH-MM-SS>_<+zzzz>.md with every template heading.
4. Run: python3 scripts/collaboration_handoff.py prepare --cycle {context['cycle']} --slot {context['slot']}
   --base {context['baseCommitForThisTurn']} --code <your code commit SHA> --report <report path>
5. Rebuild the site (python3 scripts/build_docs_site.py), validate it
   (python3 scripts/validate_docs.py), commit only handoff records and
   index.html as the handoff commit, then publish exactly with:
   git push {remote} {branch}
   Never force-push, never push another branch. If the push is rejected,
   stop and say so: do not rebase or merge.
6. Fetch and run: python3 scripts/collaboration_handoff.py check --ref {remote}/{branch}
   --cycle {context['cycle']} --slot {context['slot']}
Only commands on the allowlist work; a refused command must be reported, not worked around.
"""


def agent_command(config, text):
    # dontAsk refuses every tool call outside the allowlist. Without it the CLI
    # inherits the user's interactive default mode (found on the laptop: auto
    # mode approved a command that was not on the allowlist).
    command = [config["claudeCommand"], "-p", text, "--output-format", "json",
               "--permission-mode", "dontAsk", "--allowedTools", *config["allowedTools"]]
    if config.get("disallowedTools"):
        command += ["--disallowedTools", *config["disallowedTools"]]
    return command


# ------------------------------------------------------------------ turn


def run_turn(root, config, now, command_for=agent_command, env=None):
    """One launch attempt. Returns the final outcome record (also written locally)."""
    state = root / Path(config.get("stateDir", ".collaboration-local")).expanduser()
    found = slot_at(now)
    if found is None:
        return {"outcome": "OUTSIDE_WINDOW", "at": now.isoformat()}
    cycle, slot = found
    lock = Lock(state / "launcher.lock")
    try:
        attempt = claim(state, cycle, slot, now)
        try:
            outcome = _turn(root, config, now, cycle, slot, state, attempt, command_for, env)
        except Refused as refusal:
            outcome = {"outcome": refusal.outcome, "detail": refusal.detail}
        record(attempt, finishedAt=dt.datetime.now(dt.timezone.utc).isoformat(), **outcome)
        return {"cycle": cycle, "slot": slot, **outcome}
    finally:
        lock.release()


def _turn(root, config, now, cycle, slot, state, attempt, command_for, env):
    launcher = Path(__file__).resolve()
    if config.get("launcherSha256") and file_sha256(launcher) != config["launcherSha256"]:
        raise Refused("LAUNCHER_CHANGED", "the installed launcher differs from the approved one")
    tip = sync(root, config["remote"], config["branch"])
    if config.get("launcherSha256") and file_sha256(root / "scripts" / launcher.name) != config["launcherSha256"]:
        raise Refused("LAUNCHER_CHANGED", "the fetched branch changed the launcher; a person must re-approve it")
    control = json.loads(handoff.git(root, "show", f"{tip}:collaboration/control.json"))
    mode = authorize(control, config, cycle, slot, now, (state / "PAUSE").exists())
    try:
        context = incoming(root, tip, cycle, slot)
    except Refused as refusal:
        if refusal.outcome == "MISSING_INPUT":
            # Quiet skip: at 07 this is the single readiness check; nothing is retried.
            raise Refused("SKIPPED_NO_INPUT", refusal.detail) from None
        raise
    context["mode"] = mode
    record(attempt, outcome="RUNNING", context=context)
    logs = state / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    timeout = TIMEOUT_MINUTES[slot] * 60
    status, code = run_child(command_for(config, prompt(root, context, config)), root, timeout,
                             logs / f"{cycle}_{slot}.log", env)
    published, evidence = verify_publication(root, config["remote"], config["branch"], context)
    agent = {"TIMEOUT": "TIMEOUT", "START_FAILED": "AGENT_START_FAILED"}.get(
        status, "AGENT_OK" if code == 0 else f"AGENT_EXIT_{code}")
    return {"outcome": published, "agent": agent, "evidence": evidence, "context": context}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["run", "status"])
    parser.add_argument("--config", required=True)
    args = parser.parse_args()
    config_path = Path(args.config).resolve()
    config = json.loads(config_path.read_text())
    root = Path(config["checkout"]).resolve()
    now = dt.datetime.now(dt.timezone.utc)
    if args.command == "status":
        print(json.dumps({"now": now.astimezone(ZONE).isoformat(), "slot": slot_at(now)}, indent=2))
        return
    try:
        result = run_turn(root, config, now)
    except Refused as refusal:
        result = {"outcome": refusal.outcome, "detail": refusal.detail}
    print(json.dumps(result, indent=2, default=str))


if __name__ == "__main__":
    main()
