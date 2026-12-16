"""Resolve main-built mock images and copy their exact OCI indexes in Harbor."""

import argparse
import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from image_reuse import ARCHES, ENV, LOOKUP_ERRORS, Registry, lookup, output, sha, verified_indexes
from mock_inputs import fingerprint


def resolve(server):
    try:
        key = fingerprint(server)
    except (ValueError, KeyError, IndexError, OSError) as exc:
        return "miss", f"unsupported inputs ({exc})"
    output(server + "_key", key)
    if ENV["FORCE_REBUILD"] == "true" or ENV["GITHUB_REF_TYPE"] == "tag":
        return "miss", "forced refresh or release"
    try:
        digests, origin = lookup(
            key,
            producer=f"create-manifests-mock-{server}-server",
            events=("push", "schedule", "workflow_dispatch"),
        )
        registry = Registry(ENV[f"MOCK_{server.upper()}_SERVER_IMAGE_NAME"])
        indexes = verified_indexes(registry, digests)
    except LOOKUP_ERRORS as exc:
        return "miss", f"{key} ({exc})"

    # Once publication begins, never fall back to another writer.
    tags = [ENV["GITHUB_SHA"]]
    if ENV["GITHUB_REF"] == "refs/heads/main":
        tags.append("latest")
    for tag in tags:
        for arch, data in indexes.items():
            registry.publish(tag if arch == "index" else f"{tag}-{arch}", data)
    return "hit", f"{key} from {origin} {digests}"


def assemble(server, directory=Path(".")):
    registry = Registry(ENV[f"MOCK_{server.upper()}_SERVER_IMAGE_NAME"])
    digests = {arch: ENV[arch.upper()] for arch in ARCHES}
    index = verified_indexes(registry, digests, keys=ARCHES, assemble=True)["index"]
    registry.publish(ENV["GITHUB_SHA"], index)
    if ENV["GITHUB_REF_TYPE"] == "tag":
        registry.publish(ENV["RELEASE_VERSION"], index)
    if ENV["GITHUB_REF"] == "refs/heads/main":
        registry.publish("latest", index)
        if ENV["KEY"]:
            digests["index"] = sha(index)
            mapping = {"key": ENV["KEY"], "revision": ENV["GITHUB_SHA"], "digests": digests}
            (directory / "mapping.json").write_text(json.dumps(mapping))


def report(server):
    start = time.monotonic()
    result, reason = resolve(server)
    print(server, result, reason)
    output(server, result)
    with open(ENV["GITHUB_STEP_SUMMARY"], "a") as summary:
        print(f"- {server} **{result}** in {time.monotonic() - start:.1f}s — {reason}", file=summary)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--assemble", choices=["llm", "mcp"])
    server = parser.parse_args().assemble
    if server:
        assemble(server)
        return
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(report, ("llm", "mcp")))


if __name__ == "__main__":
    main()
