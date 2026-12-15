"""Generate explicit E2E jobs. Only many-models has isolated shards."""

import json
import os


def matrix(*, fast_k3d: bool) -> dict:
    shards = 4 if fast_k3d else 2
    jobs = []

    def add(scenario: str, *, small=False, workers=1, **options):
        project = scenario.replace("_", "-")
        job = {
            "scenario": scenario,
            "projects": f"--project chromium-{project} --project firefox-{project}",
            **options,
        }
        if small:
            job["runner"] = "blacksmith-2vcpu-ubuntu-2404"
        if workers > 1:
            job["workers"] = workers
        jobs.append(job)

    add("basic", workers=2)
    # Budget tests share per-user state. Entra talks to a real tenant.
    add("tight-budget", small=True)
    add("tight-budget-enforced", small=True)
    # Assistants became the slowest job after splitting many-models four ways.
    add("assistants", small=not fast_k3d)
    add("approvals")
    for number in range(1, shards + 1):
        add("many-models", workers=2, shard=f"{number}/{shards}", shard_name=f"-{number}of{shards}")
    add("multi-replica", small=True)
    add("entra_id")
    return {"include": jobs}


if __name__ == "__main__":
    print(json.dumps(matrix(fast_k3d=os.environ.get("FAST_K3D") == "true")))
