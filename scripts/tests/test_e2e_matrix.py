import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ci"))
from e2e_matrix import matrix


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
                    scenarios, ["basic", "tight-budget", "tight-budget-enforced",
                                "assistants", "approvals", "multi-replica", "entra_id"],
                )
                shards = [j for j in jobs if j["scenario"] == "many-models"]
                self.assertEqual([j["shard"] for j in shards], ["1/2", "2/2"])
                self.assertEqual(len({j["shard_name"] for j in shards}), 2)
                self.assertEqual(len(jobs), 7 if fast else 9)
