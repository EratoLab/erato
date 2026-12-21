"""Generate explicit E2E jobs. Only many-models has isolated shards."""

import json
import os


def matrix(*, fast_k3d: bool) -> dict:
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
    if fast_k3d:
        # Size each browser independently of Playwright's test ordering.
        add("many-models", workers=4, browser="chromium", shard_name="-chromium")
        add(
            "many-models",
            workers=4,
            browser="firefox",
            shard_name="-firefox",
            runner="blacksmith-8vcpu-ubuntu-2404",
        )
    else:
        for number in (1, 2):
            add("many-models", workers=2, shard=f"{number}/2", shard_name=f"-{number}of2")
        add("multi-replica", small=True)
    # Keep the real tenant on a dedicated, single-worker job.
    add("entra_id", small=fast_k3d)
    return {"include": jobs}


if __name__ == "__main__":
    print(json.dumps(matrix(fast_k3d=os.environ.get("FAST_K3D") == "true")))
