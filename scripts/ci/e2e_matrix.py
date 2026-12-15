"""Generate explicit E2E jobs. Only many-models has isolated shards."""

import json
import os


def matrix(*, fast_k3d: bool) -> dict:
    # Two equal shards put every Firefox case on one runner. A third shard
    # splits that work without running four browsers alongside k3d per job.
    shards = 3 if fast_k3d else 2
    jobs = []

    def add(scenario: str, *, small=False, workers=1, **options):
        job = {
            "scenario": scenario,
            **options,
        }
        if small:
            job["runner"] = "blacksmith-2vcpu-ubuntu-2404"
        if workers > 1:
            job["workers"] = workers
        jobs.append(job)

    add("basic", workers=3 if fast_k3d else 2)
    # Multi-replica enables a load balancer and must run last on a shared cluster.
    if fast_k3d:
        add("tight-budget", small=True, followups="tight-budget-enforced multi-replica")
    else:
        add("tight-budget", small=True)
        add("tight-budget-enforced", small=True)
    add("assistants", small=True)
    add("approvals", workers=2 if fast_k3d else 1)
    for number in range(1, shards + 1):
        add(
            "many-models",
            workers=3 if fast_k3d else 2,
            shard=f"{number}/{shards}",
            shard_name=f"-{number}of{shards}",
        )
    if not fast_k3d:
        add("multi-replica", small=True)
    # Keep the real tenant on a dedicated, single-worker job.
    add("entra_id", small=fast_k3d)
    return {"include": jobs}


if __name__ == "__main__":
    print(json.dumps(matrix(fast_k3d=os.environ.get("FAST_K3D") == "true")))
