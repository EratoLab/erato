"""Reuse a main-built frontend index and publish its attested platform tags."""

import argparse
import json
import time
from pathlib import Path

from frontend_inputs import fingerprint
from image_reuse import (
    ARCHES, ENV, LOOKUP_ERRORS, Registry, lookup, make_index, output,
    platform_entries, read_index, require, verify_children,
)


def main_push():
    return ENV["GITHUB_EVENT_NAME"] == "push" and ENV["GITHUB_REF"] == "refs/heads/main"


def verified_frontend(registry, digest):
    data, entries = read_index(registry, digest)
    groups = platform_entries(entries, ARCHES)
    verify_children(registry, entries)
    return data, groups


def resolve():
    try:
        key = fingerprint()
    except (OSError, ValueError, IndexError) as exc:
        return f"miss (unsupported inputs: {exc})"
    output("key", key)
    try:
        digests, origin = lookup(key, producer="build-frontend")
        registry = Registry(ENV["FRONTEND_IMAGE_NAME"])
        digest = digests["index"]
        _, groups = verified_frontend(registry, digest)
    except LOOKUP_ERRORS as exc:
        return f"{key} miss ({exc})"

    # Validate both platforms before writing either. A failed write must
    # fail the job rather than letting a second writer race partial tags.
    for arch, entries in groups.items():
        index = make_index(entries)
        registry.publish(f"{ENV['GITHUB_SHA']}-{arch}", index)
        if main_push():
            registry.publish(f"latest-{arch}", index)
    output("digest", digest)
    return f"{key} hit from {origin} at {digest}"


def record(path=Path("mapping.json")):
    require(main_push(), "only main pushes can record a frontend build")
    registry = Registry(ENV["FRONTEND_IMAGE_NAME"])
    digest = ENV["DIGEST"]
    data, _ = verified_frontend(registry, digest)
    # The per-platform tags alone do not retain their parent index across
    # registry garbage collection. Lookup always uses the artifact digest.
    registry.publish(ENV["GITHUB_SHA"], data)
    mapping = {"key": ENV["KEY"], "revision": ENV["GITHUB_SHA"], "digests": {"index": digest}}
    path.write_text(json.dumps(mapping))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--record", action="store_true")
    if parser.parse_args().record:
        record()
    else:
        start = time.monotonic()
        result = resolve()
        message = f"Frontend {result} in {time.monotonic() - start:.1f}s"
        print(message)
        with open(ENV["GITHUB_STEP_SUMMARY"], "a") as summary:
            print(message, file=summary)
