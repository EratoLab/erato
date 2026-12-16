"""Verify GitHub Actions image mappings and copy exact OCI indexes in Harbor."""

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

ARCHES = ("amd64", "arm64")

INDEX = "application/vnd.oci.image.index.v1+json"
MANIFEST = "application/vnd.oci.image.manifest.v1+json"
MAX_AGE = 7 * 86400
ENV = os.environ
LOOKUP_ERRORS = (
    OSError,
    HTTPException,
    ValueError,
    KeyError,
    TypeError,
    zipfile.BadZipFile,
    subprocess.SubprocessError,
)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def docker_action_pins(workflows):
    # Include the resolved builder commits without invalidating the image
    # every time an unrelated action changes.
    lock = (workflows / "actions.lock").read_text()
    pins = re.findall(
        r"^    'useblacksmith/(?:build-push-action|setup-docker-builder)@[^\n]+\n"
        r"        ref: [^\n]+\n        commit: [^\n]+",
        lock, re.M,
    )
    require(len(pins) == 2, "review Docker action pins")
    return pins


def hash_context(digest, root, paths, *, exclude=()):
    """Hash the working tree, including directories, file modes and untracked inputs."""
    for path in sorted(paths):
        if path in exclude:
            continue
        require(not path.is_symlink(), "symlink in build context")
        mode = path.stat().st_mode
        require(path.is_dir() or path.is_file(), "unsupported context entry")
        data = path.read_bytes() if path.is_file() else b""
        digest.update(json.dumps([path.relative_to(root).as_posix(), mode, len(data)]).encode())
        digest.update(data)
        if path.is_dir():
            hash_context(digest, root, path.iterdir(), exclude=exclude)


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


def trusted(run, now, producer, events):
    if not (
        run["event"] in events
        and run["head_branch"] == "main"
        and run["head_repository"]["full_name"] == ENV["GITHUB_REPOSITORY"]
        and run["path"] == ".github/workflows/docker-build.yml"
        and 0 <= now - datetime.fromisoformat(run["created_at"]).timestamp() < MAX_AGE
    ):
        return False
    # Unrelated jobs may still be running or have failed. Only the job
    # that publishes this mapping can establish its success.
    jobs = json.loads(api(f"runs/{run['id']}/jobs?per_page=100"))["jobs"]
    return any(job["name"] == producer and job["conclusion"] == "success" for job in jobs)


def lookup(key, *, producer, events=("push",)):
    # Artifact names alone are untrusted. PRs can upload identically named
    # artifacts, but cannot attach one to a protected main workflow run.
    artifacts = json.loads(api(f"artifacts?name={key}&per_page=100"))["artifacts"]
    for artifact in artifacts:
        origin = artifact["workflow_run"]
        if artifact["expired"] or origin["head_branch"] != "main":
            continue
        run = json.loads(api(f"runs/{origin['id']}"))
        if not trusted(run, time.time(), producer, events):
            continue
        archive = api(f"artifacts/{artifact['id']}/zip")
        require(sha(archive) == artifact["digest"], "wrong artifact digest")
        with zipfile.ZipFile(io.BytesIO(archive)) as files:
            record = json.loads(files.read("mapping.json"))
        require(record["key"] == key and record["revision"] == run["head_sha"], "wrong origin")
        return record["digests"], f"{run['head_sha']} built {run['created_at']} (run {run['id']})"
    raise ValueError("no fresh main mapping")


class Registry:
    def __init__(self, name):
        host = "https://" + ENV["REGISTRY"]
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


def read_index(registry, ref):
    require(re.fullmatch(r"sha256:[a-f0-9]{64}", ref), "invalid digest")
    data = registry.get(ref)
    require(sha(data) == ref, "wrong source digest")
    index = json.loads(data)
    require(index["mediaType"] == INDEX and index["schemaVersion"] == 2, "invalid OCI index")
    return data, index["manifests"]


def platform_entries(entries, arches):
    """Match each image with all of its attestations, independent of descriptor order."""
    images = [e for e in entries if e["platform"]["os"] == "linux"]
    require(sorted(e["platform"]["architecture"] for e in images) == sorted(arches), "wrong platform")
    by_digest = {e["digest"]: e["platform"]["architecture"] for e in images}
    require(len(by_digest) == len(images), "duplicate image")
    groups = {arch: [] for arch in arches}
    for entry in entries:
        require(entry["mediaType"] == MANIFEST, "invalid descriptor")
        require(re.fullmatch(r"sha256:[a-f0-9]{64}", entry["digest"]), "invalid child digest")
        if entry["platform"]["os"] == "linux":
            arch = entry["platform"]["architecture"]
        else:
            annotations = entry["annotations"]
            require(
                annotations["vnd.docker.reference.type"] == "attestation-manifest"
                and annotations["vnd.docker.reference.digest"] in by_digest
                and entry["platform"] == {"architecture": "unknown", "os": "unknown"},
                "invalid attestation",
            )
            arch = by_digest[annotations["vnd.docker.reference.digest"]]
        groups[arch].append(entry)
    require(all(len(group) >= 2 for group in groups.values()), "missing attestation")
    return groups


def verify_children(registry, children):
    def check_child(entry):
        body = registry.get(entry["digest"], MANIFEST)
        require(len(body) == entry["size"] and sha(body) == entry["digest"], "missing or corrupt child")

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(check_child, children))


def make_index(children):
    return json.dumps({"mediaType": INDEX, "schemaVersion": 2, "manifests": children}).encode()


def verified_indexes(registry, digests, *, keys=(*ARCHES, "index"), assemble=False):
    with ThreadPoolExecutor(max_workers=4) as pool:
        indexes = pool.map(lambda key: read_index(registry, digests[key]), keys)

    raw = {}
    children = []
    for arch, (data, entries) in zip(keys, indexes):
        raw[arch] = data
        if arch == "index":
            require(
                sorted(entries, key=lambda e: e["digest"]) == sorted(children, key=lambda e: e["digest"]),
                "combined index differs from native builds",
            )
        else:
            platform_entries(entries, (arch,))
            children.extend(entries)
    verify_children(registry, children)
    if assemble:
        raw["index"] = make_index(children)
    return raw


def output(name, value):
    with open(ENV["GITHUB_OUTPUT"], "a") as out:
        print(f"{name}={value}", file=out)
