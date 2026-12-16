"""Fingerprint the release binary inputs in the checked-out Docker context."""

import hashlib
import json
import re
import tomllib
from pathlib import Path

from image_reuse import ARCHES

VERSION = "mock-v1"


def check_recipe(dockerfile, crate):
    # Both recipes copy the entire context. Any new instruction could consume
    # a previously irrelevant input. Allow routine pinned base updates, but
    # require explicit review of changes to the commands.
    source = dockerfile.read_text().replace(crate.name, "SERVER")
    source = re.sub(r"4432[01]", "PORT", source)
    source = re.sub(r"[^ ]+@sha256:[a-f0-9]{64}", "PINNED", source)
    commands = "\n".join(line for line in source.splitlines() if line and not line.startswith("#"))
    recipe = hashlib.sha256(commands.encode()).hexdigest()
    if recipe != "6bd3cee7dfae9c94b9d5d0d08f4d92c2a6f575d24d35478df15cc30a78bf3b16":
        raise ValueError(f"review Dockerfile inputs for recipe {recipe}")


def check_dependencies(root, crate):
    workspace = tomllib.loads((root / "Cargo.toml").read_text())
    manifest = tomllib.loads((crate / "Cargo.toml").read_text())
    # Cargo's dev dependencies (including MCP's OAuth tests) aren't built.
    inherited = workspace["workspace"].get("dependencies", {})
    for table in [manifest, *manifest.get("target", {}).values()]:
        for section in ("dependencies", "build-dependencies"):
            for name, spec in table.get(section, {}).items():
                if isinstance(spec, dict) and spec.get("workspace"):
                    spec = inherited[name]
                if isinstance(spec, dict) and "path" in spec:
                    raise ValueError(f"unmodeled local dependency {name}")
    for patches in [workspace.get("replace", {}), *workspace.get("patch", {}).values()]:
        if any(isinstance(spec, dict) and "path" in spec for spec in patches.values()):
            raise ValueError("unmodeled local patch")
    if manifest["package"].get("build") or (crate / "build.rs").exists():
        raise ValueError("review build script inputs")
    for target in [manifest.get("lib", {}), *manifest.get("bin", [])]:
        if "path" in target and not (crate / target["path"]).resolve().is_relative_to(
            crate.resolve() / "src"
        ):
            raise ValueError("target outside src")


def fingerprint(server, repo=Path(".")):
    root = repo / "backend"
    crate = root / f"mock-{server}-server"
    dockerfile = root / f"Dockerfile.{crate.name}"
    check_recipe(dockerfile, crate)
    check_dependencies(root, crate)
    for name in ("config", "config.toml"):
        config = root / ".cargo" / name
        if config.exists() and tomllib.loads(config.read_text()).keys() - {"term", "net", "http"}:
            raise ValueError("review Cargo config for external inputs")
    # Include the action version, context, platforms and any build arguments.
    workflow = (repo / ".github/workflows/docker-build.yml").read_text()
    digest = hashlib.sha256()
    for arch in ARCHES:
        job = workflow.split(f"\n  build-and-push-{crate.name}-{arch}:\n")[1]
        build = job.split("uses: useblacksmith/build-push-action@", 1)[1].split("\n\n", 1)[0]
        if "build-args:" in build or "secrets:" in build:
            raise ValueError("review dynamic build inputs")
        digest.update(json.dumps([VERSION, server, arch, build]).encode())

    inputs = [
        root / "Cargo.toml",
        root / "Cargo.lock",
        root / "rust-toolchain.toml",
        root / ".cargo",
        root / ".dockerignore",
        dockerfile,
        dockerfile.with_suffix(dockerfile.suffix + ".dockerignore"),
        crate / "Cargo.toml",
        crate / "build.rs",
        crate / "src",
        root / "mock-llm-server/image_data",
    ]
    for entry in inputs:
        if entry.parent.is_symlink() or entry.is_symlink():
            raise ValueError("symlink in build inputs")
        for path in [entry, *sorted(entry.rglob("*"))]:
            if path.is_symlink():
                raise ValueError("symlink in build inputs")
            mode = path.stat().st_mode if path.exists() else None
            data = path.read_bytes() if path.is_file() else b""
            if path.suffix == ".rs":
                # These are the only audited compile-time file reads.
                source = data.decode()
                if path == root / "mock-llm-server/src/image_data.rs":
                    source = source.replace('include_str!("../image_data/cat_image.base64")', "")
                if path == root / "mock-mcp-server/src/lib.rs":
                    source = source.replace(
                        'include_str!("../../mock-llm-server/image_data/cat_image.base64")', ""
                    )
                if re.search(r"\b(include(_str|_bytes)?|(?:option_)?env)\s*!|#\s*\[\s*path\s*=", source):
                    raise ValueError("review external source inputs")
            digest.update(json.dumps([path.relative_to(root).as_posix(), mode, len(data)]).encode())
            digest.update(data)
    return f"{VERSION}-{server}-{digest.hexdigest()}"
