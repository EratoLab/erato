"""Resolve a native backend or Sqitch image after acquiring its build queue."""

import argparse
import json
import time
from pathlib import Path

from image_reuse import ENV, LOOKUP_ERRORS, Registry, lookup, output, require, verified_indexes


def main_push():
    return ENV["GITHUB_REF"] == "refs/heads/main" and ENV["GITHUB_EVENT_NAME"] == "push"


def resolve(arch, key, *, sqitch=False):
    try:
        digests, origin = lookup(key, producer=f"build-native-{arch}")
        registry = Registry(ENV["SQITCH_MIGRATOR_IMAGE_NAME" if sqitch else "BACKEND_IMAGE_NAME"])
        index = verified_indexes(registry, digests, keys=(arch,))[arch]
    except LOOKUP_ERRORS as exc:
        return f"miss ({exc})"

    # A partial publication is a job failure. Never start a second writer.
    registry.publish(f"{ENV['GITHUB_SHA']}-{arch}", index)
    if main_push():
        registry.publish(f"latest-{arch}", index)
    output("digest", digests[arch])
    return f"hit from {origin} at {digests[arch]}"


def record(arch, key, path=Path("mapping.json")):
    require(main_push(), "only main pushes can record a native build")
    mapping = {"key": key, "revision": ENV["GITHUB_SHA"], "digests": {arch: ENV["DIGEST"]}}
    path.write_text(json.dumps(mapping))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--record", action="store_true")
    parser.add_argument("--sqitch", action="store_true")
    args = parser.parse_args()
    arch = ENV["ARCH"]
    key = ENV["SQITCH_KEY" if args.sqitch else "KEY"]
    if args.record:
        record(arch, key)
    else:
        start = time.monotonic()
        result = resolve(arch, key, sqitch=args.sqitch)
        message = f"{key} {result} in {time.monotonic() - start:.1f}s"
        print(message)
        with open(ENV["GITHUB_STEP_SUMMARY"], "a") as summary:
            print(message, file=summary)
