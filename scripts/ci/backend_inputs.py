"""Fingerprint the native backend and Sqitch builds independently."""

import argparse
import hashlib
import json
import re
from pathlib import Path

from image_reuse import ARCHES, docker_action_pins, hash_context, output, require

IMAGES = {
    "backend": ("backend-v2", "Dockerfile"),
    "sqitch": ("sqitch-v1", "Dockerfile.sqitch-migrator"),
}


def recipe(repo, image, dockerfile):
    workflows = repo / ".github/workflows"
    workflow = (workflows / "docker-build.yml").read_text()
    # Both jobs use the same anchored steps. Hash the literal action inputs
    # (including build args), excluding publication tags. The only variable
    # build input we can resolve here is the target architecture.
    step = workflow.split(f"\n        id: {image}\n", 1)[1].split("\n      - ", 1)[0]
    build = step.split("\n        uses: ", 1)[1]
    build = re.sub(r"\n          tags: \|\n(?:            [^\n]*\n?)+", "\n", build)
    require("\n          context: ./backend\n" in build, "unknown backend context")
    require(f"\n          file: ./backend/{dockerfile}\n" in build, "unknown Dockerfile")
    require("\n          platforms: linux/${{ env.ARCH }}\n" in build, "unknown platform")
    require("${{" not in build.replace("${{ env.ARCH }}", ""), "dynamic build inputs")
    require(
        not re.search(r"^          (?:secrets|secret-envs|secret-files|ssh|build-contexts):", build, re.M),
        "external build inputs",
    )
    return build, docker_action_pins(workflows)


def context_paths(root, dockerfile):
    # Dockerfile-specific rules take precedence over .dockerignore. Accept
    # only a deny-all followed by literal inclusions so Docker and CI share
    # one input list. Unknown patterns disable reuse for just this image.
    ignore = root / f"{dockerfile}.dockerignore"
    rules = [line.strip() for line in ignore.read_text().splitlines() if line.strip() and not line.startswith("#")]
    require(rules and rules[0] == "**", "expected a scoped allowlist")
    yield root / dockerfile
    yield ignore
    for rule in rules[1:]:
        require(re.fullmatch(r"![\w.-]+(?:/[\w.-]+)*", rule), f"unsupported rule {rule}")
        path = root
        for part in rule[1:].split("/"):
            require(part not in (".", ".."), "invalid input path")
            path = path / part
            require(not path.is_symlink(), "symlink in build inputs")
        if path.exists():
            yield path


def fingerprints(repo=Path("."), image="backend"):
    version, dockerfile = IMAGES[image]
    root = repo / "backend"
    require(not root.is_symlink(), "symlinked context")
    # Only reuse recipes with immutable external bases. Internal FROMs
    # refer to stages already defined by this Dockerfile.
    stages = set()
    for line in (root / dockerfile).read_text().splitlines():
        if re.match(r"^\s*FROM\s", line, re.I):
            _, base, *alias = line.split()
            require(base in stages or re.search(r"@sha256:[0-9a-f]{64}$", base), "unpinned base")
            if alias:
                stages.add(alias[-1])

    digest = hashlib.sha256(json.dumps([version, *recipe(repo, image, dockerfile)]).encode())
    hash_context(digest, root, context_paths(root, dockerfile))
    keys = {}
    for arch in ARCHES:
        native = digest.copy()
        native.update(f"linux/{arch}".encode())
        keys[arch] = f"{version}-{arch}-{native.hexdigest()}"
    return keys


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("image", choices=IMAGES)
    image = parser.parse_args().image
    try:
        keys = fingerprints(image=image)
    except (OSError, ValueError, IndexError) as exc:
        print(f"{image} reuse disabled for unsupported inputs ({exc})")
    else:
        for arch, key in keys.items():
            output(arch, key)
