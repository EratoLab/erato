import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ci"))
from e2e_matrix import matrix


class E2EMatrix(unittest.TestCase):
    def test_only_many_models_is_sharded(self):
        for count in (2, 4):
            with self.subTest(count=count):
                jobs = matrix(count)["include"]
                single = [j for j in jobs if j["scenario"] != "many-models"]
                self.assertCountEqual(
                    [j["scenario"] for j in single],
                    ["basic", "tight-budget", "tight-budget-enforced", "assistants",
                     "approvals", "multi-replica", "entra_id"],
                )
                for job in single:
                    self.assertNotIn("shard", job)
                    self.assertEqual(job.get("workers", 1), 2 if job["scenario"] == "basic" else 1)

                shards = [j for j in jobs if j["scenario"] == "many-models"]
                self.assertEqual([j["shard"] for j in shards], [f"{i}/{count}" for i in range(1, count + 1)])
                self.assertEqual(len({j["shard_name"] for j in shards}), count)
                self.assertTrue(all(j["workers"] == 2 for j in shards))
