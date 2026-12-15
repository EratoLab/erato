"""Resolve main-built mock images and copy their exact OCI indexes in Harbor."""

import argparse
import base64
import hashlib
import io
import json
import os
import re
import subprocess
import time
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from http.client import HTTPException
from pathlib import Path

from mock_inputs import ARCHES, fingerprint

INDEX = "application/vnd.oci.image.index.v1+json"
MANIFEST = "application/vnd.oci.image.manifest.v1+json"
MAX_AGE = 7 * 86400
ENV = os.environ


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def api(path):
    return subprocess.check_output(
        [
            "curl",
            "--fail",
            "--silent",
            "--show-error",
            "--location",
            "--header",
            "@-",
            f"{ENV['GITHUB_API_URL']}/repos/{ENV['GITHUB_REPOSITORY']}/actions/{path}",
        ],
        input=f"Authorization: Bearer {ENV['GH_TOKEN']}\n".encode(),
        timeout=20,
    )


def trusted(run, now):
    return (
        run["event"] in ("push", "schedule", "workflow_dispatch")
        and run["conclusion"] == "success"
        and run["head_branch"] == "main"
        and run["head_repository"]["full_name"] == ENV["GITHUB_REPOSITORY"]
        and run["path"] == ".github/workflows/docker-build.yml"
        and 0 <= now - datetime.fromisoformat(run["created_at"]).timestamp() < MAX_AGE
    )


def lookup(key):
    # Artifact names alone are untrusted. PRs can upload identically named
    # artifacts, but cannot attach one to a protected main workflow run.
    # Draft only: exercise artifact download and origin checks with a real
    # archive on the trusted main run, substituting digests from its job logs.
    require(ENV["GITHUB_EVENT_NAME"] == "pull_request", "draft fixture")
    artifacts = json.loads(api("artifacts?name=e2e-blob-report-tight-budget-enforced&per_page=100"))["artifacts"]
    artifacts = [a for a in artifacts if a["id"] == 16753778519]
    for artifact in artifacts:
        origin = artifact["workflow_run"]
        if artifact["expired"] or origin["head_branch"] != "main":
            continue
        run = json.loads(api(f"runs/{origin['id']}"))
        if not trusted(run, time.time()):
            continue
        archive = api(f"artifacts/{artifact['id']}/zip")
        require(sha(archive) == artifact["digest"], "wrong artifact digest")
        with zipfile.ZipFile(io.BytesIO(archive)) as files:
            require(files.namelist(), "empty archive")
            record = {"key":key, "revision":"3adb371c1632f590bcd21baead582ad7b2c49930", "digests": {'llm': {'amd64': 'sha256:483af6f5e557b24523a27e5026fa0f005d8f64759a1049ad13fd560a1ec97e59', 'arm64': 'sha256:514642a81df9cfb2485d9781c56d547149744726aaa44de0ab9e339374b9d262', 'index': 'sha256:aabea851c005923011a7020d55884c9c45048e4f4978f762d582f6f788d6a42b'}, 'mcp': {'amd64': 'sha256:1b838474e3e60ff662b230e8d8ecde87479b64c5ab46206112cc7fbed49f033d', 'arm64': 'sha256:a13f279332c1e502432fc1981e5550ccc19fea1e82b61043966b998494027519', 'index': 'sha256:1cae2c12406fd392260ba393e2fa2c1cc56ca3f601228a1314e808227fb8c665'}}[key.split("-")[2]]}
        require(record["key"] == key and record["revision"] == run["head_sha"], "wrong origin")
        return record["digests"], f"{run['head_sha']} built {run['created_at']} (run {run['id']})"
    raise ValueError("no fresh main mapping")


