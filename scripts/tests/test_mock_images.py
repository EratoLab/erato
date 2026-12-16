import io
import json
import os
import shutil
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "scripts/ci"), str(ROOT / "scripts/tests")]
import mock_images as ci
import image_reuse as reuse
from fake_registry import Registry
from mock_inputs import fingerprint


class Inputs(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        self.backend = self.repo / "backend"
        for name in (
            "Cargo.toml",
            "Cargo.lock",
            "rust-toolchain.toml",
            ".dockerignore",
            "Dockerfile.mock-llm-server",
            "Dockerfile.mock-mcp-server",
            "mock-llm-server",
            "mock-mcp-server",
        ):
            path = ROOT / "backend" / name
            self.backend.mkdir(exist_ok=True)
            if path.is_dir():
                shutil.copytree(path, self.backend / name)
            else:
                shutil.copy(path, self.backend)
        workflow = Path(".github/workflows/docker-build.yml")
        (self.repo / workflow.parent).mkdir(parents=True)
        shutil.copy(ROOT / workflow, self.repo / workflow)

    def keys(self):
        return {m: fingerprint(m, self.repo) for m in ("llm", "mcp")}

    def test_invalidation(self):
        for name, affected in [
            ("erato/src/main.rs", []),
            ("mock-llm-server/src/main.rs", ["llm"]),
            ("mock-mcp-server/src/main.rs", ["mcp"]),
            ("Dockerfile.mock-llm-server", ["llm"]),
            ("Dockerfile.mock-mcp-server", ["mcp"]),
            ("Dockerfile.mock-mcp-server.dockerignore", ["mcp"]),
            ("mock-llm-server/Cargo.toml", ["llm"]),
            ("mock-llm-server/image_data/cat_image.base64", ["llm", "mcp"]),
            ("Cargo.lock", ["llm", "mcp"]),
            ("Cargo.toml", ["llm", "mcp"]),
            ("rust-toolchain.toml", ["llm", "mcp"]),
            (".dockerignore", ["llm", "mcp"]),
            (".cargo/config.toml", ["llm", "mcp"]),
        ]:
            with self.subTest(path=name):
                before = self.keys()
                path = self.backend / name
                path.parent.mkdir(exist_ok=True, parents=True)
                with path.open("a") as out:
                    out.write("\n# edit\n")
                self.assertEqual([m for m, key in self.keys().items() if key != before[m]], affected)

    def test_mode_and_absence(self):
        path = self.backend / "Dockerfile.mock-llm-server.dockerignore"
        before = self.keys()
        path.touch()
        after = self.keys()
        self.assertNotEqual(before, after)
        path.chmod(0o755)
        self.assertNotEqual(after, self.keys())

    def test_unknown_inputs(self):
        for name, text in [
            ("build.rs", ""),
            ("src/external.rs", 'include_bytes!("../../data");'),
            ("Cargo.toml", 'local = {path="../local"}'),
        ]:
            path = self.backend / "mock-llm-server" / name
            with path.open("a") as out:
                out.write("\n" + text)
            with self.assertRaises(ValueError):
                fingerprint("llm", self.repo)
            path.unlink()


@patch.dict(
    os.environ,
    GITHUB_REF="refs/pull/42/merge",
    GITHUB_SHA="abc",
    GITHUB_REF_TYPE="branch",
    FORCE_REBUILD="false",
    GITHUB_REPOSITORY="org/repo",
    MOCK_LLM_SERVER_IMAGE_NAME="llm",
    MOCK_MCP_SERVER_IMAGE_NAME="mcp",
)
class Reuse(unittest.TestCase):
    def setUp(self):
        self.registry = {m: Registry() for m in ("llm", "mcp")}
        self.enterContext(patch.object(ci, "Registry", side_effect=self.registry.get))
        self.enterContext(patch.object(ci, "fingerprint", side_effect=lambda m: m))
        self.enterContext(patch.object(ci, "output"))

    def test_combinations(self):
        for hits in ((), ("mcp",), ("llm",), ("llm", "mcp")):

            def lookup(key, *, producer, events):
                self.assertEqual(producer, f"create-manifests-mock-{key}-server")
                if key not in hits:
                    raise OSError("lookup failure")
                return self.registry[key].digests, "main"

            with self.subTest(hits=hits), patch.object(ci, "lookup", lookup):
                for name, registry in self.registry.items():
                    registry.tags.clear()
                    result, _ = ci.resolve(name)
                    self.assertEqual(result, "hit" if name in hits else "miss")
                    expected = {
                        "abc" + suffix: registry.digests[arch]
                        for arch, suffix in (("amd64", "-amd64"), ("arm64", "-arm64"), ("index", ""))
                    }
                    self.assertEqual(registry.tags, expected if name in hits else {})

    def test_main_latest_and_failed_publication(self):
        os.environ["GITHUB_REF"] = "refs/heads/main"
        registry = self.registry["llm"]
        with patch.object(ci, "lookup", return_value=(registry.digests, "main")):
            self.assertEqual(ci.resolve("llm")[0], "hit")
            self.assertEqual(
                set(registry.tags),
                {tag + suffix for tag in ("abc", "latest") for suffix in ("", "-amd64", "-arm64")},
            )
            with patch.object(registry, "publish", side_effect=OSError), self.assertRaises(OSError):
                ci.resolve("llm")

    def test_bypass(self):
        for env in ({"FORCE_REBUILD": "true"}, {"GITHUB_REF_TYPE": "tag"}):
            with patch.dict(os.environ, env), patch.object(ci, "lookup") as lookup:
                self.assertEqual(ci.resolve("mcp")[0], "miss")
                lookup.assert_not_called()

    def test_incomplete(self):
        for broken in ("arm64", "index", "child", "attestation"):
            registry = self.registry["mcp"] = Registry()
            if broken == "child":
                del registry.data[ci.sha(b"amd64")]
            elif broken == "attestation":
                registry.index("amd64", [registry.descriptor("amd64")])
            else:
                del registry.digests[broken]
            with patch.object(ci, "lookup", return_value=(registry.digests, "main")):
                self.assertEqual(ci.resolve("mcp")[0], "miss")
                self.assertFalse(registry.tags)

    def test_mapping_published_only_after_verified_main_build(self):
        registry = self.registry["mcp"]
        digests = registry.digests
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            mapping = directory / "mapping.json"
            os.environ.update(KEY="mcp", AMD64=digests["amd64"], ARM64=digests["arm64"])
            ci.assemble("mcp", directory)
            self.assertFalse(mapping.exists())
            self.assertEqual(registry.tags, {"abc": digests["index"]})
            with patch.dict(os.environ, GITHUB_REF_TYPE="tag", RELEASE_VERSION="1.2.3"):
                ci.assemble("mcp", directory)
                self.assertEqual(registry.tags["1.2.3"], digests["index"])
                self.assertFalse(mapping.exists())
            os.environ["GITHUB_REF"] = "refs/heads/main"
            with patch.dict(registry.data, clear=True), self.assertRaises(KeyError):
                ci.assemble("mcp", directory)
            self.assertFalse(mapping.exists())
            ci.assemble("mcp", directory)
            self.assertEqual(
                json.loads(mapping.read_text()), {"key": "mcp", "revision": "abc", "digests": digests}
            )

    def test_corrupt_destination(self):
        client = object.__new__(reuse.Registry)
        client.url, client.token = "https://example.invalid/", "test"
        client.get = lambda tag: b"changed"
        with patch("urllib.request.urlopen") as request:
            request.return_value.__enter__.return_value.status = 201
            with self.assertRaisesRegex(ValueError, "verification failed"):
                client.publish("abc", b"original")

    def test_trust_and_age(self):
        origin = {"head_branch": "main", "id": 123}
        run = dict(
            origin,
            event="push",
            conclusion="success",
            head_repository={"full_name": "org/repo"},
            head_sha="rev",
            created_at="1970-01-01T00:00:00Z",
            path=".github/workflows/docker-build.yml",
        )
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as files:
            files.writestr(
                "mapping.json",
                json.dumps({"key": "llm", "revision": "rev", "digests": self.registry["llm"].digests}),
            )
        artifact = {"workflow_run": origin, "expired": False, "id": 1, "digest": ci.sha(archive.getvalue())}
        artifacts = json.dumps({"artifacts": [artifact]})
        with patch.object(ci.time, "time", return_value=10):
            for change in (
                {"event": "pull_request"},
                {"head_branch": "other"},
                {"path": "other"},
                {"head_repository": {"full_name": "other"}},
            ):
                with patch.object(reuse, "api", side_effect=[artifacts, json.dumps(run | change)]):
                    self.assertEqual(ci.resolve("llm")[0], "miss")
            producer = {"name": "create-manifests-mock-llm-server", "conclusion": "success"}
            for change in ({"conclusion": "failure"}, {"name": "create-manifests-mock-mcp-server"}):
                jobs = json.dumps({"jobs": [producer | change]})
                with patch.object(reuse, "api", side_effect=[artifacts, json.dumps(run), jobs]):
                    self.assertEqual(ci.resolve("llm")[0], "miss")
            jobs = json.dumps({"jobs": [producer, {"name": "frontend-test", "conclusion": "failure"}]})
            for event in ("push", "schedule", "workflow_dispatch"):
                failed = run | {"event": event, "conclusion": "failure", "status": "completed"}
                responses = [artifacts, json.dumps(failed), jobs, archive.getvalue()]
                with patch.object(reuse, "api", side_effect=responses):
                    self.assertEqual(ci.resolve("llm")[0], "hit")
        self.assertFalse(reuse.trusted(run, reuse.MAX_AGE, producer["name"], ("push",)))
        with patch.object(reuse, "api", return_value=b'{"artifacts": []}'):
            self.assertEqual(ci.resolve("llm")[0], "miss")
