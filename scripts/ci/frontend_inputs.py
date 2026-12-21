"""Fingerprint the checkout used by the single multi-platform frontend build."""

import hashlib
import json
import re
from pathlib import Path

from image_reuse import docker_action_pins, hash_context, require

VERSION = "frontend-v1"
INPUTS = (
    "frontend",
    "frontend-utils",
    "desktop-sidecar-protocol",
    "office-addin",
    "site/public/setup/teams",
    "scripts/normalize-pnpm-license-json.mjs",
    ".dockerignore",
)


def check_recipe(dockerfile):
    # A new COPY or bind mount could read outside INPUTS. Allow routine pin
    # updates but require review of new commands. Hash the entire file below.
    source = re.sub(r"node:\S+@sha256:[a-f0-9]{64}", "PINNED", dockerfile.read_text())
    source = re.sub(r"corepack@\d+\.\d+\.\d+", "corepack@PINNED", source)
    commands = "".join(line + "\n" for line in source.splitlines() if line and not line.startswith("#"))
    recipe = hashlib.sha256(commands.encode()).hexdigest()
    require(
        recipe == "3a17f6efe50078d9d79bed8789535266e39976780540b8079487e47abf36390f",
        f"review frontend Dockerfile inputs for recipe {recipe}",
    )


def settings(workflows):
    source = (workflows / "docker-build.yml").read_text()
    job = re.split(r"\n  \S", source.split("\n  build-frontend:\n", 1)[1], maxsplit=1)[0]
    runner = job.split("    runs-on: ", 1)[1].splitlines()[0]
    # The cache scope and publication destination vary independently of the
    # compiler. Reject other dynamic inputs instead of hashing their expression.
    steps = []
    for action in ("setup-docker-builder", "build-push-action"):
        marker = f"        uses: useblacksmith/{action}@"
        step = job.split(marker, 1)[1].split("\n      - ", 1)[0]
        steps.append(step)
    setup, build = steps
    require("\n          context: .\n" in build, "unknown frontend context")
    require("\n          file: ./frontend/Dockerfile\n" in build, "unknown Dockerfile")
    require("\n          platforms: linux/amd64,linux/arm64\n" in build, "unknown platforms")
    static_setup = setup.replace("cache-key: frontend-amd64-${{ env.DOCKER_CACHE_SCOPE }}", "")
    static_build = build.replace("name=${{ env.REGISTRY }}/${{ env.FRONTEND_IMAGE_NAME }}", "")
    require("${{" not in runner + static_setup + static_build, "dynamic frontend inputs")
    require(
        not re.search(r"^          (?:secrets|secret-envs|secret-files|ssh|build-contexts):", build, re.M),
        "external frontend inputs",
    )
    return runner, setup, build, docker_action_pins(workflows)


def fingerprint(repo=Path(".")):
    repo = repo.resolve()
    paths = [repo / name for name in INPUTS]
    for path in paths:
        while path != repo:
            require(not path.is_symlink(), "symlink in frontend inputs")
            path = path.parent
    check_recipe(repo / "frontend/Dockerfile")
    digest = hashlib.sha256(json.dumps([VERSION, *settings(repo / ".github/workflows")]).encode())
    # Only skip ignored directories while the exact reviewed rules apply.
    # A Dockerfile-specific override lives under frontend/ and is hashed too.
    exclude = set()
    ignore = hashlib.sha256((repo / ".dockerignore").read_bytes()).hexdigest()
    if ignore == "b4eb2fd8b0687f58f7f14e07aa2831b7cd2eb8d4e921c5834a20aa365b175f24" and not (
        repo / "frontend/Dockerfile.dockerignore"
    ).exists():
        exclude = {
            repo / name for name in (
                "desktop-sidecar-protocol/dist", "desktop-sidecar-protocol/node_modules",
                "frontend/node_modules", "frontend/tmp", "frontend-utils/node_modules",
                "office-addin/node_modules", "office-addin/tmp",
            )
        }
    hash_context(digest, repo, paths, exclude=exclude)
    return f"{VERSION}-{digest.hexdigest()}"
