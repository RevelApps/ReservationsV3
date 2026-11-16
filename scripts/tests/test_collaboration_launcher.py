"""Launcher tests with real Git repositories: a bare remote, a writer clone and
the launcher's own checkout. The clock is passed to run_turn(); the live
launcher always uses the real time."""
import datetime as dt
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest
from unittest import mock

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
SPEC = importlib.util.spec_from_file_location("collaboration_launcher", HERE / "collaboration_launcher.py")
launcher = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(launcher)
handoff = launcher.handoff

CYCLE = "2026-11-16"
BRANCH = "feature/B02-github-collaboration"


def skopje(day, hour, minute=5):
    return dt.datetime(2026, 11, day, hour, minute, tzinfo=launcher.ZONE)


def control(**changes):
    data = {
        "status": "MIGRATION_PENDING", "activeBranch": BRANCH, "authorizedBlock": "B02", "developerActive": False,
        "designatedHosts": {"CODEX": "alex-imac", "CLAUDE": "slobodan-laptop"},
        "trial": {"cycle": CYCLE, "endsAt": "2026-11-17T08:00:00+01:00", "readiness": "READY"},
    }
    data.update(changes)
    return data


CONFIG = {"actor": "CLAUDE", "hostAlias": "slobodan-laptop", "branch": BRANCH, "remote": "origin",
          "block": "B02", "claudeCommand": "claude", "allowedTools": ["Read"]}


class TimeTest(unittest.TestCase):
    def test_slots_and_cycles(self):
        self.assertEqual(launcher.slot_at(skopje(16, 22)), (CYCLE, "22"))
        self.assertEqual(launcher.slot_at(skopje(17, 0)), (CYCLE, "00"))
        self.assertEqual(launcher.slot_at(skopje(17, 4, 29)), (CYCLE, "04"))
        self.assertEqual(launcher.slot_at(skopje(17, 7, 0)), (CYCLE, "07"))

    def test_only_the_first_30_minutes(self):
        for instant in (skopje(17, 0, 30), skopje(17, 7, 31), skopje(17, 3), skopje(16, 21, 59), skopje(17, 8)):
            with self.subTest(instant=instant):
                self.assertIsNone(launcher.slot_at(instant))

    def test_actual_local_time_not_utc(self):
        # 23:05 UTC is 00:05 in Skopje in November.
        self.assertEqual(launcher.slot_at(dt.datetime(2026, 11, 16, 23, 5, tzinfo=dt.timezone.utc)), (CYCLE, "00"))

    def test_daylight_saving_transitions(self):
        # Spring forward 2027-03-28: 02:00 does not exist, so slot 02 does not occur.
        before = dt.datetime(2027, 3, 28, 0, 59, tzinfo=dt.timezone.utc)  # 01:59 local
        self.assertIsNone(launcher.slot_at(before))
        self.assertIsNone(launcher.slot_at(before + dt.timedelta(minutes=10)))  # 03:09 local
        # Fall back 2026-10-25: 02:05 local occurs twice; both map to the same slot,
        # and the attempt record allows only one start (see HostStateTest).
        first = dt.datetime(2026, 10, 25, 0, 5, tzinfo=dt.timezone.utc)
        second = dt.datetime(2026, 10, 25, 1, 5, tzinfo=dt.timezone.utc)
        self.assertEqual(launcher.slot_at(first), launcher.slot_at(second))
        self.assertEqual(launcher.slot_at(first), ("2026-10-24", "02"))


