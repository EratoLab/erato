"""Fingerprint the checked-out COPY . . context and native backend recipe."""

import hashlib
import json
import re
from pathlib import Path

from image_reuse import ARCHES, output, require

VERSION = "backend-v1"


def recipe(repo):
    workflows = repo / ".github/workflows"
    workflow = (workflows / "docker-build.yml").read_text()
    # Both jobs use the same anchored steps. Hash the literal action inputs
    # (including build args), excluding publication tags. The only variable
    # build input we can resolve here is the target architecture.
    step = workflow.split("\n        id: backend\n", 1)[1].split("\n      - ", 1)[0]
    build = step.split("\n        uses: ", 1)[1]
    build = re.sub(r"\n          tags: \|\n(?:            [^\n]*\n?)+", "\n", build)
    require("\n          context: ./backend\n" in build, "unknown backend context")
    require("\n          file: ./backend/Dockerfile\n" in build, "unknown Dockerfile")
    require("\n          platforms: linux/${{ env.ARCH }}\n" in build, "unknown platform")
    require("${{" not in build.replace("${{ env.ARCH }}", ""), "dynamic backend inputs")
    require(
        not re.search(r"^          (?:secrets|secret-envs|secret-files|ssh|build-contexts):", build, re.M),
        "external backend inputs",
    )
    # Include the resolved builder commits without invalidating the backend
    # every time an unrelated action changes.
    lock = (workflows / "actions.lock").read_text()
    pins = re.findall(
        r"^    'useblacksmith/(?:build-push-action|setup-docker-builder)@[^\n]+\n"
        r"        ref: [^\n]+\n        commit: [^\n]+",
        lock, re.M,
    )
    require(len(pins) == 2, "review Docker action pins")
    return build, pins


def fingerprints(repo=Path(".")):
    root = repo / "backend"
    require(not root.is_symlink(), "symlinked context")
    # Only reuse recipes with immutable external bases. Internal FROMs
    # refer to stages already defined by this Dockerfile.
    stages = set()
    for line in (root / "Dockerfile").read_text().splitlines():
        if re.match(r"^\s*FROM\s", line, re.I):
            _, base, *alias = line.split()
            require(base in stages or re.search(r"@sha256:[0-9a-f]{64}$", base), "unpinned base")
            if alias:
                stages.add(alias[-1])

    # Dockerfile and ignore files are themselves inputs. Only prune the
    # one directory excluded by today's rules. Hash a superset if they change.
    prune_target = (root / ".dockerignore").read_bytes().strip() == b"target" and not (
        root / "Dockerfile.dockerignore"
    ).exists()
    digest = hashlib.sha256(json.dumps([VERSION, *recipe(repo)]).encode())

    def visit(directory):
        for path in sorted(directory.iterdir()):
            if prune_target and path == root / "target":
                continue
            require(not path.is_symlink(), "symlink in backend context")
            mode = path.stat().st_mode
            require(path.is_dir() or path.is_file(), "unsupported context entry")
            data = path.read_bytes() if path.is_file() else b""
            digest.update(json.dumps([path.relative_to(root).as_posix(), mode, len(data)]).encode())
            digest.update(data)
            if path.is_dir():
                visit(path)

    visit(root)
    keys = {}
    for arch in ARCHES:
        native = digest.copy()
        native.update(f"linux/{arch}".encode())
        keys[arch] = f"{VERSION}-{arch}-{native.hexdigest()}"
    return keys


if __name__ == "__main__":
    try:
        keys = fingerprints()
    except (OSError, ValueError, IndexError) as exc:
        print(f"Backend reuse disabled for unsupported inputs ({exc})")
    else:
        for arch, key in keys.items():
            output(arch, key)
