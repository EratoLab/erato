import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/ci"))
sys.path.insert(0, str(ROOT / "infrastructure/scripts"))
from e2e_matrix import matrix
from k3d_common import scenario_secret_args


class E2EMatrix(unittest.TestCase):
    def test_scenario_coverage_and_isolation(self):
        for fast in (False, True):
            with self.subTest(fast=fast):
                jobs = matrix(fast_k3d=fast)["include"]
                single = [j for j in jobs if j["scenario"] != "many-models"]
                scenarios = []
                for job in single:
                    self.assertNotIn("shard", job)
                    group = [job["scenario"], *job.get("followups", "").split()]
                    scenarios.extend(group)
                    if "multi-replica" in group:
                        self.assertEqual(group[-1], "multi-replica")
                    if "entra_id" in group:
                        self.assertEqual(group, ["entra_id"])
                    if "entra_id" in group or len(group) > 1 or "tight-budget" in group:
                        self.assertEqual(job.get("workers", 1), 1)
                self.assertCountEqual(
                    scenarios,
                    [
                        "basic",
                        "tight-budget",
                        "tight-budget-enforced",
                        "assistants",
                        "approvals",
                        "multi-replica",
                        "entra_id",
                    ],
                )
                shards = [j for j in jobs if j["scenario"] == "many-models"]
                if fast:
                    self.assertEqual([j["browser"] for j in shards], ["chromium", "firefox"])
                    self.assertTrue(all("shard" not in j for j in jobs))
                    self.assertTrue(all("browser" not in j for j in single))
                else:
                    self.assertEqual([j["shard"] for j in shards], ["1/2", "2/2"])
                    self.assertTrue(all("browser" not in j for j in jobs))
                self.assertEqual(len({j["shard_name"] for j in shards}), 2)
                self.assertEqual(len(jobs), 7 if fast else 9)

    def test_runner_sizes_and_workers(self):
        for fast in (False, True):
            small = {"tight-budget", "tight-budget-enforced", "multi-replica", "assistants"}
            workers = {"basic": 2, "many-models": 2}
            if fast:
                small.add("entra_id")
                workers.update({"basic": 3, "many-models": 4, "approvals": 2})
            for job in matrix(fast_k3d=fast)["include"]:
                scenario = job["scenario"]
                with self.subTest(fast=fast, scenario=scenario):
                    runner = job.get("runner", "blacksmith-4vcpu-ubuntu-2404")
                    cpus = 2 if scenario in small else 4
                    if job.get("browser") == "firefox":
                        cpus = 8
                    self.assertEqual(runner, f"blacksmith-{cpus}vcpu-ubuntu-2404")
                    self.assertEqual(job.get("workers", 1), workers.get(scenario, 1))

    def test_switch_updates_secret_and_keeps_other_mounts(self):
        args = scenario_secret_args("tight-budget-enforced")
        self.assertIn("scenarioSecretsConfig.scenario=tight-budget-enforced", args)
        override = args[args.index("--set-json") + 1]
        key, value = override.split("=", 1)
        self.assertEqual(key, "erato.backend.extraConfigFiles")
        mounts = {item["name"]: item for item in json.loads(value)}
        self.assertCountEqual(
            mounts, ["file-storage", "test-scenario", "scenario-secrets", "frontend-env"]
        )
        self.assertEqual(
            mounts["scenario-secrets"]["secretName"],
            "erato-local-erato-scenario-tight-budget-enforced-secrets",
        )

    def test_group_keeps_failure_and_all_reports(self):
        jobs = matrix(fast_k3d=True)["include"]
        job = next(j for j in jobs if j["scenario"] == "tight-budget")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cwd = root / "e2e-tests"
            cwd.mkdir()

            def stub(name, script):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("#!/bin/sh\nset -eu\n" + script)
                path.chmod(0o755)

            stub("infrastructure/scripts/switch-test-scenario", 'echo "$*" >> switches')
            stub("kubectl", "exit 0")
            stub("jq", "exit 0")
            stub("curl", "exit 0")
            stub(
                "pnpm",
                """
                mkdir -p "$(dirname "$PLAYWRIGHT_BLOB_OUTPUT_FILE")"
                echo "$PW_WORKERS $*" > "$PLAYWRIGHT_BLOB_OUTPUT_FILE"
                case "$PLAYWRIGHT_BLOB_OUTPUT_FILE" in */tight-budget.zip) exit 7 ;; esac
            """,
            )
            result = subprocess.run(
                [ROOT / "scripts/ci/run-e2e", job["scenario"], *job["followups"].split()],
                cwd=cwd,
                capture_output=True,
                text=True,
                env=dict(
                    PATH=tmp + os.pathsep + os.environ["PATH"],
                    RUNNER_TEMP=tmp,
                    REGISTRY="local",
                    COMBINED_IMAGE_NAME="erato",
                    E2E_APP_DIGEST="test",
                ),
            )
            self.assertEqual(result.returncode, 7, result.stderr)
            self.assertEqual(
                (cwd / "switches").read_text().splitlines(),
                [
                    "--ci --scenario tight-budget-enforced",
                    "--ci --scenario multi-replica",
                ],
            )
            for scenario in ("tight-budget", "tight-budget-enforced", "multi-replica"):
                args = (cwd / "blob-report" / f"{scenario}.zip").read_text()
                self.assertEqual(args.split()[0], "2" if scenario == "multi-replica" else "1")
                self.assertIn(f"--project chromium-{scenario}", args)
                self.assertIn(f"--project firefox-{scenario}", args)
                self.assertEqual("startup-reporter" in args, scenario == "tight-budget")