class AuthorizeTest(unittest.TestCase):
    now = skopje(17, 0)

    def refused(self, outcome, data, slot="00", paused=False, config=CONFIG):
        with self.assertRaises(launcher.Refused) as caught:
            launcher.authorize(data, config, CYCLE, slot, self.now, paused)
        self.assertEqual(caught.exception.outcome, outcome)

    def test_ready_trial_and_active_are_allowed(self):
        self.assertEqual(launcher.authorize(control(), CONFIG, CYCLE, "00", self.now, False), "TRIAL")
        self.assertEqual(launcher.authorize(control(status="ACTIVE", trial=None), CONFIG, CYCLE, "00", self.now, False),
                         "ACTIVE")

    def test_refusals(self):
        self.refused("NOT_MY_SLOT", control(), slot="02")
        self.refused("WRONG_HOST", control(designatedHosts={"CLAUDE": "alex-imac"}))
        self.refused("WRONG_BRANCH", control(activeBranch="feature/B15-other"))
        self.refused("DEVELOPER_ACTIVE", control(developerActive=True))
        self.refused("PAUSED", control(), paused=True)
        self.refused("NOT_AUTHORIZED", control(trial={**control()["trial"], "readiness": "PENDING_LAUNCHER_AND_LAPTOP"}))
        self.refused("NOT_AUTHORIZED", control(trial={**control()["trial"], "cycle": "2026-11-15"}))
        self.refused("NOT_AUTHORIZED", control(trial=None))

    def test_local_expiry_overrides_shared_control(self):
        self.refused("HOST_EXPIRED", control(), config={**CONFIG, "notAfter": "2026-11-17T00:00:00+01:00"})
        self.refused("HOST_EXPIRED", control(status="ACTIVE"), config={**CONFIG, "notAfter": "2026-11-16T23:00:00+01:00"})

    def test_agent_command_is_restricted(self):
        command = launcher.agent_command({**CONFIG, "disallowedTools": ["WebFetch"]}, "text")
        self.assertEqual(command[:3], ["claude", "-p", "text"])
        self.assertIn("--allowedTools", command)
        self.assertEqual(command[command.index("--permission-mode") + 1], "dontAsk")
        self.assertIn("--disallowedTools", command)
        self.assertFalse(any("dangerously" in part or "bypass" in part for part in command))

    def test_trial_end(self):
        late = control(trial={**control()["trial"], "endsAt": "2026-11-17T00:00:00+01:00"})
        self.refused("TRIAL_ENDED", late)