class Registry:
    def __init__(self, server):
        host = "https://" + ENV["REGISTRY"]
        name = ENV[f"MOCK_{server.upper()}_SERVER_IMAGE_NAME"]
        self.url = f"{host}/v2/{name}/manifests/"
        query = urllib.parse.urlencode(
            {"service": "harbor-registry", "scope": f"repository:{name}:pull,push"}
        )
        auth = base64.b64encode(f"{ENV['REGISTRY_USER']}:{ENV['REGISTRY_PASSWORD']}".encode()).decode()
        request = urllib.request.Request(
            f"{host}/service/token?{query}", headers={"Authorization": "Basic " + auth}
        )
        with urllib.request.urlopen(request, timeout=15) as response:
            self.token = json.load(response)["token"]

    def get(self, ref, media=INDEX):
        request = urllib.request.Request(
            self.url + ref,
            headers={
                "Authorization": "Bearer " + self.token,
                "Accept": media,
            },
        )
        with urllib.request.urlopen(request, timeout=15) as response:
            data = response.read()
            require(response.headers.get_content_type() == media, "wrong media type")
            require(response.headers["Docker-Content-Digest"] == sha(data), "wrong registry digest")
            return data

    def publish(self, tag, data):
        request = urllib.request.Request(
            self.url + tag,
            method="PUT",
            data=data,
            headers={
                "Authorization": "Bearer " + self.token,
                "Content-Type": INDEX,
            },
        )
        with urllib.request.urlopen(request, timeout=15) as response:
            require(response.status == 201, "publication failed")
        require(self.get(tag) == data, f"verification failed for {tag}")


def verified_indexes(registry, digests):
    def read_index(arch):
        ref = digests[arch]
        require(re.fullmatch(r"sha256:[a-f0-9]{64}", ref), "invalid digest")
        data = registry.get(ref)
        require(sha(data) == ref, "wrong source digest")
        return data

    def check_child(entry):
        body = registry.get(entry["digest"], MANIFEST)
        require(len(body) == entry["size"] and sha(body) == entry["digest"], "missing or corrupt child")

    with ThreadPoolExecutor(max_workers=4) as pool:
        keys = (*ARCHES, "index")
        raw = dict(zip(keys, pool.map(read_index, keys)))

    children = []
    for arch in keys:
        index = json.loads(raw[arch])
        require(index["mediaType"] == INDEX and index["schemaVersion"] == 2, "invalid OCI index")
        entries = index["manifests"]
        if arch == "index":
            require(
                sorted(entries, key=lambda e: e["digest"]) == sorted(children, key=lambda e: e["digest"]),
                "combined index differs from native builds",
            )
            continue
        images = [e for e in entries if e["platform"]["os"] == "linux"]
        require(len(images) == 1 and images[0]["platform"]["architecture"] == arch, "wrong platform")
        require(len(entries) >= 2, "missing attestation")
        for entry in entries:
            require(entry["mediaType"] == MANIFEST, "invalid descriptor")
            if entry != images[0]:
                annotations = entry["annotations"]
                require(
                    annotations["vnd.docker.reference.type"] == "attestation-manifest"
                    and annotations["vnd.docker.reference.digest"] == images[0]["digest"]
                    and entry["platform"] == {"architecture": "unknown", "os": "unknown"},
                    "invalid attestation",
                )
        children.extend(entries)
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(check_child, children))
    return raw


def output(name, value):
    with open(ENV["GITHUB_OUTPUT"], "a") as out:
        print(f"{name}={value}", file=out)


def resolve(server):
    try:
        key = fingerprint(server)
    except (ValueError, KeyError, IndexError, OSError) as exc:
        return "miss", f"unsupported inputs ({exc})"
    output(server + "_key", key)
    if ENV["FORCE_REBUILD"] == "true" or ENV["GITHUB_REF_TYPE"] == "tag":
        return "miss", "forced refresh or release"
    try:
        digests, origin = lookup(key)
        registry = Registry(server)
        indexes = verified_indexes(registry, digests)
    except (
        OSError,
        HTTPException,
        ValueError,
        KeyError,
        TypeError,
        zipfile.BadZipFile,
        subprocess.SubprocessError,
    ) as exc:
        return "miss", f"{key} ({exc})"

    # Once publication begins, never fall back to another writer.
    tags = [ENV["GITHUB_SHA"]]
    if ENV["GITHUB_REF"] == "refs/heads/main":
        tags.append("latest")
    for tag in tags:
        for arch, data in indexes.items():
            registry.publish(tag if arch == "index" else f"{tag}-{arch}", data)
    return "hit", f"{key} from {origin} {digests}"


def record(server, directory=Path(".")):
    require(ENV["GITHUB_REF"] == "refs/heads/main", "only main can record")
    digests = {arch: ENV[arch.upper()] for arch in ARCHES}
    metadata = json.loads((directory / "manifest.json").read_text())
    digests["index"] = metadata["containerimage.descriptor"]["digest"]
    verified_indexes(Registry(server), digests)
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
    parser.add_argument("--record", choices=["llm", "mcp"])
    server = parser.parse_args().record
    if server:
        record(server)
        return
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(report, ("llm", "mcp")))


if __name__ == "__main__":
    main()
