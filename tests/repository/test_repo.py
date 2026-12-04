"""Behavioral regression tests for source integrity and the push gate."""

import importlib.util
import io
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("repo_gate", SOURCE / "scripts/repo.py")
gate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gate)


class RepositoryFixture(unittest.TestCase):
    def setUp(self):
        isolated_env = dict(os.environ)
        for key in ("GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_CONFIG", "GIT_CONFIG_COUNT"):
            isolated_env.pop(key, None)
        isolated_env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        env_patch = patch.dict(os.environ, isolated_env, clear=True)
        env_patch.start()
        self.addCleanup(env_patch.stop)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        for name in gate.repository_files(SOURCE):
            source = SOURCE / name
            if source.is_file():
                target = self.root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        # Avoid a user's global hook or signing settings in these isolated fixtures.
        gate.git(self.root, "config", "core.hooksPath", ".githooks")
        gate.git(self.root, "config", "commit.gpgsign", "false")
        # These disposable repositories must not outlive cleanup through detached Git jobs.
        gate.git(self.root, "config", "maintenance.auto", "false")
        gate.git(self.root, "config", "user.name", "Repository Gate Test")
        gate.git(self.root, "config", "user.email", "test@example.invalid")
        gate.git(self.root, "add", ".")
        gate.git(self.root, "commit", "-qm", "fixture")

    def change_json(self, name, mutate):
        path = self.root / gate.CONTEXT / name
        data = json.loads(path.read_text())
        mutate(data)
        path.write_text(json.dumps(data))

    def push_line(self, sha=None):
        return f"refs/heads/test {sha or gate.git(self.root, 'rev-parse', 'HEAD')} refs/heads/test {'0' * 40}\n"

    def test_complete_fixture_validates(self):
        gate.validate(self.root)

    def test_untrusted_exceptions_never_reach_console_or_report(self):
        marker = "synthetic-private-exception"

        class UnprintableError(Exception):
            def __str__(self):
                raise AssertionError("Exception must not be inspected")

        errors = [OSError(marker), ValueError(marker), KeyError(marker),
                  subprocess.CalledProcessError(7, [marker]), gate.GateError(marker),
                  RuntimeError(marker), UnprintableError()]
        for error in errors:
            with self.subTest(kind=type(error).__name__):
                stdout, stderr = io.StringIO(), io.StringIO()
                with redirect_stdout(stdout), redirect_stderr(stderr), patch.object(gate, "validate", side_effect=error):
                    self.assertEqual(gate.verify(self.root), 1)
                text = (self.root / "artifacts/repository-verification.json").read_text()
                self.assertNotIn(marker, text + stdout.getvalue() + stderr.getvalue())
                report = json.loads(text)
                self.assertEqual(report["error"], "Repository verification failed during repository assets.")
                self.assertEqual(report["exit_status"], 1)
                self.assertEqual(report["application_status"], "not-verified")
                stdout, stderr = io.StringIO(), io.StringIO()
                with redirect_stdout(stdout), redirect_stderr(stderr), patch.object(gate, "main", side_effect=error):
                    self.assertEqual(gate.run_cli(), 1)
                self.assertNotIn(marker, stdout.getvalue() + stderr.getvalue())
                self.assertIn("Repository command failed", stderr.getvalue())

    def test_untrusted_paths_links_and_metadata_have_safe_diagnostics(self):
        marker = "synthetic-private-value"
        readme = self.root / "README.md"
        original = readme.read_text()
        plan_path = self.root / gate.CONTEXT / "issues.json"
        original_plan = plan_path.read_text()
        unexpected = self.root / f"{marker}.txt"
        for kind, expected in [("path", "Outside verified"), ("link", "Broken local link"),
                               ("dependency", "Unknown dependency")]:
            with self.subTest(kind=kind):
                unexpected.unlink(missing_ok=True)
                readme.write_text(original)
                plan_path.write_text(original_plan)
                if kind == "path":
                    unexpected.write_text("synthetic fixture")
                elif kind == "link":
                    readme.write_text(original + f"\n[broken]({marker})\n")
                else:
                    plan = json.loads(original_plan)
                    plan["issues"][0]["deps"].append(marker)
                    plan_path.write_text(json.dumps(plan))
                stdout, stderr = io.StringIO(), io.StringIO()
                with redirect_stdout(stdout), redirect_stderr(stderr):
                    self.assertEqual(gate.verify(self.root), 1)
                text = (self.root / "artifacts/repository-verification.json").read_text()
                self.assertIn(expected, text)
                self.assertIn("ref-sha256:", text)
                self.assertNotIn(marker, text + stdout.getvalue() + stderr.getvalue())
                unexpected.unlink(missing_ok=True)
                readme.write_text(original)
                plan_path.write_text(original_plan)

    def test_source_marker_diagnostic_does_not_expose_private_filename(self):
        private_name = "synthetic-private-filename"
        credential = "ghp_" + "D" * 36
        (self.root / "src" / f"{private_name}.ts").write_text(f"// {credential}\n")
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            self.assertEqual(gate.verify(self.root), 1)
        text = (self.root / "artifacts/repository-verification.json").read_text()
        for marker in (private_name, credential):
            self.assertNotIn(marker, text + stdout.getvalue() + stderr.getvalue())
        self.assertIn("github-token", text)
        self.assertIn("ref-sha256:", text)

    def test_cli_unknown_command_does_not_echo_untrusted_argument(self):
        marker = "synthetic-private-argument"
        result = subprocess.run([sys.executable, "scripts/repo.py", marker],
                                cwd=self.root, capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("Unknown command", result.stderr)
        self.assertNotIn(marker, result.stdout + result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_cli_git_failure_does_not_echo_private_path(self):
        marker = "synthetic-private-git-path"
        env = dict(os.environ, GIT_DIR=str(self.root / marker))
        result = subprocess.run([sys.executable, "scripts/repo.py", "verify"],
                                cwd=self.root, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        text = (self.root / "artifacts/repository-verification.json").read_text()
        self.assertNotIn(marker, text + result.stdout + result.stderr)
        self.assertIn("revision identification", text)
        self.assertNotIn("Traceback", result.stderr)

    def test_report_write_failure_is_safe_and_cannot_pass(self):
        marker = "synthetic-private-filesystem-error"
        for earlier_failure in (True, False):
            with self.subTest(earlier_failure=earlier_failure):
                stdout, stderr = io.StringIO(), io.StringIO()
                suite = unittest.TestSuite([unittest.FunctionTestCase(lambda: None)])
                with redirect_stdout(stdout), redirect_stderr(stderr), patch.object(
                        gate, "validate", side_effect=ValueError(marker) if earlier_failure else None), patch.object(
                        gate.unittest.defaultTestLoader, "discover", return_value=suite), patch.object(
                        gate, "verify_application", return_value={"unitCoverage": {}, "journeys": {}}), patch.object(
                        gate, "scan_artifacts", return_value={"status": "passed"}), patch.object(
                        Path, "write_text", side_effect=OSError(marker)):
                    self.assertEqual(gate.verify(self.root), 1)
                self.assertIn("Repository verification report could not be written.", stderr.getvalue())
                self.assertNotIn(marker, stdout.getvalue() + stderr.getvalue())
                self.assertNotIn("PASS", stdout.getvalue())

    def test_source_credential_marker_fails_without_echoing_value(self):
        marker = "ghp_" + "A" * 36
        source = self.root / "src/session.ts"
        source.write_text(source.read_text() + f"\n// {marker}\n")
        with self.assertRaises(gate.GateError) as caught:
            gate.validate(self.root)
        self.assertIn("github-token", str(caught.exception))
        self.assertIn("ref-sha256:96998a2148aa", str(caught.exception))
        self.assertNotIn(marker, str(caught.exception))
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            self.assertEqual(gate.verify(self.root), 1)
        report = (self.root / "artifacts/repository-verification.json").read_text()
        self.assertIn("github-token", report)
        self.assertNotIn(marker, report + stdout.getvalue() + stderr.getvalue())

    def test_untracked_private_key_marker_fails_without_echoing_value(self):
        marker = "-----BEGIN " + "PRIVATE KEY-----"
        source = self.root / "src/new-adapter.ts"
        source.write_text(f"// {marker}\n")
        with self.assertRaises(gate.GateError) as caught:
            gate.validate(self.root)
        self.assertIn("private-key", str(caught.exception))
        self.assertIn("ref-sha256:", str(caught.exception))
        self.assertNotIn(marker, str(caught.exception))

    def test_generated_artifact_marker_blocks_safe_upload(self):
        marker = "ghp_" + "B" * 36
        artifact = self.root / "artifacts/failure-trace.log"
        artifact.parent.mkdir(exist_ok=True)
        artifact.write_text(f"Provider failed: {marker}\n")
        result = subprocess.run(
            [sys.executable, "scripts/repo.py", "scan-artifacts"],
            cwd=self.root, capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 1)
        self.assertIn("credential candidate", result.stderr)
        self.assertIn("ref-sha256:", result.stderr)
        self.assertNotIn(marker, result.stdout + result.stderr)

    def test_compressed_trace_marker_blocks_artifact_publication(self):
        marker = "ghp_" + "Z" * 36
        private_entry = "synthetic-private-member-note.txt"
        artifact = self.root / "artifacts/browser-results/trace.zip"
        artifact.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(artifact, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr(private_entry, f"Synthetic private note: {marker}\n")
        result = subprocess.run(
            [sys.executable, "scripts/repo.py", "scan-artifacts"],
            cwd=self.root, capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 1)
        self.assertIn("credential candidate", result.stderr)
        self.assertIn("ref-sha256:", result.stderr)
        self.assertNotIn(marker, result.stdout + result.stderr)
        self.assertNotIn(private_entry, result.stdout + result.stderr)

    def test_zip_scan_accepts_safe_trace_and_catches_boundary_spanning_marker(self):
        artifact = self.root / "artifacts/browser-results/trace.zip"
        artifact.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(artifact, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("trace.events", "Synthetic browser actions only.")
        result = gate.scan_artifacts(self.root)
        self.assertEqual(result["files_scanned"], 1)
        self.assertEqual(result["archive_entries_scanned"], 1)
        marker = "ghp_" + "Y" * 36
        with zipfile.ZipFile(artifact, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("trace.events", b"A" * (64 * 1024 - 2) + b" " + marker.encode())
        with self.assertRaises(gate.GateError) as caught:
            gate.scan_artifacts(self.root)
        self.assertIn("credential candidate", str(caught.exception))
        self.assertNotIn(marker, str(caught.exception))

    def test_zip_scan_denies_unsafe_entries_and_nested_archives(self):
        artifact = self.root / "artifacts/browser-results/trace.zip"
        artifact.parent.mkdir(parents=True, exist_ok=True)
        link = zipfile.ZipInfo("private-link")
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for name, payload, expected in [
            ("../synthetic-private-path.txt", b"safe", "Unsafe ZIP entry path"),
            ("C:/synthetic-private-path.txt", b"safe", "Unsafe ZIP entry path"),
            (link, b"target", "Unsafe ZIP entry type"),
            ("nested.zip", b"safe", "Nested archive is unsupported"),
            ("hidden.txt", b"PK\x03\x04nested", "Nested archive is unsupported"),
            ("hidden.txt", b"\x1f\x8bnested", "Nested archive is unsupported"),
        ]:
            with self.subTest(expected=expected, name=str(name)):
                with zipfile.ZipFile(artifact, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                    archive.writestr(name, payload)
                with self.assertRaises(gate.GateError) as caught:
                    gate.scan_artifacts(self.root)
                self.assertIn(expected, str(caught.exception))
                self.assertNotIn("synthetic-private-path", str(caught.exception))

    def test_zip_scan_denies_malformed_encrypted_and_corrupt_traces(self):
        artifact = self.root / "artifacts/browser-results/trace.zip"
        artifact.parent.mkdir(parents=True, exist_ok=True)
        artifact.write_bytes(b"not a ZIP archive")
        with self.assertRaisesRegex(gate.GateError, "Unreadable ZIP artifact"):
            gate.scan_artifacts(self.root)
        with zipfile.ZipFile(artifact, "w", compression=zipfile.ZIP_STORED) as archive:
            archive.writestr("trace.events", b"ordinary synthetic trace")
        original = artifact.read_bytes()
        encrypted = bytearray(original)
        local = encrypted.index(b"PK\x03\x04")
        central = encrypted.index(b"PK\x01\x02")
        encrypted[local + 6] |= 1
        encrypted[central + 8] |= 1
        artifact.write_bytes(encrypted)
        with self.assertRaisesRegex(gate.GateError, "Encrypted ZIP entry"):
            gate.scan_artifacts(self.root)
        corrupt = original.replace(b"ordinary synthetic trace", b"ordinary synthetic tracE", 1)
        artifact.write_bytes(corrupt)
        with self.assertRaisesRegex(gate.GateError, "Unreadable ZIP artifact"):
            gate.scan_artifacts(self.root)

    def test_zip_scan_denies_unsupported_archive_formats(self):
        artifact = self.root / "artifacts/browser-results/trace.zip"
        artifact.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(artifact, "w", compression=zipfile.ZIP_BZIP2) as archive:
            archive.writestr("trace.events", b"ordinary synthetic trace")
        with self.assertRaisesRegex(gate.GateError, "Unsupported ZIP compression"):
            gate.scan_artifacts(self.root)
        artifact.unlink()
        nested = self.root / "artifacts/browser-results/trace.gz"
        nested.write_bytes(b"\x1f\x8bsynthetic compressed payload")
        with self.assertRaisesRegex(gate.GateError, "Unsupported compressed artifact"):
            gate.scan_artifacts(self.root)
        nested.unlink()
        disguised = self.root / "artifacts/browser-results/trace.log"
        disguised.write_bytes(b"\x1f\x8bsynthetic compressed payload")
        with self.assertRaisesRegex(gate.GateError, "Unsupported compressed artifact"):
            gate.scan_artifacts(self.root)
        marker = "ghp_" + "Q" * 36
        with zipfile.ZipFile(disguised, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("hidden.events", marker)
        with self.assertRaises(gate.GateError) as caught:
            gate.scan_artifacts(self.root)
        self.assertIn("credential candidate", str(caught.exception))
        self.assertNotIn(marker, str(caught.exception))

    def test_zip_scan_enforces_member_total_and_entry_count_limits(self):
        artifact = self.root / "artifacts/browser-results/trace.zip"
        artifact.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(artifact, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("trace-one.events", b"12345")
            archive.writestr("trace-two.events", b"12345")
        for limit, value, expected in [
            ("MAX_ZIP_MEMBER_BYTES", 4, "ZIP entry exceeds size limit"),
            ("MAX_ZIP_TOTAL_BYTES", 9, "ZIP artifact exceeds expanded size limit"),
            ("MAX_ZIP_MEMBERS", 1, "ZIP central directory exceeds supported bounds"),
            ("MAX_ZIP_CENTRAL_BYTES", 1, "ZIP central directory exceeds supported bounds"),
            ("MAX_ARTIFACT_BYTES", 1, "Verification artifact exceeds size limit"),
        ]:
            with self.subTest(limit=limit), patch.object(gate, limit, value):
                with self.assertRaisesRegex(gate.GateError, expected):
                    gate.scan_artifacts(self.root)

    def test_artifact_scan_keeps_safe_failure_traces_and_rejects_unsafe_files(self):
        with self.assertRaisesRegex(gate.GateError, "artifacts missing"):
            gate.scan_artifacts(self.root)
        artifact = self.root / "artifacts/failure-trace.log"
        artifact.parent.mkdir(exist_ok=True)
        artifact.write_text("Synthetic assertion failed; no private value.\n")
        self.assertEqual(gate.scan_artifacts(self.root)["files_scanned"], 1)
        artifact.unlink()
        artifact.symlink_to(self.root / "src/session.ts")
        with self.assertRaisesRegex(gate.GateError, "symlink is unsafe"):
            gate.scan_artifacts(self.root)

    def test_artifact_filename_marker_is_not_disclosed(self):
        marker = "ghp_" + "C" * 36
        artifact = self.root / "artifacts" / f"{marker}.log"
        artifact.parent.mkdir(exist_ok=True)
        artifact.write_text("safe content\n")
        with self.assertRaises(gate.GateError) as caught:
            gate.scan_artifacts(self.root)
        self.assertIn("ref-sha256:", str(caught.exception))
        self.assertNotIn(marker, str(caught.exception))

    def test_owner_deploy_only_actions(self):
        workflows = {p.name for p in (self.root / ".github/workflows").glob("*.yml")}
        self.assertEqual(workflows, {"deploy-azure.yml"})
        workflow = (self.root / ".github/workflows/deploy-azure.yml").read_text()
        self.assertNotIn("workflow_run:", workflow)
        self.assertNotIn("repository-checks", workflow)
        self.assertNotIn("make verify", workflow)
        self.assertIn("branches: [main]", workflow)

    def test_local_circle_capacity_change_requires_reviewed_gate_update(self):
        path = self.root / "assets/docs/content/circles/preview-circles.json"
        circles = json.loads(path.read_text())
        circles[0]["capacity"] = 16
        path.write_text(json.dumps(circles))
        with self.assertRaisesRegex(gate.GateError, "Invalid local circle metadata or capacity"):
            gate.validate(self.root)

    def test_event_fixture_rejects_invalid_dates_duplicate_versions_and_unsafe_metadata(self):
        path = self.root / "assets/docs/content/events/preview-events.json"
        original = json.loads(path.read_text())
        gate.validate_event_previews(self.root)
        mutations = [
            lambda rows: rows.append(dict(rows[0])),
            lambda rows: rows[0].update(startsAt="2030-02-30T05:00:00.000Z"),
            lambda rows: rows[0].update(startsAt="2030-11-03T01:00:00-04:00"),
            lambda rows: rows[0].update(endsAt=rows[0]["startsAt"]),
            lambda rows: rows[0].update(endsAt="2020-01-01T00:00:00.000Z"),
            lambda rows: rows[0].update(version=True),
            lambda rows: rows[0].update(status="current"),
            lambda rows: rows[1].update(status="replaced"),
            lambda rows: rows[0].update(fixtureCapacity=-1),
            lambda rows: rows[0].update(fixtureCapacity=True),
            lambda rows: rows[0].update(localRegistration="enabled"),
            lambda rows: rows[0].update(localRegistration=1),
            lambda rows: rows[0].update(localRegistration=None),
            lambda rows: rows[0].update(seatsRemaining=12),
            lambda rows: rows[0].update(goals=["career-admission"]),
            lambda rows: rows[0].update(domainTags=["invalid"]),
            lambda rows: rows[0].update(itRoles=["invalid"]),
            lambda rows: rows[0].update(agenda=[]),
            lambda rows: rows[0].update(title=" "),
            lambda rows: rows[0].update(id="../../escape"),
        ]
        for mutate in mutations:
            with self.subTest(mutate=mutate):
                rows = json.loads(json.dumps(original))
                mutate(rows)
                path.write_text(json.dumps(rows))
                with self.assertRaises(gate.GateError):
                    gate.validate_event_previews(self.root)
        for invalid in [[], {}, [None]]:
            path.write_text(json.dumps(invalid))
            with self.assertRaises(gate.GateError):
                gate.validate_event_previews(self.root)

    def test_fixture_commits_do_not_start_background_maintenance(self):
        trace = self.root / "artifacts/git-trace.jsonl"
        trace.parent.mkdir(exist_ok=True)
        env = dict(os.environ, GIT_TRACE2_EVENT=str(trace))
        subprocess.run(["git", "-C", str(self.root), "commit", "--allow-empty", "-qm", "probe"],
                       env=env, check=True)
        events = [json.loads(line) for line in trace.read_text().splitlines()]
        children = [event.get("argv", []) for event in events if event.get("event") == "child_start"]
        self.assertFalse(any("maintenance" in argv or "gc" in argv for argv in children), children)

    def test_archive_corruption_is_detected(self):
        path = self.root / gate.ARCHIVE / "outputs/contractor-platform/00-START-HERE.md"
        path.write_text(path.read_text() + "\nchanged")
        with self.assertRaisesRegex(gate.GateError, "checksum"):
            gate.validate_archive(self.root)

    def test_archive_missing_and_extra_files_fail(self):
        path = self.root / gate.ARCHIVE / "extra.txt"
        path.write_text("unexpected")
        with self.assertRaisesRegex(gate.GateError, "inventory"):
            gate.validate_archive(self.root)
        path.unlink()
        (self.root / gate.ARCHIVE / "outputs/contractor-platform/00-START-HERE.md").unlink()
        with self.assertRaisesRegex(gate.GateError, "Missing source"):
            gate.validate_archive(self.root)

    def test_archive_path_traversal_fails(self):
        self.change_json("source-manifest.json", lambda d: d["files"][0].update(path="../../outside"))
        with self.assertRaisesRegex(gate.GateError, "Unsafe"):
            gate.validate_archive(self.root)

    def test_archive_symlink_fails(self):
        path = self.root / gate.ARCHIVE / "outputs/contractor-platform/00-START-HERE.md"
        path.unlink()
        path.symlink_to(self.root / "README.md")
        with self.assertRaises(gate.GateError):
            gate.validate_archive(self.root)

    def test_unmeasured_application_source_fails_scope(self):
        for name in ("app/main.py", "src/hidden.js", "public/unreviewed.js", "assets/docs/application.js", "assets/docs/unreviewed.xlsx"):
            with self.subTest(name=name):
                path = self.root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("application")
                with self.assertRaisesRegex(gate.GateError, "Outside verified"):
                    gate.validate_scope(self.root, gate.repository_files(self.root))
                path.unlink()

    def test_local_learning_accepts_only_the_reviewed_assets(self):
        gate.validate_scope(self.root, gate.repository_files(self.root))
        for name in ("assets/docs/learning-design/reader/extra.mjs",
                     "assets/docs/learning-design/authoring/extra.html",
                     ".impeccable/injected.js",
                     "assets/docs/learning-design/reader/fonts/unreviewed.ttf"):
            with self.subTest(name=name):
                path = self.root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("unreviewed local executable")
                with self.assertRaisesRegex(gate.GateError, "Outside verified"):
                    gate.validate_scope(self.root, gate.repository_files(self.root))
                path.unlink()

    def test_local_learning_requires_complete_first_attempt_results(self):
        passing = {"retries": 0, "results": [{"name": "retains writing", "status": "passed"}]}
        self.assertEqual(gate.local_learning_results(passing, 1), 1)
        with self.assertRaises(gate.GateError):
            gate.local_learning_results(passing, 2)
        for report in ({}, {**passing, "retries": 1}, {**passing, "results": []},
                       {**passing, "results": passing["results"] * 2},
                       {**passing, "results": [{"name": "retains writing", "status": "failed"}]},
                       {**passing, "results": [{"name": "retains writing", "status": "skipped"}]}):
            with self.subTest(report=report), self.assertRaises(gate.GateError):
                gate.local_learning_results(report, 1)

    def test_local_learning_stops_its_server_when_a_browser_check_fails(self):
        servers = []
        make_server = gate.ThreadingHTTPServer

        def server(*args, **kwargs):
            instance = make_server(*args, **kwargs)
            servers.append(instance)
            return instance

        def run(command, **_kwargs):
            if command[1] != "--check" and any(str(part).endswith("/checks.mjs") for part in command):
                raise subprocess.CalledProcessError(1, command)
            return subprocess.CompletedProcess(command, 0)

        with patch.object(gate, "ThreadingHTTPServer", side_effect=server), patch.object(
                gate.subprocess, "run", side_effect=run), self.assertRaises(subprocess.CalledProcessError):
            gate.verify_local_learning(self.root)
        self.assertEqual(len(servers), 1)
        self.assertEqual(servers[0].socket.fileno(), -1)

    def test_infra_accepts_only_the_reviewed_terraform_files(self):
        gate.validate_scope(self.root, gate.repository_files(self.root))
        for name in ("infra/extra.tf", "infra/deploy.sh", "infra/modules/app/main.tf", "infra/terraform.tfvars"):
            with self.subTest(name=name):
                path = self.root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("unreviewed infra")
                with self.assertRaisesRegex(gate.GateError, "Outside verified"):
                    gate.validate_scope(self.root, gate.repository_files(self.root))
                path.unlink()

    def test_product_site_accepts_only_the_reviewed_static_assets(self):
        gate.validate(self.root)
        for name in ("site/extra.js", "site/tracker.html", "site/images/remote.svg"):
            with self.subTest(name=name):
                path = self.root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("unexpected site asset")
                with self.assertRaisesRegex(gate.GateError, "Outside verified"):
                    gate.validate(self.root)
                path.unlink()
        for name in ("site/index.html", "site/styles.css", "site/favicon.svg"):
            with self.subTest(missing=name):
                path = self.root / name
                original = path.read_bytes()
                path.unlink()
                try:
                    with self.assertRaisesRegex(gate.GateError, "Missing file or unsupported symlink"):
                        gate.validate(self.root)
                finally:
                    path.write_bytes(original)

    def test_product_site_rejects_executable_html_and_resource_embeds(self):
        page = self.root / "site/index.html"
        original = page.read_text()
        for payload in (
            '<script src="https://example.invalid/track.js"></script>',
            '<script type="module" src="./demo.js">sendData()</script>',
            '<script type="module" src="./other.js"></script>',
            '<script type="module" src="./demo.js"></script>',
            '<button type="submit">Send</button>',
            '<input type="password">',
            '<textarea rows="7" maxlength="9000"></textarea>',
            '<a href="https://engine.deepnative.io/collect">Collect</a>',
            '<a href="#preview" onclick="sendData()">Preview</a>',
            '<img src="https://example.invalid/pixel" alt="">',
            '<form action="https://example.invalid/collect"><input name="email"></form>',
            '<meta http-equiv="refresh" content="0;url=https://example.invalid">',
        ):
            with self.subTest(payload=payload):
                page.write_text(original.replace("</body>", payload + "</body>"))
                with self.assertRaisesRegex(gate.GateError, "Unsafe product site"):
                    gate.validate(self.root)
        page.write_text(original)

    def test_product_site_rejects_svg_script_and_css_remote_resources(self):
        icon = self.root / "site/favicon.svg"
        original_icon = icon.read_text()
        icon.write_text(original_icon.replace("</svg>", '<script>alert(1)</script></svg>'))
        with self.assertRaisesRegex(gate.GateError, "Unsafe product site"):
            gate.validate(self.root)
        icon.write_text(original_icon)
        css = self.root / "site/styles.css"
        original_css = css.read_text()
        css.write_text(original_css + '\n@import "https://example.invalid/track.css";\n')
        with self.assertRaisesRegex(gate.GateError, "Unsafe product site"):
            gate.validate(self.root)
        css.write_text(original_css)

    def test_plan_workbook_is_narrowly_allowed_and_rejects_external_relationships(self):
        workbook = self.root / gate.PLAN_WORKBOOK
        self.assertTrue(workbook.is_file())
        gate.validate_scope(self.root, gate.repository_files(self.root))
        gate.validate_capacity_workbook(self.root)
        with zipfile.ZipFile(workbook, "a") as archive:
            archive.writestr("xl/_rels/extra.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdX" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" TargetMode="External" Target="https://example.invalid"/></Relationships>')
        with self.assertRaisesRegex(gate.GateError, "External relationship"):
            gate.validate_capacity_workbook(self.root)

    def test_removing_application_gate_files_blocks_verification(self):
        files = gate.repository_files(self.root)
        for name in ("package-lock.json", "scripts/verify-app.mjs", "scripts/check-installed-deps.mjs", "scripts/verify-full-release.mjs", "vitest.config.ts", "tests/e2e/scenarios.json", "public/member-export.js"):
            with self.subTest(name=name), self.assertRaisesRegex(gate.GateError, "Required application"):
                gate.validate_scope(self.root, [f for f in files if f != name])

    def test_application_runner_requires_fresh_successful_revision_evidence(self):
        output = self.root / "artifacts/application-verification.json"
        output.parent.mkdir(exist_ok=True)
        output.write_text('{"stale": true}')
        with patch.object(gate, "run_application"), self.assertRaisesRegex(gate.GateError, "report missing"):
            gate.verify_application(self.root)
        metrics = {k: {"total": 100, "covered": 100, "skipped": 0} for k in ("statements", "branches", "functions", "lines")}
        report = {"exitStatus": 0, "scope": "initial-learning-v36", "revision": gate.state(self.root),
                  "commands": [{"command": "node scripts/check-installed-deps.mjs", "exitStatus": 0}],
                  "unitTests": {"passed": 1, "total": 1}, "integrationTests": {"passed": 1, "total": 1},
                  "unitCoverage": metrics, "journeys": {"passed": 1, "total": 1, "criticalPassed": 1, "criticalTotal": 1}}
        def write_report(*args, **kwargs):
            output.write_text(json.dumps(report))
        with patch.object(gate, "run_application", side_effect=write_report):
            report["commands"] = []
            with self.assertRaisesRegex(gate.GateError, "dependency prerequisite"):
                gate.verify_application(self.root)
            report["commands"] = [{"command": "node scripts/check-installed-deps.mjs", "exitStatus": 0}]
            self.assertEqual(gate.verify_application(self.root), report)
            report["revision"]["commit"] = "a" * 40
            with self.assertRaisesRegex(gate.GateError, "revision changed"):
                gate.verify_application(self.root)
            report["revision"] = gate.state(self.root)
            report["unitCoverage"]["branches"]["covered"] = 98
            with self.assertRaisesRegex(gate.GateError, "threshold failed"):
                gate.verify_application(self.root)

    def test_missing_setup_and_symlink_fail_scope(self):
        files = gate.repository_files(self.root)
        with self.assertRaisesRegex(gate.GateError, "Required setup"):
            gate.validate_scope(self.root, [f for f in files if f != "Makefile"])
        readme = self.root / "README.md"
        readme.unlink()
        readme.symlink_to(self.root / "AGENTS.md")
        with self.assertRaisesRegex(gate.GateError, "symlink"):
            gate.validate_scope(self.root, files)

    def test_unknown_dependency_and_cycle_fail(self):
        path = self.root / gate.CONTEXT / "issues.json"
        original = path.read_text()
        for dependency in ("MISSING-001", "ROADMAP"):
            with self.subTest(dependency=dependency):
                path.write_text(original)
                self.change_json("issues.json", lambda d: d["issues"][0].update(deps=[dependency]))
                with self.assertRaisesRegex(gate.GateError, "dependency|cycle"):
                    gate.validate_planning(self.root)

    def test_duplicate_ids_fail(self):
        self.change_json("issues.json", lambda d: d["issues"][1].update(id=d["issues"][0]["id"]))
        with self.assertRaisesRegex(gate.GateError, "unique"):
            gate.validate_planning(self.root)

    def test_model_label_mismatch_fails(self):
        self.change_json("model-recommendations.json", lambda d: d["issues"][0].update(labels=["model:gpt-5.6-sol"]))
        with self.assertRaisesRegex(gate.GateError, "Model labels"):
            gate.validate_planning(self.root)

    def test_unsupported_model_effort_fails(self):
        self.change_json("model-recommendations.json", lambda d: d["issues"][0].update(reasoning="none"))
        with self.assertRaisesRegex(gate.GateError, "Unexpected reasoning effort"):
            gate.validate_planning(self.root)

    def test_missing_acceptance_definition_fails(self):
        (self.root / gate.CONTEXT / "issue-bodies/ROADMAP.md").write_text("# No criteria")
        with self.assertRaisesRegex(gate.GateError, "AC/DoD"):
            gate.validate_planning(self.root)

    def test_role_permission_expansion_fails(self):
        path = self.root / ".codex/agents/dne-reviewer.toml"
        path.write_text(path.read_text().replace('"read-only"', '"workspace-write"'))
        with self.assertRaisesRegex(gate.GateError, "boundary"):
            gate.validate_agents_skills(self.root)

    def test_skill_discovery_and_invocation_failures(self):
        path = self.root / ".agents/skills/dne-handoff/agents/openai.yaml"
        path.write_text(path.read_text().replace("$dne-handoff", "a generic task"))
        with self.assertRaisesRegex(gate.GateError, "invoke"):
            gate.validate_agents_skills(self.root)

    def test_broken_local_links_fail_but_external_links_are_not_fetched(self):
        path = self.root / "README.md"
        path.write_text("[external](https://example.invalid/test) [anchor](#section)")
        gate.validate_links(self.root, ["README.md"])
        path.write_text("[missing](assets/docs/does-not-exist.md)")
        with self.assertRaisesRegex(gate.GateError, "Broken local link"):
            gate.validate_links(self.root, ["README.md"])

    def test_local_link_cannot_escape_repository(self):
        (self.root / "README.md").write_text("[outside](../)")
        with self.assertRaisesRegex(gate.GateError, "Broken local link"):
            gate.validate_links(self.root, ["README.md"])

    def test_bootstrap_is_idempotent(self):
        gate.bootstrap(self.root)
        gate.bootstrap(self.root)
        self.assertEqual(gate.git(self.root, "config", "--get", "core.hooksPath"), ".githooks")
        self.assertTrue(os.access(self.root / ".githooks/pre-push", os.X_OK))

    def test_bootstrap_preserves_foreign_hook_configuration(self):
        gate.git(self.root, "config", "core.hooksPath", "team-hooks")
        with self.assertRaisesRegex(gate.GateError, "conflicts"):
            gate.bootstrap(self.root)
        self.assertEqual(gate.git(self.root, "config", "--get", "core.hooksPath"), "team-hooks")

    def test_bootstrap_preserves_existing_active_hook(self):
        gate.git(self.root, "config", "--unset", "core.hooksPath")
        old_hook = self.root / ".git/hooks/pre-push"
        old_hook.write_text("#!/bin/sh\nexit 0\n")
        old_hook.chmod(0o755)
        with self.assertRaisesRegex(gate.GateError, "Existing active"):
            gate.bootstrap(self.root)
        self.assertEqual(old_hook.read_text(), "#!/bin/sh\nexit 0\n")

    def test_bootstrap_preserves_explicitly_disabled_hooks(self):
        gate.git(self.root, "config", "core.hooksPath", "")
        with self.assertRaisesRegex(gate.GateError, "conflicts"):
            gate.bootstrap(self.root)

    def test_clean_exact_revision_push_is_eligible(self):
        self.assertTrue(gate.validate_push(self.root, self.push_line()))

    def test_tracked_and_untracked_changes_block_push(self):
        for name in ("README.md", "new-file.txt"):
            with self.subTest(name=name):
                path = self.root / name
                previous = path.read_bytes() if path.exists() else None
                path.write_text("uncommitted")
                with self.assertRaisesRegex(gate.GateError, "clean checkout"):
                    gate.validate_push(self.root, self.push_line())
                if previous is None:
                    path.unlink()
                else:
                    path.write_bytes(previous)

    def test_other_ref_in_same_push_blocks_wrong_revision(self):
        with self.assertRaisesRegex(gate.GateError, "checked-out HEAD"):
            gate.validate_push(self.root, self.push_line() + self.push_line("a" * 40))

    def test_deletion_only_and_empty_push_have_no_code_to_test(self):
        self.assertFalse(gate.validate_push(self.root, self.push_line("0" * 40)))
        self.assertFalse(gate.validate_push(self.root, ""))

    def test_malformed_push_fails(self):
        for line in ("bad", "branch not-a-sha remote zero"):
            with self.subTest(line=line), self.assertRaisesRegex(gate.GateError, "Malformed"):
                gate.validate_push(self.root, line)

    def passed_receipt(self):
        revision = gate.state(self.root)
        artifacts = self.root / "artifacts"
        artifacts.mkdir(exist_ok=True)
        (artifacts / "repository-verification.json").write_text(json.dumps({**revision, "exit_status": 0}))
        (artifacts / "application-verification.json").write_text(json.dumps({"revision": revision, "exitStatus": 0}))
        gate.write_verification_receipt(self.root)

    def test_exact_unchanged_receipt_avoids_second_full_run(self):
        self.passed_receipt()
        with patch.object(gate, "verify", side_effect=AssertionError("duplicate full run")):
            self.assertEqual(gate.pre_push(self.root, self.push_line()), 0)

    def test_altered_report_receipt_requires_full_verification(self):
        self.passed_receipt()
        (self.root / "artifacts/application-verification.json").write_text('{"exitStatus":1}')
        with patch.object(gate, "verify", return_value=1) as verify, self.assertRaises(gate.GateError):
            gate.pre_push(self.root, self.push_line())
        verify.assert_called_once()

    def test_new_commit_cannot_reuse_receipt(self):
        self.passed_receipt()
        (self.root / "README.md").write_text("new source")
        gate.git(self.root, "add", "README.md")
        gate.git(self.root, "commit", "-qm", "new source")
        with patch.object(gate, "verify", return_value=1), self.assertRaises(gate.GateError):
            gate.pre_push(self.root, self.push_line())

    def test_failed_reports_cannot_create_receipt(self):
        self.passed_receipt()
        (self.root / "artifacts/repository-verification.json").write_text('{"exit_status":1}')
        with self.assertRaises(gate.GateError):
            gate.write_verification_receipt(self.root)

    def test_new_failed_gate_invalidates_previous_receipt(self):
        self.passed_receipt()
        with patch.object(gate, "validate", side_effect=gate.GateError("failed gate")):
            self.assertEqual(gate.verify(self.root), 1)
        self.assertFalse(gate.verification_receipt_path(self.root).exists())

    def browser_blobs(self, content=None, count=4):
        import hashlib
        directory = self.root / "artifacts/browser-shards/blobs"
        resources = directory / "resources"
        resources.mkdir(parents=True)
        trace = io.BytesIO()
        with zipfile.ZipFile(trace, "w") as archive:
            archive.writestr("test.trace", content or '{"type":"context-options"}')
        data = trace.getvalue()
        name = "resources/" + hashlib.sha1(data).hexdigest() + ".zip"
        (directory / name).write_bytes(data)
        for index in range(1, count + 1):
            with zipfile.ZipFile(directory / f"shard-{index}.zip", "w") as archive:
                archive.writestr("report.jsonl", json.dumps({"shard": index}) + "\n")
                archive.writestr(name, data)
        return directory, name

    def test_browser_blobs_preserve_originals_and_scan_all_expanded_content(self):
        directory, name = self.browser_blobs()
        with self.assertRaisesRegex(gate.GateError, "Nested archive"):
            gate.scan_artifacts(self.root)
        gate.preserve_browser_blobs(self.root, 4)
        self.assertEqual(gate.scan_artifacts(self.root)["status"], "passed")
        manifest = json.loads((directory.parent / "blob-manifest.json").read_text())
        self.assertEqual(len(manifest["archives"]), 4)
        vault = gate.verification_git_directory(self.root) / manifest["directory"]
        for index in range(1, 5):
            self.assertEqual(json.loads((directory / f"shard-{index}.jsonl").read_text()), {"shard": index})
            self.assertTrue((vault / f"shard-{index}.zip").is_file())
        self.assertTrue((directory / name).is_file())
        self.assertFalse(list(directory.glob("shard-*.zip")))

    def test_browser_packaging_accepts_complete_smaller_selected_count(self):
        directory, _ = self.browser_blobs(count=2)
        gate.preserve_browser_blobs(self.root, 2)
        manifest = json.loads((directory.parent / "blob-manifest.json").read_text())
        self.assertEqual(len(manifest["archives"]), 2)
        self.assertEqual(gate.scan_artifacts(self.root)["status"], "passed")

    def test_browser_blobs_reject_changed_or_unsafe_expanded_resources(self):
        directory, name = self.browser_blobs()
        (directory / name).write_bytes(b"changed")
        with self.assertRaises(gate.GateError):
            gate.preserve_browser_blobs(self.root, 4)
        self.assertEqual(len(list(directory.glob("shard-*.zip"))), 4)

    def test_expanded_browser_traces_still_reject_credential_markers(self):
        self.browser_blobs("ghp_" + "q" * 36)
        gate.preserve_browser_blobs(self.root, 4)
        with self.assertRaisesRegex(gate.GateError, "github-token"):
            gate.scan_artifacts(self.root)

    def test_browser_blobs_reject_path_traversal_before_moving_originals(self):
        directory, _ = self.browser_blobs()
        with zipfile.ZipFile(directory / "shard-1.zip", "a") as archive:
            archive.writestr("../escaped", "untrusted")
        with self.assertRaises(gate.GateError):
            gate.preserve_browser_blobs(self.root, 4)
        self.assertEqual(len(list(directory.glob("shard-*.zip"))), 4)
        self.assertFalse((self.root / "escaped").exists())

    def test_browser_blob_original_tampering_invalidates_receipt(self):
        self.browser_blobs()
        gate.preserve_browser_blobs(self.root, 4)
        self.passed_receipt()
        manifest = json.loads((self.root / "artifacts/browser-shards/blob-manifest.json").read_text())
        vault = gate.verification_git_directory(self.root) / manifest["directory"]
        (vault / "shard-1.zip").write_bytes(b"changed")
        self.assertFalse(gate.has_verification_receipt(self.root))

    def test_changed_test_group_configuration_invalidates_receipt(self):
        with patch.dict(os.environ, DNE_TEST_GROUPS="2"):
            self.passed_receipt()
        with patch.dict(os.environ, DNE_TEST_GROUPS="4"):
            self.assertFalse(gate.has_verification_receipt(self.root))

    def test_invalid_groups_fail_before_full_gate_resources(self):
        with patch.dict(os.environ, DNE_TEST_GROUPS="private-invalid-selection"), patch.object(gate, "validate") as validate:
            self.assertEqual(gate.verify(self.root), 1)
        validate.assert_not_called()
        report = (self.root / "artifacts/repository-verification.json").read_text()
        self.assertIn("Invalid test group count", report)
        self.assertNotIn("private-invalid-selection", report)

    def test_failed_verification_blocks_push(self):
        with patch.object(gate, "verify", return_value=1), self.assertRaisesRegex(gate.GateError, "verification failed"):
            gate.pre_push(self.root, self.push_line())

    def test_change_during_verification_blocks_push(self):
        def modifies_checkout(root):
            (root / "README.md").write_text("changed while testing")
            return 0
        with patch.object(gate, "verify", side_effect=modifies_checkout), self.assertRaisesRegex(gate.GateError, "changed during"):
            gate.pre_push(self.root, self.push_line())

    def test_successful_verification_allows_push(self):
        with patch.object(gate, "verify", return_value=0) as verify:
            self.assertEqual(gate.pre_push(self.root, self.push_line()), 0)
            verify.assert_called_once_with(self.root)

    def test_failed_report_is_explicit_and_does_not_invent_app_coverage(self):
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()), patch.object(gate, "validate", side_effect=gate.GateError("fixture failure")):
            self.assertEqual(gate.verify(self.root), 1)
        report = json.loads((self.root / "artifacts/repository-verification.json").read_text())
        self.assertEqual(report["exit_status"], 1)
        self.assertEqual(report["application_status"], "not-verified")
        self.assertIsNone(report["application_unit_coverage"])
        self.assertIsNone(report["application_e2e_journey_coverage"])

    def test_empty_test_collection_cannot_pass(self):
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()), patch.object(
                gate.unittest.defaultTestLoader, "discover", return_value=unittest.TestSuite()):
            self.assertEqual(gate.verify(self.root), 1)
        report = json.loads((self.root / "artifacts/repository-verification.json").read_text())
        self.assertIn("No repository tests", report["error"])

    def test_skipped_and_expected_failure_tests_cannot_pass(self):
        class IncompleteTests(unittest.TestCase):
            @unittest.skip("not implemented")
            def test_skipped(self):
                pass

            @unittest.expectedFailure
            def test_expected_failure(self):
                self.fail("known failure")

        for method in ("test_skipped", "test_expected_failure"):
            with self.subTest(method=method):
                suite = unittest.TestSuite([IncompleteTests(method)])
                with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()), patch.object(
                        gate.unittest.defaultTestLoader, "discover", return_value=suite):
                    self.assertEqual(gate.verify(self.root), 1)

    def test_time01_time04_verify_records_stage_timings_and_history_on_pass_and_failure(self):
        for failure, expected in ((None, ["repository assets", "repository tests", "application verification",
                                          "local learning verification", "artifact scan"]),
                                  (gate.GateError("synthetic"), ["repository assets", "repository tests",
                                                                 "application verification"])):
            with self.subTest(failed=failure is not None):
                suite = unittest.TestSuite([unittest.FunctionTestCase(lambda: None)])
                stdout = io.StringIO()
                with redirect_stdout(stdout), redirect_stderr(io.StringIO()), patch.object(
                        gate.unittest.defaultTestLoader, "discover", return_value=suite), patch.object(
                        gate, "verify_application", side_effect=failure,
                        return_value={"unitCoverage": {}, "journeys": {}}), patch.object(
                        gate, "verify_local_learning", return_value={"cases": {}}), patch.object(
                        gate, "scan_artifacts", return_value={"status": "passed"}), patch.object(
                        gate, "write_verification_receipt"):
                    self.assertEqual(gate.verify(self.root), 1 if failure else 0)
                report = json.loads((self.root / "artifacts/repository-verification.json").read_text())
                rows = report["stage_timings"]
                self.assertEqual([row["stage"] for row in rows], expected)
                self.assertTrue(all(row["started"] <= row["finished"] for row in rows))
                self.assertTrue(all(a["finished"] == b["started"] for a, b in zip(rows, rows[1:])))
                self.assertIn("Slowest:", stdout.getvalue())
        history = Path(gate.git(self.root, "rev-parse", "--git-common-dir"))
        history = (history if history.is_absolute() else self.root / history) / "dne-timings.jsonl"
        self.assertEqual([json.loads(line)["status"] for line in history.read_text().splitlines()],
                         ["passed", "failed"])
        self.assertFalse(list((self.root / "artifacts").glob("*timings*")))

    def test_repository_test_output_stays_private_on_pass_and_failure(self):
        marker = "synthetic-private-repository-test-output"

        def passing_test():
            print(marker)

        def failing_test():
            print(marker)
            raise AssertionError(marker)

        for test, expected_status in ((passing_test, 0), (failing_test, 1)):
            with self.subTest(test=test.__name__):
                suite = unittest.TestSuite([unittest.FunctionTestCase(test)])
                stdout, stderr = io.StringIO(), io.StringIO()
                with redirect_stdout(stdout), redirect_stderr(stderr), patch.object(
                        gate.unittest.defaultTestLoader, "discover", return_value=suite), patch.object(
                        gate, "verify_application", return_value={"unitCoverage": {}, "journeys": {}}), patch.object(
                        gate, "verify_local_learning", return_value={"cases": {"reader-checks": 1}}), patch.object(
                        gate, "scan_artifacts", return_value={"status": "passed"}), patch.object(
                        gate, "write_verification_receipt"):
                    self.assertEqual(gate.verify(self.root), expected_status)
                report = (self.root / "artifacts/repository-verification.json").read_text()
                self.assertNotIn(marker, report + stdout.getvalue() + stderr.getvalue())
                self.assertIn("Repository tests:", stdout.getvalue())
                if expected_status:
                    self.assertIn("Repository tests failed", report)

    def test_application_launcher_does_not_inherit_child_output(self):
        marker = "synthetic-private-application-child-output"
        bin_dir = self.root / "fake-bin"
        bin_dir.mkdir()
        npm = bin_dir / "npm"
        npm.write_text(f"#!/bin/sh\nprintf '{marker}\\n'\nprintf '{marker}\\n' >&2\nexit 7\n")
        npm.chmod(0o755)
        env = dict(os.environ, PATH=str(bin_dir) + os.pathsep + os.environ["PATH"])
        probe = subprocess.run(
            [sys.executable, "-c", "from pathlib import Path; import subprocess; "
             "from scripts.repo import run_application; "
             "\ntry: run_application(Path.cwd())\nexcept subprocess.CalledProcessError: print('failed')"],
            cwd=self.root, env=env, capture_output=True, text=True,
        )
        self.assertEqual(probe.returncode, 0)
        self.assertIn("failed", probe.stdout)
        self.assertNotIn(marker, probe.stdout + probe.stderr)

    def test_repository_output_boundary_contains_native_child_and_restores_console(self):
        marker = "synthetic-private-native-child-output"
        with tempfile.TemporaryFile(mode="w+") as captured:
            stdout_fd, stderr_fd = os.dup(1), os.dup(2)
            try:
                os.dup2(captured.fileno(), 1)
                os.dup2(captured.fileno(), 2)
                with gate.private_test_output():
                    subprocess.run([sys.executable, "-c", f"print('{marker}')"], check=True)
                os.write(1, b"console-restored\n")
            finally:
                os.dup2(stdout_fd, 1)
                os.dup2(stderr_fd, 2)
                os.close(stdout_fd)
                os.close(stderr_fd)
            captured.seek(0)
            result = captured.read()
        self.assertNotIn(marker, result)
        self.assertIn("console-restored", result)


class AzureRevisionSelection(unittest.TestCase):
    """Run the deployment selector locally; GitHub never runs this test."""
    SHA = "a" * 40
    OTHER_SHA = "b" * 40
    REPO = "deepnative/deep-native-engine"
    MAIN = f"repos/{REPO}/commits/main"

    def fixtures(self):
        return {self.MAIN: {"sha": self.SHA}}

    def execute(self, fixtures=None, **overrides):
        import textwrap
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            workflow = (SOURCE / ".github/workflows/deploy-azure.yml").read_text()
            step = workflow.split("      - name: Select the current main revision\n", 1)[1]
            body = step.split("        run: |\n", 1)[1].split("      - name: Check out the selected revision\n", 1)[0]
            (root / "selector.sh").write_text(textwrap.dedent(body))
            (root / "fixtures.json").write_text(json.dumps(fixtures or self.fixtures()))
            # No network or real token: endpoint-specific responses, with jq support
            # only for the original selector's fail-first reproduction.
            fake = root / "gh"
            fake.write_text("#!" + sys.executable + "\n" + textwrap.dedent('''\
                import json, os, sys
                from pathlib import Path
                root = Path(os.environ["DNE_FAKE_ROOT"])
                args = sys.argv[1:]
                endpoint = next((v for v in args if v.startswith("repos/")), "unknown")
                with (root / "calls.jsonl").open("a") as out:
                    out.write(json.dumps(args) + "\\n")
                fixtures = json.loads((root / "fixtures.json").read_text())
                state_path = root / "counts.json"
                counts = json.loads(state_path.read_text()) if state_path.exists() else {}
                index = counts.get(endpoint, 0)
                counts[endpoint] = index + 1
                state_path.write_text(json.dumps(counts))
                if endpoint not in fixtures:
                    print("unexpected fake endpoint", file=sys.stderr)
                    sys.exit(9)
                value = fixtures[endpoint]
                if isinstance(value, list):
                    value = value[min(index, len(value) - 1)]
                if isinstance(value, dict) and "__error__" in value:
                    print(value["__error__"], file=sys.stderr)
                    sys.exit(1)
                if "--jq" in args:
                    query = args[args.index("--jq") + 1]
                    if query == ".sha":
                        print(value["sha"])
                    else:
                        print(len([r for r in value["workflow_runs"]
                                   if r.get("head_sha") == "a" * 40 and r.get("conclusion") == "success"]))
                else:
                    print(value if isinstance(value, str) else json.dumps(value))
            '''))
            fake.chmod(0o755)
            env = dict(os.environ)
            for key in ("GH_TOKEN", "GH_AUTH_TOKEN", "GITHUB_TOKEN"):
                env.pop(key, None)
            env.update(PATH=str(root) + os.pathsep + env["PATH"], DNE_FAKE_ROOT=str(root),
                       GH_TOKEN="synthetic-no-real-credential", GITHUB_OUTPUT=str(root / "output"),
                       DNE_REPOSITORY=self.REPO, DNE_REPOSITORY_ID="7", DNE_EVENT_SHA=self.SHA,
                       DNE_EVENT_NAME="push", DNE_EVENT_RUN_ID="600", DNE_EVENT_ATTEMPT="1")
            env.update(DNE_REF="refs/heads/main")
            env.update(overrides)
            result = subprocess.run(["bash", str(root / "selector.sh")], env=env,
                                    text=True, capture_output=True, timeout=15)
            output = (root / "output").read_text() if (root / "output").exists() else ""
            calls = [json.loads(line) for line in (root / "calls.jsonl").read_text().splitlines()] if (root / "calls.jsonl").exists() else []
            return result, output, calls

    def test_selects_current_main_without_any_test_run_lookup(self):
        for event in ["push", "workflow_dispatch"]:
            result, output, calls = self.execute(DNE_EVENT_NAME=event)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(output, f"sha={self.SHA}\neligible=true\n")
            self.assertEqual(len(calls), 1)
            self.assertIn(self.MAIN, calls[0])

    def test_stale_main_skips_and_invalid_source_or_api_fails_closed(self):
        result, output, _ = self.execute(DNE_EVENT_SHA=self.OTHER_SHA)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(output, "eligible=false\n")
        for field, value in [("DNE_REF", "refs/heads/feature"), ("DNE_EVENT_NAME", "pull_request"),
                             ("DNE_EVENT_SHA", "bad"), ("DNE_REPOSITORY", "../bad")]:
            result, output, _ = self.execute(**{field: value})
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(output, "")
        result, output, _ = self.execute({self.MAIN: {"__error__": "private-failure"}})
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("private-failure", result.stdout + result.stderr)
        self.assertEqual(output, "")


class AzureReleasePreservation(unittest.TestCase):
    @staticmethod
    def release():
        spec = importlib.util.spec_from_file_location("azure_release", SOURCE / "scripts/azure-release.py")
        release = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(release)
        return release

    def app(self):
        r = self.release()
        return {
            "id": f"/subscriptions/{r.SUBSCRIPTION}/resourceGroups/{r.GROUP}/providers/Microsoft.App/containerApps/{r.APP}",
            "identity": {"userAssignedIdentities": {r.IDENTITY_ID: {}}},
            "properties": {
                "latestRevisionName": r.APP+"--0000001", "latestReadyRevisionName": r.APP+"--0000001",
                "configuration": {"ingress": {"external": True, "allowInsecure": False, "targetPort": 8080, "customDomains": [{"name": r.HOST, "bindingType": "SniEnabled", "certificateId": "/environments/owned/managedCertificates/mc-engine-deepnative-io"}]}},
                "template": {"scale": {"minReplicas": 1, "maxReplicas": 1}, "containers": [
                    {"name": "app", "image": r.REGISTRY+"/deepnative/app:0b0ee74-202610171227"},
                    {"name": "postgres", "image": "original-owned-postgres"},
                    {"name": "proxy", "image": r.REGISTRY+"/deepnative/proxy:0b0ee74-202610171227", "env": [{"name": "PUBLIC_HOST", "value": r.LEGACY}]}]},
            },
        }

    def receipt(self):
        import datetime
        r = self.release()
        instant = (datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(minutes=1)).isoformat()
        return {"version": 1, "sourceRevision": r.APP+"--0000001", "databaseHost": r.DATABASE_HOST, "databaseName": r.DATABASE, "managedIdentityClientId": r.IDENTITY, "sourceReplicaFingerprint": "c"*64, "snapshotSha256": "a"*64, "sourceManifestSha256": "b"*64, "restoredManifestSha256": "b"*64, "sourceObjectCount": 0, "targetObjectCount": 0, "missingPhysicalReferences": 0, "tokenHashesPreserved": True, "sourceFreezeConfirmed": True, "destinationAccessVerified": True, "frozenAt": instant, "restoredAt": instant}

    def test_hosted14_verified_restore_permits_only_durable_template_cutover(self):
        r = self.release()
        app = self.app()
        original = json.dumps(app, sort_keys=True)
        patch = r.prepare(app, "a"*40, self.receipt())
        self.assertEqual(set(patch), {"properties"})
        self.assertEqual(set(patch['properties']), {"template"})
        self.assertEqual(json.dumps(app, sort_keys=True), original, 'Do not mutate the read-back control-plane object.')
        containers = {c['name']: c for c in patch['properties']['template']['containers']}
        self.assertEqual(set(containers), {'app','proxy'})
        values = r.env_values(containers['app'])
        self.assertEqual(values['DNE_DATABASE_AUTH'], 'managed-identity')
        self.assertIn('sslmode=verify-full', values['DNE_DATABASE_URL'])
        self.assertTrue(r.digest(values['DNE_PRESERVATION_RECEIPT_SHA256']))
        self.assertEqual(values['DNE_PUBLIC_ORIGIN'], 'https://engine.deepnative.io')
        self.assertNotIn('configuration', patch['properties'], 'Never overwrite domain, certificate or secrets.')

    def test_hosted13_14_refuses_stale_divergent_or_unconfirmed_preservation(self):
        import datetime
        r = self.release()
        for change in [None, {}, {'restoredManifestSha256': 'c'*64}, {'missingPhysicalReferences': 1}, {'targetObjectCount': 1}, {'tokenHashesPreserved': False}, {'sourceFreezeConfirmed': False}, {'destinationAccessVerified': False}, {'sourceRevision':'unexpected'}, {'databaseHost':'attacker.example'}, {'managedIdentityClientId':'unexpected'}, {'snapshotSha256':'invalid'}, {'sourceObjectCount':True}, {'frozenAt': (datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(hours=1)).isoformat()}, {'restoredAt': (datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(hours=1)).isoformat()}]:
            with self.subTest(change=change), self.assertRaises((ValueError, KeyError, TypeError)):
                r.prepare(self.app(), 'a'*40, change if change is None or change == {} else dict(self.receipt(), **change))

    def test_hosted14_subsequent_image_roll_keeps_exact_durable_configuration(self):
        r = self.release()
        app = self.app()
        app['properties']['template'] = r.prepare(app, 'a'*40, self.receipt())['properties']['template']
        before = app['properties']['template']['containers'][0]
        patch = r.prepare(app, 'b'*40)
        after = patch['properties']['template']['containers'][0]
        self.assertEqual(after['image'], r.REGISTRY+'/deepnative/app:'+'b'*40)
        before_values = r.env_values(before); after_values = r.env_values(after)
        before_values.pop('DNE_RELEASE_REVISION'); after_values.pop('DNE_RELEASE_REVISION')
        self.assertEqual(before_values, after_values)
        self.assertEqual(len(patch['properties']['template']['containers']), 2)
        self.assertEqual(patch['properties']['template']['scale'], app['properties']['template']['scale'])
        with self.assertRaises(ValueError): r.prepare(app, 'b'*40, self.receipt())
        app['properties']['template']['containers'][0]['env'].append({'name':'DNE_DATABASE_URL', 'value':'unexpected-duplicate'})
        with self.assertRaises(ValueError): r.prepare(app, 'b'*40)

    def durable(self):
        r = self.release()
        app = self.app()
        app['properties']['template'] = r.prepare(app, 'a'*40, self.receipt())['properties']['template']
        return app

    def test_launch01_release_sets_launched_site_with_configured_cad_invoices(self):
        # LAUNCH-01 (#892, owner 30 Nov 2026): the hosted site is officially launched.
        # It is no longer the demo site, and invoices are real configured CAD invoices.
        # DNE_APP_MODE stays demo: no live AI provider (#783), not a demo site.
        r = self.release()
        self.assertEqual(r.INVOICE, {'DNE_INVOICE_MODE': 'configured', 'DNE_INVOICE_CURRENCY': 'CAD'})
        self.assertEqual(r.DEMO, {'DNE_DEMO_SITE': 'disabled', 'DNE_LAUNCH_CLEANUP': '892'})
        released = {**r.INVOICE, **r.DEMO}
        cutover = r.env_values(r.prepare(self.app(), 'a'*40, self.receipt())['properties']['template']['containers'][0])
        self.assertEqual({k: cutover[k] for k in released}, released)
        app = self.durable()
        app['properties']['template']['containers'][0]['env'] = [v for v in app['properties']['template']['containers'][0]['env'] if not v['name'].startswith('DNE_INVOICE_') and v['name'] not in r.DEMO]
        before = r.env_values(app['properties']['template']['containers'][0])
        after = r.env_values(r.prepare(app, 'b'*40)['properties']['template']['containers'][0])
        self.assertEqual({k: after[k] for k in released}, released)
        for key in ('DNE_RELEASE_REVISION', *released, *r.FEATURES): before.pop(key, None); after.pop(key)
        self.assertEqual(before, after, 'Invoice settings must not change any other app setting.')
        self.assertEqual(after['DNE_APP_MODE'], 'demo')

    def test_launch12_hosted_runtime_accepts_the_launch_release_and_runs_the_cleanup(self):
        # LAUNCH-12 (#892): the released app settings start the hosted app as the
        # launched site, with the one-time launch cleanup switched on.
        r = self.release()
        node = shutil.which('node')
        self.assertIsNotNone(node, 'Node is required by the application gate.')
        script = ("import { config } from './src/config.ts';"
                  "const s = config(process.env);"
                  "process.stdout.write(JSON.stringify({hosted: Boolean(s.hosted), demoSite: s.demoSite, launchCleanup: s.launchCleanup}));")
        env = {'PATH': os.environ['PATH'], **r.CONFIG, **r.INVOICE, **r.DEMO, **r.FEATURES}
        result = subprocess.run([node, '--input-type=module', '-e', script], cwd=SOURCE, env=env, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr[-500:])
        self.assertEqual(json.loads(result.stdout), {'hosted': True, 'demoSite': False, 'launchCleanup': True})

    def test_contrib01_release_enables_member_contribution_sharing(self):
        # CONTRIB-HOSTED-01 (#40, 4 Nov 2026): owner-chosen review contact on #97 lets
        # hosted members share accepted contributions with signed-in members.
        r = self.release()
        self.assertEqual(r.FEATURES['DNE_MEMBER_CONTRIBUTIONS'], 'enabled')
        cutover = r.env_values(r.prepare(self.app(), 'a'*40, self.receipt())['properties']['template']['containers'][0])
        self.assertEqual(cutover['DNE_MEMBER_CONTRIBUTIONS'], 'enabled')
        app = self.durable()
        container = app['properties']['template']['containers'][0]
        container['env'] = [v for v in container['env'] if v['name'] != 'DNE_MEMBER_CONTRIBUTIONS'] + [{'name': 'DNE_MEMBER_CONTRIBUTIONS', 'value': 'disabled'}]
        released = r.prepare(app, 'b'*40)['properties']['template']['containers'][0]
        names = [v['name'] for v in released['env']]
        self.assertEqual(names.count('DNE_MEMBER_CONTRIBUTIONS'), 1)
        self.assertEqual(r.env_values(released)['DNE_MEMBER_CONTRIBUTIONS'], 'enabled')
        self.assertRegex((SOURCE / 'infra/app.tf').read_text(), r'DNE_MEMBER_CONTRIBUTIONS +=  *"enabled"')

    def test_aho10_release_enables_private_assignment_handoff(self):
        # AHO-10 (#545, 3 Nov review finding 2): hosted members can make a private
        # feedback copy of an exact submitted assignment. Every release sets it.
        r = self.release()
        self.assertEqual(r.FEATURES['DNE_ASSIGNMENT_HANDOFF'], 'enabled')
        cutover = r.env_values(r.prepare(self.app(), 'a'*40, self.receipt())['properties']['template']['containers'][0])
        self.assertEqual(cutover['DNE_ASSIGNMENT_HANDOFF'], 'enabled')
        app = self.durable()
        container = app['properties']['template']['containers'][0]
        container['env'] = [v for v in container['env'] if v['name'] != 'DNE_ASSIGNMENT_HANDOFF'] + [{'name': 'DNE_ASSIGNMENT_HANDOFF', 'value': 'disabled'}]
        released = r.prepare(app, 'b'*40)['properties']['template']['containers'][0]
        self.assertEqual([v['name'] for v in released['env']].count('DNE_ASSIGNMENT_HANDOFF'), 1)
        self.assertEqual(r.env_values(released)['DNE_ASSIGNMENT_HANDOFF'], 'enabled')
        self.assertRegex((SOURCE / 'infra/app.tf').read_text(), r'DNE_ASSIGNMENT_HANDOFF +=  *"enabled"')

    def test_mcphost01_release_enables_agent_access(self):
        # MCPHOST-01/02 (#954, owner's answer 5 on #915, 4 Dec 2026): the hosted
        # site offers Agent access and answers /mcp. Every release sets it.
        r = self.release()
        self.assertEqual(r.FEATURES, {'DNE_MEMBER_CONTRIBUTIONS': 'enabled', 'DNE_ASSIGNMENT_HANDOFF': 'enabled', 'DNE_MCP': 'enabled'})
        cutover = r.env_values(r.prepare(self.app(), 'a'*40, self.receipt())['properties']['template']['containers'][0])
        self.assertEqual(cutover['DNE_MCP'], 'enabled')
        self.assertEqual(cutover['DNE_APP_MODE'], 'demo')
        for stale in ([{'name': 'DNE_MCP', 'value': 'disabled'}], []):
            app = self.durable()
            container = app['properties']['template']['containers'][0]
            container['env'] = [v for v in container['env'] if v['name'] != 'DNE_MCP'] + stale
            released = r.prepare(app, 'b'*40)['properties']['template']['containers'][0]
            self.assertEqual([v['name'] for v in released['env']].count('DNE_MCP'), 1)
            self.assertEqual(r.env_values(released)['DNE_MCP'], 'enabled')
            self.assertEqual(r.env_values(released)['DNE_APP_MODE'], 'demo')
        self.assertRegex((SOURCE / 'infra/app.tf').read_text(), r'DNE_MCP +=  *"enabled"')
        # Confirmation codes and call limits live in the process: one replica only.
        self.assertRegex((SOURCE / 'infra/app.tf').read_text(), r'min_replicas = 1\n +max_replicas = 1\n')
        node = shutil.which('node')
        self.assertIsNotNone(node, 'Node is required by the application gate.')
        script = ("import { config } from './src/config.ts';"
                  "const s = config(process.env);"
                  "process.stdout.write(JSON.stringify({hosted: Boolean(s.hosted), mcp: s.mcp}));")
        env = {'PATH': os.environ['PATH'], **r.CONFIG, **r.INVOICE, **r.DEMO, **r.FEATURES}
        result = subprocess.run([node, '--input-type=module', '-e', script], cwd=SOURCE, env=env, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr[-500:])
        self.assertEqual(json.loads(result.stdout), {'hosted': True, 'mcp': True})

    def test_terms06_database_declares_owner_30_day_backup_retention(self):
        # TERMS-06 (#12, owner decision 9 Nov 2026): database backups are kept 30 days.
        # Declarative only: deploy-azure.yml doesn't run Terraform, so an Azure apply sets it.
        durable = (SOURCE / 'infra/durable.tf').read_text()
        server = durable[durable.index('resource "azurerm_postgresql_flexible_server" "durable"'):]
        server = server[:server.index('\n}\n')]
        self.assertRegex(server, r'\n  backup_retention_days +=  *30\n')
        self.assertRegex(server, r'geo_redundant_backup_enabled +=  *false')

    def test_azinv02_release_replaces_stale_invoice_values_exactly_once(self):
        r = self.release()
        app = self.durable()
        env = [v for v in app['properties']['template']['containers'][0]['env'] if not v['name'].startswith('DNE_INVOICE_')]
        env += [{'name': 'DNE_INVOICE_MODE', 'value': 'disabled'}, {'name': 'DNE_INVOICE_ISSUER', 'value': 'stale'}]
        app['properties']['template']['containers'][0]['env'] = env
        container = r.prepare(app, 'b'*40)['properties']['template']['containers'][0]
        names = [v['name'] for v in container['env']]
        self.assertEqual(len(names), len(set(names)))
        self.assertEqual({k: r.env_values(container)[k] for k in r.INVOICE}, r.INVOICE)
        # Earlier invoice values do not linger: the issuer comes from its record.
        self.assertNotIn('DNE_INVOICE_ISSUER', names)
        self.assertEqual(names.count('DNE_INVOICE_CURRENCY'), 1)
        proxy = r.prepare(app, 'b'*40)['properties']['template']['containers'][1]
        self.assertFalse(any(v['name'].startswith('DNE_INVOICE_') for v in proxy.get('env', [])))

    def test_testpay02_release_never_enables_signed_test_events(self):
        r = self.release()
        source = (SOURCE / 'scripts/azure-release.py').read_text()
        self.assertNotIn('DNE_TEST_PROVIDER', source)
        container = r.prepare(self.durable(), 'b'*40)['properties']['template']['containers'][0]
        self.assertFalse(any(v['name'].startswith('DNE_TEST_PROVIDER') for v in container['env']))

    def test_azinv03_hosted_runtime_accepts_the_released_invoice_settings(self):
        r = self.release()
        node = shutil.which('node')
        self.assertIsNotNone(node, 'Node is required by the application gate.')
        script = ("import { simpleInvoiceSettings } from './src/simple-invoice-config.ts';"
                  "process.stdout.write(JSON.stringify(simpleInvoiceSettings(process.env, true)));")
        env = {'PATH': os.environ['PATH'], **r.INVOICE, **r.DEMO}
        result = subprocess.run([node, '--input-type=module', '-e', script], cwd=SOURCE, env=env, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr[-500:])
        # LAUNCH-01: real Deep Native Inc. invoices, never samples.
        settings = json.loads(result.stdout)
        self.assertFalse(settings['sample'])
        self.assertEqual(settings['issuer'], 'Deep Native Inc. · Ontario, Canada')
        self.assertIn('713254472RT0001', json.dumps(settings))
        self.assertIn('Pay by Interac e-Transfer to info@deepnative.io or by cheque to Deep Native Inc.', settings['instructions'])

    def test_hosted14_refuses_foreign_target_lost_certificate_and_concurrent_changes(self):
        r = self.release()
        for path, value in [('id','foreign'), ('identity', {}), ('properties', {})]:
            app = self.app(); app[path] = value
            with self.subTest(path=path), self.assertRaises((ValueError, KeyError)):
                r.prepare(app, 'a'*40, self.receipt())
        app = self.app(); app['properties']['configuration']['ingress']['customDomains'] = []
        with self.assertRaises(ValueError): r.prepare(app, 'a'*40, self.receipt())
        r.unchanged(self.app(), self.app())
        app = self.app(); app['properties']['latestRevisionName'] = 'externally-changed'
        with self.assertRaises(ValueError): r.unchanged(self.app(), app)

    def test_hosted13_restarted_source_replica_invalidates_the_frozen_capture(self):
        import copy
        r = self.release()
        value = {'value': [{'name': r.APP+'--0000001-owned', 'properties': {'containers': [{'name': name, 'containerId':'containerd://owned-'+name, 'restartCount': 0} for name in ['app','proxy','postgres']]}}]}
        fingerprint = r.replica_fingerprint(value)
        self.assertTrue(r.digest(fingerprint))
        changed = copy.deepcopy(value); changed['value'][0]['properties']['containers'][0]['restartCount'] = 1
        self.assertNotEqual(fingerprint, r.replica_fingerprint(changed))
        changed = copy.deepcopy(value); changed['value'][0]['properties']['containers'][0]['containerId'] = 'new-runtime'
        self.assertNotEqual(fingerprint, r.replica_fingerprint(changed))
        for invalid in [{'value':[]}, {'value':[{},{}]}]:
            with self.assertRaises(ValueError): r.replica_fingerprint(invalid)

    def test_hosted13_requires_exact_public_maintenance_on_both_existing_entry_points(self):
        r = self.release()
        class Response(io.BytesIO):
            status = 503
        calls = []
        def opener(url, timeout):
            calls.append((url,timeout))
            return Response(b'Deployment maintenance. Existing work is preserved.\n')
        r.maintenance(opener)
        self.assertEqual([v[0] for v in calls], ['https://'+r.HOST+'/', 'https://'+r.LEGACY+'/'])
        with self.assertRaises(ValueError): r.maintenance(lambda *a, **k: Response(b'unknown upstream failure'))
        class Healthy(Response):
            status = 200
        with self.assertRaises(ValueError): r.maintenance(lambda *a, **k: Healthy(b'Deployment maintenance. Existing work is preserved.\n'))

    def test_hosted14_inherited_roll_refuses_ephemeral_target_without_preservation(self):
        import textwrap
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            workflow = (SOURCE / ".github/workflows/deploy-azure.yml").read_text()
            step = workflow.split("      - name: Roll the Container App to the selected images\n", 1)[1]
            body = step.split("        run: |\n", 1)[1].split("      - name: Wait for the revision", 1)[0]
            (root / "roll.sh").write_text(textwrap.dedent(body))
            app = self.app()
            (root / "source.json").write_text(json.dumps(app))
            (root / "preflight-app.json").write_text(json.dumps(app))
            fake = root / "az"
            fake.write_text("#!" + sys.executable + "\n" + textwrap.dedent("""\
                import sys, pathlib
                p = pathlib.Path.cwd()
                args = sys.argv[1:]
                if args[:2] == ['containerapp','show']: print('/subscriptions/owned/resourceGroups/owned/providers/Microsoft.App/containerApps/ca-deepnative-dev')
                elif args[:2] == ['rest','--method'] and args[2] == 'get': print((p/'source.json').read_text())
                elif args[:2] == ['rest','--method'] and args[2] == 'patch': (p/'mutated').write_text('yes')
            """))
            fake.chmod(0o755)
            env = dict(os.environ, PATH=str(root)+os.pathsep+os.environ['PATH'], ACR_NAME="acralzyhpx31oc", RESOURCE_GROUP="rg-deepnative-dev-canadacentral", CONTAINER_APP="ca-deepnative-dev", DNE_REVISION="a"*40, DNE_CUTOVER_RECEIPT="", GITHUB_WORKSPACE=str(SOURCE))
            result = subprocess.run(['bash', str(root/'roll.sh')], cwd=root, env=env, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0, 'An inherited ephemeral deployment must not silently reset current work.')
            self.assertFalse((root/'mutated').exists())


if __name__ == "__main__":
    unittest.main()


class HostedBrowserSettings(unittest.TestCase):
    """#874: a setting enabled for the browser tests is enabled on the hosted site too."""

    # Settings the browser tests may enable that the hosted site never has,
    # each with the reason it is left out.
    TEST_ONLY = {
        "DNE_TEST_AI_FAULTS": "marked invented text makes the local AI step fail; test fault injection only",
        "DNE_TEST_EVIDENCE_CLOCK": "a test clock for evidence timestamps; test only",
    }

    @staticmethod
    def browser_enabled(text):
        import re

        return set(re.findall(r'\b(DNE_[A-Z0-9_]+): "(?:enabled|1)"', text))

    def hosted(self):
        import re

        release = AzureReleasePreservation.release()
        released = {
            key
            for group in (release.CONFIG, release.INVOICE, release.DEMO, release.FEATURES)
            for key, value in group.items()
            if value == "enabled"
        }
        infra = set(re.findall(r'(DNE_[A-Z0-9_]+)\s*=\s*"enabled"', (SOURCE / "infra/app.tf").read_text()))
        return released, infra

    def test_every_browser_setting_is_hosted_or_a_listed_exception(self):
        released, infra = self.hosted()
        for config in ("playwright.config.ts", "playwright.provisional.config.ts", "playwright.full.config.ts", "playwright.cross-browser.config.ts"):
            enabled = self.browser_enabled((SOURCE / config).read_text())
            missing = sorted(enabled - released - set(self.TEST_ONLY))
            self.assertEqual(missing, [], f"{config} enables settings the release script does not")
            missing = sorted(enabled - infra - set(self.TEST_ONLY))
            self.assertEqual(missing, [], f"{config} enables settings infra/app.tf does not")

    def test_the_two_hosted_off_pages_stay_off_in_the_browser_tests(self):
        text = (SOURCE / "playwright.config.ts").read_text()
        for key in ("DNE_SUPPORT_TIME_GRANT_ADMINISTRATION", "DNE_LOCAL_AI_HOLD_INSPECTION"):
            self.assertNotIn(key, text)

    def test_a_missing_setting_is_reported(self):
        released, _ = self.hosted()
        enabled = self.browser_enabled('env: { DNE_INVENTED_PAGE: "enabled", DNE_TEST_AI_FAULTS: "enabled" }')
        self.assertEqual(sorted(enabled - released - set(self.TEST_ONLY)), ["DNE_INVENTED_PAGE"])

    def test_every_exception_is_still_used(self):
        used = set()
        for config in SOURCE.glob("playwright*.config.ts"):
            used |= self.browser_enabled(config.read_text())
        self.assertEqual(sorted(set(self.TEST_ONLY) - used), [])