class Repos(unittest.TestCase):
    """A bare remote, a writer that publishes handoffs, and the launcher's checkout."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="launcher with spaces ")
        self.addCleanup(self.tmp.cleanup)
        base = Path(self.tmp.name)
        self.remote = base / "remote.git"
        subprocess.run(["git", "init", "-q", "--bare", "-b", BRANCH, str(self.remote)], check=True)
        self.writer = self.clone("writer")
        (self.writer / "collaboration").mkdir()
        self.write_control(control())
        (self.writer / "collaboration" / "CLAUDE_PROMPT.md").write_text("standing prompt\n")
        (self.writer / "app.txt").write_text("start\n")
        self.git(self.writer, "add", "--all")
        self.git(self.writer, "commit", "-qm", "B02: baseline")
        self.git(self.writer, "push", "-q", "origin", f"HEAD:{BRANCH}")
        self.baseline = self.head(self.writer)
        self.box = self.clone("launcher box")
        self.git(self.box, "checkout", "-q", BRANCH)
        self.config = {**CONFIG, "checkout": str(self.box), "stateDir": ".collaboration-local"}
        (self.box / ".git" / "info" / "exclude").write_text(".collaboration-local/\n")

    def clone(self, name):
        path = Path(self.tmp.name) / name
        subprocess.run(["git", "clone", "-q", str(self.remote), str(path)], check=True, capture_output=True)
        for key, value in (("user.email", "t@example.invalid"), ("user.name", "T"), ("commit.gpgsign", "false")):
            self.git(path, "config", key, value)
        return path

    def git(self, root, *args):
        return handoff.git(root, *args).decode().strip()

    def head(self, root):
        return self.git(root, "rev-parse", "HEAD")

    def write_control(self, data):
        (self.writer / "collaboration" / "control.json").write_text(json.dumps(data))

    def publish(self, slot, base, change=True, cycle=CYCLE, push=True):
        """Writer publishes one slot: code commit, then the handoff commit."""
        if change:
            with (self.writer / "app.txt").open("a") as handle:
                handle.write(f"{cycle} {slot}\n")
            self.git(self.writer, "commit", "-qam", f"B02: {slot} code")
        code = self.head(self.writer)
        actor = handoff.ACTORS[slot]
        folder = handoff.directory(cycle, slot)
        (self.writer / folder).mkdir(parents=True)
        report = f"{folder}/{actor}_2026-11-17_00-10-00_+0100.md"
        (self.writer / report).write_text("\n".join(handoff.HEADINGS) + "\n")
        handoff.prepare(self.writer, cycle, slot, base, code, report)
        self.git(self.writer, "add", "--all")
        self.git(self.writer, "commit", "-qm", f"B02: {slot} handoff")
        if push:
            self.git(self.writer, "push", "-q", "origin", f"HEAD:{BRANCH}")
        return code

    def turn(self, when, command_for=None):
        fake = command_for or (lambda config, text: [sys.executable, "-c", "pass"])
        return launcher.run_turn(self.box, self.config, when, command_for=fake)


class ChainTest(Repos):
    def test_00_runs_on_the_completed_22_handoff(self):
        code22 = self.publish("22", self.baseline)
        result = self.turn(skopje(17, 0))
        self.assertEqual(result["context"]["predecessorSlot"], "22")
        self.assertEqual(result["context"]["baseCommitForThisTurn"], code22)
        self.assertEqual(result["agent"], "AGENT_OK")
        self.assertEqual(result["outcome"], "NOT_PUBLISHED")  # the fake agent publishes nothing

    def test_04_requires_the_exact_chain(self):
        code22 = self.publish("22", self.baseline)
        code00 = self.publish("00", code22)
        self.publish("02", code00)
        result = self.turn(skopje(17, 4))
        self.assertEqual(result["context"]["chain"], "LINKED")
        self.assertEqual(result["context"]["predecessorSlot"], "02")

    def test_wrong_base_is_refused_even_if_it_is_a_valid_ancestor(self):
        code22 = self.publish("22", self.baseline)
        self.publish("00", code22)
        self.publish("02", code22)  # skips Claude's 00 code: a valid ancestor, the wrong base
        self.assertEqual(self.turn(skopje(17, 4))["outcome"], "WRONG_BASE")

    def test_missing_input_is_a_quiet_skip(self):
        self.assertEqual(self.turn(skopje(17, 0))["outcome"], "SKIPPED_NO_INPUT")

    def test_older_cycle_is_never_a_substitute(self):
        self.publish("22", self.baseline, cycle="2026-11-15")
        self.assertEqual(self.turn(skopje(17, 0))["outcome"], "SKIPPED_NO_INPUT")

    def test_code_changed_after_the_predecessor_seal_is_refused(self):
        self.publish("22", self.baseline)
        (self.writer / "app.txt").write_text("unsealed change\n")
        self.git(self.writer, "commit", "-qam", "B02: later edit")
        self.git(self.writer, "push", "-q", "origin", f"HEAD:{BRANCH}")
        result = self.turn(skopje(17, 0))
        self.assertEqual(result["outcome"], "INVALID_INPUT")
        self.assertIn("after the sealed", result["detail"])

    def test_incomplete_handoff_is_refused(self):
        self.publish("22", self.baseline, push=False)
        folder = handoff.directory(CYCLE, "22")
        self.git(self.writer, "rm", "-q", f"{folder}/changes.patch")
        self.git(self.writer, "commit", "-qm", "B02: lose the patch")
        self.git(self.writer, "push", "-q", "origin", f"HEAD:{BRANCH}")
        self.assertEqual(self.turn(skopje(17, 0))["outcome"], "INVALID_INPUT")

    def test_shared_controls_come_from_the_fetched_branch(self):
        self.publish("22", self.baseline)
        self.write_control(control(developerActive=True))
        self.git(self.writer, "commit", "-qam", "B02: developer active")
        self.git(self.writer, "push", "-q", "origin", f"HEAD:{BRANCH}")
        self.assertEqual(self.turn(skopje(17, 0))["outcome"], "DEVELOPER_ACTIVE")

    def test_outside_window_starts_nothing(self):
        self.publish("22", self.baseline)
        self.assertEqual(self.turn(skopje(17, 0, 45))["outcome"], "OUTSIDE_WINDOW")
        self.assertFalse((self.box / ".collaboration-local" / "attempts").exists())


class CheckoutTest(Repos):
    def test_dirty_checkout_is_refused(self):
        self.publish("22", self.baseline)
        (self.box / "app.txt").write_text("local edit\n")
        self.assertEqual(self.turn(skopje(17, 0))["outcome"], "DIRTY_CHECKOUT")

    def test_diverged_checkout_is_refused(self):
        self.publish("22", self.baseline)
        (self.box / "local.txt").write_text("x\n")
        self.git(self.box, "add", "local.txt")
        self.git(self.box, "commit", "-qm", "B02: local only")
        self.assertEqual(self.turn(skopje(17, 0))["outcome"], "DIVERGED")

    def test_fast_forward_to_the_pinned_tip(self):
        self.publish("22", self.baseline)
        result = self.turn(skopje(17, 0))
        self.assertEqual(self.head(self.box), result["context"]["pinnedTip"])

    def test_changed_launcher_requires_a_person(self):
        self.publish("22", self.baseline)
        self.config["launcherSha256"] = "0" * 64
        self.assertEqual(self.turn(skopje(17, 0))["outcome"], "LAUNCHER_CHANGED")


class HostStateTest(Repos):
    def test_second_start_of_a_slot_is_refused(self):
        self.publish("22", self.baseline)
        self.assertEqual(self.turn(skopje(17, 0))["agent"], "AGENT_OK")
        with self.assertRaises(launcher.Refused) as caught:
            self.turn(skopje(17, 0, 20))
        self.assertEqual(caught.exception.outcome, "ALREADY_ATTEMPTED")

    def test_07_checks_exactly_once(self):
        first = self.turn(skopje(17, 7))
        self.assertEqual(first["outcome"], "SKIPPED_NO_INPUT")
        # The 06 handoff arrives later: no retry within the window.
        code22 = self.publish("22", self.baseline)
        code00 = self.publish("00", code22)
        code02 = self.publish("02", code00)
        code04 = self.publish("04", code02)
        self.publish("06", code04)
        with self.assertRaises(launcher.Refused) as caught:
            self.turn(skopje(17, 7, 20))
        self.assertEqual(caught.exception.outcome, "ALREADY_ATTEMPTED")
        record = json.loads((self.box / ".collaboration-local" / "attempts" / f"{CYCLE}_07.json").read_text())
        self.assertEqual(record["outcome"], "SKIPPED_NO_INPUT")

    def test_concurrent_launcher_is_refused(self):
        self.publish("22", self.baseline)
        lock = self.box / ".collaboration-local" / "launcher.lock"
        lock.parent.mkdir(parents=True)
        with lock.open("a") as held:
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(launcher.Refused) as caught:
                self.turn(skopje(17, 0))
            self.assertEqual(caught.exception.outcome, "DUPLICATE_START")
        # The refused start did not consume the slot.
        self.assertEqual(self.turn(skopje(17, 0))["agent"], "AGENT_OK")

    def test_pause_marker_stops_the_turn(self):
        self.publish("22", self.baseline)
        (self.box / ".collaboration-local").mkdir()
        (self.box / ".collaboration-local" / "PAUSE").write_text("")
        self.assertEqual(self.turn(skopje(17, 0))["outcome"], "PAUSED")


class ChildTest(unittest.TestCase):
    def test_timeout_ends_the_whole_process_group(self):
        with tempfile.TemporaryDirectory() as tmp:
            pidfile = Path(tmp) / "grandchild.pid"
            script = textwrap.dedent(f"""
                import subprocess, sys, time
                grandchild = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(600)"])
                open({str(pidfile)!r}, "w").write(str(grandchild.pid))
                time.sleep(600)
            """)
            original = launcher.KILL_GRACE_SECONDS
            launcher.KILL_GRACE_SECONDS = 2
            try:
                started = time.monotonic()
                status, _ = launcher.run_child([sys.executable, "-c", script], tmp, 2, Path(tmp) / "log")
            finally:
                launcher.KILL_GRACE_SECONDS = original
            self.assertEqual(status, "TIMEOUT")
            self.assertLess(time.monotonic() - started, 30)
            pid = int(pidfile.read_text())
            time.sleep(0.5)
            with self.assertRaises(ProcessLookupError):
                os.kill(pid, 0)

    def test_agent_that_cannot_start(self):
        with tempfile.TemporaryDirectory() as tmp:
            status, _ = launcher.run_child([str(Path(tmp) / "no-such-claude")], tmp, 5, Path(tmp) / "log")
            self.assertEqual(status, "START_FAILED")

    def test_live_timeouts(self):
        self.assertEqual(launcher.TIMEOUT_MINUTES["00"], 90)
        self.assertEqual(launcher.TIMEOUT_MINUTES["04"], 90)
        self.assertEqual(launcher.TIMEOUT_MINUTES["07"], 45)


class PublicationTest(Repos):
    def test_prompt_carries_the_validated_context(self):
        code22 = self.publish("22", self.baseline)
        seen = {}

        def capture(config, text):
            seen["text"] = text
            return [sys.executable, "-c", "pass"]

        self.turn(skopje(17, 0), command_for=capture)
        self.assertIn("standing prompt", seen["text"])
        self.assertIn(code22, seen["text"])
        self.assertIn("git push origin " + BRANCH, seen["text"])
        self.assertNotIn("--force", seen["text"])

    def test_agent_publication_is_verified_on_the_remote(self):
        code22 = self.publish("22", self.baseline)
        script = textwrap.dedent(f"""
            import pathlib, subprocess, sys
            sys.path.insert(0, {str(HERE)!r})
            import collaboration_handoff as h
            root = pathlib.Path.cwd()
            g = lambda *a: subprocess.run(["git", *a], cwd=root, check=True, capture_output=True)
            (root / "app.txt").write_text("claude fix\\n"); g("commit", "-qam", "B02: claude fix")
            code = subprocess.run(["git", "rev-parse", "HEAD"], cwd=root, capture_output=True, text=True).stdout.strip()
            folder = h.directory({CYCLE!r}, "00"); (root / folder).mkdir(parents=True)
            report = folder + "/CLAUDE_2026-11-17_00-12-00_+0100.md"
            (root / report).write_text("\\n".join(h.HEADINGS) + "\\n")
            h.prepare(root, {CYCLE!r}, "00", {code22!r}, code, report)
            g("add", "--all"); g("commit", "-qm", "B02: claude handoff"); g("push", "-q", "origin", {BRANCH!r})
        """)
        for key, value in (("user.email", "t@example.invalid"), ("user.name", "T"), ("commit.gpgsign", "false")):
            self.git(self.box, "config", key, value)
        result = self.turn(skopje(17, 0), command_for=lambda config, text: [sys.executable, "-c", script])
        self.assertEqual(result["agent"], "AGENT_OK")
        self.assertEqual(result["outcome"], "PUBLISHED_VERIFIED")

    def test_governed_prompt_change_stops_before_the_agent(self):
        self.publish("22", self.baseline)
        seen = {}

        def capture(config, text):
            seen["text"] = text
            return [sys.executable, "-c", "pass"]

        (self.writer / "collaboration" / "CLAUDE_PROMPT.md").write_text("rewritten prompt\n")
        # A governed prompt change after the 22 seal must stop the turn before any agent starts.
        self.git(self.writer, "commit", "-qam", "B02: prompt")
        self.git(self.writer, "push", "-q", "origin", f"HEAD:{BRANCH}")
        result = self.turn(skopje(17, 0), command_for=capture)
        self.assertEqual(result["outcome"], "INVALID_INPUT")  # a governed edit after the 22 seal is refused
        self.assertNotIn("text", seen)


class CodexRegressionTest(Repos):
    """Independent reproductions against the launcher published in cea06ae."""

    def test_ready_trial_cannot_override_shared_stop_states(self):
        for status in ("PAUSED", "COMPLETE", "BLOCKED", "UNKNOWN", None):
            with self.subTest(status=status), self.assertRaises(launcher.Refused):
                launcher.authorize(control(status=status), CONFIG, CYCLE, "00", skopje(17, 0), False)

    def test_local_block_cannot_override_shared_scope(self):
        for block in (None, "B03"):
            with self.subTest(block=block), self.assertRaises(launcher.Refused):
                launcher.authorize(control(authorizedBlock=block), CONFIG, CYCLE, "00", skopje(17, 0), False)

    def test_active_cannot_override_trial_expiry_or_cycle(self):
        for trial in (
            {**control()["trial"], "endsAt": "2026-11-17T00:00:00+01:00"},
            {**control()["trial"], "cycle": "2026-11-15"},
        ):
            with self.subTest(trial=trial), self.assertRaises(launcher.Refused):
                launcher.authorize(control(status="ACTIVE", trial=trial), CONFIG, CYCLE, "00", skopje(17, 0), False)

    def test_04_cannot_accept_a_chain_with_no_22_baseline(self):
        code00 = self.publish("00", self.baseline)
        self.publish("02", code00)
        self.assertEqual(self.turn(skopje(17, 4))["outcome"], "SKIPPED_NO_INPUT")

    def test_04_rejects_a_wrong_base_further_back_in_the_chain(self):
        self.publish("22", self.baseline)
        code00 = self.publish("00", self.baseline)  # skips the actual 22 code
        self.publish("02", code00)
        self.assertEqual(self.turn(skopje(17, 4))["outcome"], "WRONG_BASE")

    def test_04_rejects_rewriting_an_older_report(self):
        code22 = self.publish("22", self.baseline)
        folder = self.writer / handoff.directory(CYCLE, "22")
        report = next(folder.glob("CODEX_*.md"))
        report.write_text(report.read_text() + "changed after publication\n")
        code00 = self.publish("00", code22)
        self.publish("02", code00)
        self.assertEqual(self.turn(skopje(17, 4))["outcome"], "INVALID_CHAIN")

    def sibling_publication(self):
        code22 = self.publish("22", self.baseline)
        published22 = self.head(self.writer)
        self.git(self.writer, "checkout", "-qb", "sibling", code22)
        self.publish("00", code22, push=False)
        # Simulate an external history rewrite in the disposable bare remote.
        # No production branch or remote is touched by this fixture.
        self.git(self.writer, "push", "-q", "origin", "HEAD:refs/heads/sibling")
        self.git(self.remote, "update-ref", f"refs/heads/{BRANCH}", self.head(self.writer))
        return code22, published22

    def test_incoming_code_must_descend_from_predecessor_publication(self):
        self.sibling_publication()
        tip = launcher.sync(self.box, "origin", BRANCH)
        with self.assertRaises(launcher.Refused) as caught:
            launcher.incoming(self.box, tip, CYCLE, "02")
        self.assertEqual(caught.exception.outcome, "MISSING_INPUT")

    def test_outgoing_code_must_descend_from_accepted_input(self):
        code22, published22 = self.sibling_publication()
        context = {"cycle": CYCLE, "slot": "00", "baseCommitForThisTurn": code22, "pinnedTip": published22}
        outcome, _ = launcher.verify_publication(self.box, "origin", BRANCH, context)
        self.assertEqual(outcome, "PUBLISHED_WRONG_ANCESTRY")

    def test_review_only_prompt_produces_a_preparable_handoff(self):
        code22 = self.publish("22", self.baseline)
        tip = launcher.sync(self.box, "origin", BRANCH)
        context = launcher.incoming(self.box, tip, CYCLE, "00")
        text = launcher.prompt(self.box, context, self.config)
        match = re.search(r"for a review-only turn the code commit may equal\s+([0-9a-f]{40})", text)
        self.assertIsNotNone(match, "Prompt must identify the review-only code commit")
        folder = handoff.directory(CYCLE, "00")
        (self.box / folder).mkdir(parents=True)
        report = folder + "/CLAUDE_2026-11-17_00-12-00_+0100.md"
        (self.box / report).write_text("\n".join(handoff.HEADINGS) + "\n")
        handoff.prepare(self.box, CYCLE, "00", code22, match.group(1), report)
        self.assertEqual((self.box / folder / "changes.patch").read_bytes(), b"")
        self.git(self.box, "add", "--all")
        self.git(self.box, "commit", "-qm", "B02: review-only handoff")
        self.git(self.box, "push", "-q", "origin", f"HEAD:{BRANCH}")
        self.assertEqual(launcher.verify_publication(self.box, "origin", BRANCH, context)[0],
                         "PUBLISHED_VERIFIED")

    def test_pause_is_rechecked_immediately_before_agent_start(self):
        self.publish("22", self.baseline)

        def pause_during_preparation(config, text):
            (self.box / ".collaboration-local" / "PAUSE").touch()
            return [sys.executable, "-c", "pass"]

        with mock.patch.object(launcher, "run_child", return_value=("EXITED", 0)) as child:
            result = self.turn(skopje(17, 0), command_for=pause_during_preparation)
        child.assert_not_called()
        self.assertEqual(result["outcome"], "PAUSED")

    def test_remote_change_during_preparation_stops_agent_start(self):
        self.publish("22", self.baseline)

        def move_remote(config, text):
            self.write_control(control(developerActive=True))
            self.git(self.writer, "commit", "-qam", "B02: developer resumes")
            self.git(self.writer, "push", "-q", "origin", f"HEAD:{BRANCH}")
            return [sys.executable, "-c", "pass"]

        with mock.patch.object(launcher, "run_child", return_value=("EXITED", 0)) as child:
            result = self.turn(skopje(17, 0), command_for=move_remote)
        child.assert_not_called()
        self.assertEqual(result["outcome"], "SOURCE_CHANGED")

    def test_preparation_cannot_cross_the_start_window(self):
        self.publish("22", self.baseline)
        with mock.patch.object(launcher, "run_child") as child:
            result = launcher.run_turn(self.box, self.config, skopje(17, 0, 29),
                                       command_for=lambda config, text: ["unused"],
                                       clock=lambda: skopje(17, 0, 30))
        child.assert_not_called()
        self.assertEqual(result["outcome"], "OUTSIDE_WINDOW")

    def test_local_expiry_is_rechecked_after_preparation(self):
        self.publish("22", self.baseline)
        self.config["notAfter"] = "2026-11-17T00:10:00+01:00"
        with mock.patch.object(launcher, "run_child") as child:
            result = launcher.run_turn(self.box, self.config, skopje(17, 0, 9),
                                       command_for=lambda config, text: ["unused"],
                                       clock=lambda: skopje(17, 0, 10))
        child.assert_not_called()
        self.assertEqual(result["outcome"], "HOST_EXPIRED")

    def test_dirty_checkout_during_preparation_is_preserved_and_stops_start(self):
        self.publish("22", self.baseline)
        work = self.box / "developer-work.txt"

        def edit(config, text):
            work.write_text("preserve this work\n")
            return ["unused"]

        with mock.patch.object(launcher, "run_child") as child:
            result = self.turn(skopje(17, 0), command_for=edit)
        child.assert_not_called()
        self.assertEqual(result["outcome"], "DIRTY_CHECKOUT")
        self.assertEqual(work.read_text(), "preserve this work\n")

    def test_checkout_move_during_preparation_stops_start(self):
        self.publish("22", self.baseline)

        def move(config, text):
            self.git(self.box, "checkout", "-qb", "developer-work")
            return ["unused"]

        with mock.patch.object(launcher, "run_child") as child:
            result = self.turn(skopje(17, 0), command_for=move)
        child.assert_not_called()
        self.assertEqual(result["outcome"], "SOURCE_CHANGED")
        self.assertEqual(self.git(self.box, "branch", "--show-current"), "developer-work")

    def test_valid_chain_reaches_07_including_review_only_turn(self):
        base = self.baseline
        for slot in ("22", "00", "02", "04", "06"):
            base = self.publish(slot, base, change=slot != "04")
        result = self.turn(skopje(17, 7))
        self.assertEqual(result["agent"], "AGENT_OK")
        self.assertEqual(result["outcome"], "NOT_PUBLISHED")  # fake agent does not publish
        self.assertEqual([link["slot"] for link in result["context"]["verifiedChain"]],
                         ["22", "00", "02", "04", "06"])


if __name__ == "__main__":
    unittest.main()
