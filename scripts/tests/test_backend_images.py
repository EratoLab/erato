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
import backend_images as ci
import image_reuse as reuse
from backend_inputs import fingerprints
from fake_registry import Registry


class Inputs(unittest.TestCase):
    def setUp(self):
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.backend = self.repo / "backend"
        self.backend.mkdir()
        for name in (
            "Dockerfile", "Dockerfile.dockerignore", "Dockerfile.sqitch-migrator",
            "Dockerfile.sqitch-migrator.dockerignore", ".dockerignore", "Cargo.lock", "rust-toolchain.toml",
        ):
            shutil.copy(ROOT / "backend" / name, self.backend)
        self.workflow = self.repo / ".github/workflows/docker-build.yml"
        shutil.copytree(ROOT / ".github/workflows", self.workflow.parent)

    def test_frontend_and_ignored_target(self):
        keys = fingerprints(self.repo)
        self.assertNotEqual(keys["amd64"], keys["arm64"])
        (self.repo / "frontend").mkdir()
        (self.repo / "frontend/index.html").touch()
        (self.backend / "target").mkdir()
        (self.backend / "target/erato").touch()
        self.assertEqual(keys, fingerprints(self.repo))

    def test_independent_inputs_on_both_platforms(self):
        def keys():
            return {image: fingerprints(self.repo, image) for image in ("backend", "sqitch")}

        cases = {
            (): (
                "Dockerfile.mock-llm-server", "Dockerfile.mock-mcp-server",
                "mock-mcp-server/src/main.rs", "mock-llm-server/image_data/cat_image.base64",
                "erato/tests/integration.rs", "policy/backend/backend_test.rego", ".dockerignore",
            ),
            ("backend",): (
                "erato/src/main.rs", "erato/build.rs", "erato_config/src/lib.rs", "Cargo.toml",
                "Cargo.lock", "mock-llm-server/Cargo.toml", ".cargo/config.toml", "rust-toolchain.toml",
                "Dockerfile", "Dockerfile.dockerignore", "about.hbs", "about.toml",
                "erato-config-schema/README.md", "erato-config-schema/LICENSE",
                "erato/src/services/adaptive_cards/tool_call_cards.generated.js",
                "policy/backend/backend.rego", "generated/openapi.json",
            ),
            ("sqitch",): (
                "sqitch/deploy/test.sql", "sqitch/revert/test.sql", "sqitch/verify/test.sql",
                "sqitch/deploy_distributed.sh", "sqitch/sqitch.plan", "sqitch/sqitch.conf",
                "Dockerfile.sqitch-migrator", "Dockerfile.sqitch-migrator.dockerignore",
            ),
            ("backend", "sqitch"): ("sqitch/latest_change.txt",),
        }
        before = keys()
        for expected, names in cases.items():
            for name in names:
                with self.subTest(path=name):
                    path = self.backend / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with path.open("a") as out:
                        out.write("\n# change\n")
                    after = keys()
                    for arch in reuse.ARCHES:
                        changed = tuple(image for image in before if before[image][arch] != after[image][arch])
                        self.assertEqual(changed, expected)
                    before = after

        script = self.backend / "sqitch/deploy_distributed.sh"
        script.chmod(0o755)
        self.assertNotEqual(before["sqitch"], keys()["sqitch"])
        self.assertEqual(before["backend"], keys()["backend"])

    def test_scoped_rules_and_base_pin(self):
        backend = fingerprints(self.repo)
        sqitch = fingerprints(self.repo, "sqitch")
        self.assertNotEqual(sqitch["amd64"], sqitch["arm64"])
        dockerfile = self.backend / "Dockerfile.sqitch-migrator"
        dockerfile.write_text("FROM debian@sha256:" + "1" * 64)
        self.assertNotEqual(sqitch, fingerprints(self.repo, "sqitch"))
        dockerfile.write_text("FROM debian:latest")
        with self.assertRaisesRegex(ValueError, "unpinned"):
            fingerprints(self.repo, "sqitch")
        self.assertEqual(backend, fingerprints(self.repo))
        rules = self.backend / "Dockerfile.dockerignore"
        rules.write_text("**\n!*/src\n")
        with self.assertRaisesRegex(ValueError, "unsupported rule"):
            fingerprints(self.repo)

    def test_bases_and_build_arguments(self):
        original = fingerprints(self.repo)
        dockerfile = self.backend / "Dockerfile"
        dockerfile.write_text("FROM image@sha256:" + "1" * 64)
        pinned = fingerprints(self.repo)
        self.assertNotEqual(original, pinned)
        source = self.workflow.read_text()
        marker = "          file: ./backend/Dockerfile\n"
        self.workflow.write_text(source.replace(marker, marker + "          build-args: ERATO_FEATURES=test\n"))
        self.assertNotEqual(pinned, fingerprints(self.repo))
        self.workflow.write_text(source.replace(marker, marker + "          build-args: ${{ env.FLAGS }}\n"))
        with self.assertRaisesRegex(ValueError, "dynamic"):
            fingerprints(self.repo)
        dockerfile.write_text("FROM image:latest")
        with self.assertRaisesRegex(ValueError, "unpinned"):
            fingerprints(self.repo)


@patch.dict(
    os.environ,
    GITHUB_SHA="current",
    GITHUB_REF="refs/pull/42/merge",
    GITHUB_EVENT_NAME="pull_request",
    GITHUB_REPOSITORY="org/repo",
    BACKEND_IMAGE_NAME="erato/backend",
    SQITCH_MIGRATOR_IMAGE_NAME="erato/app-sqitch-migrator",
)
class Reuse(unittest.TestCase):
    def setUp(self):
        self.registry = Registry()
        self.enterContext(patch.object(ci, "Registry", return_value=self.registry))
        self.output = self.enterContext(patch.object(ci, "output"))
        self.enterContext(patch.object(reuse.time, "time", return_value=10))
        self.mapping = Path(self.enterContext(tempfile.TemporaryDirectory())) / "mapping.json"

    def test_frontend_pr_and_one_missing_platform(self):
        with patch.object(ci, "lookup", return_value=(self.registry.digests, "main")):
            for arch in reuse.ARCHES:
                self.assertIn("hit", ci.resolve(arch, arch))
                self.output.assert_called_with("digest", self.registry.digests[arch])
            self.assertEqual(set(self.registry.tags), {"current-amd64", "current-arm64"})
            del self.registry.data[self.registry.digests["arm64"]]
            self.registry.tags.clear()
            self.output.reset_mock()
            self.assertIn("miss", ci.resolve("arm64", "arm64"))
            self.assertIn("hit", ci.resolve("amd64", "amd64"))
            self.output.assert_called_once_with("digest", self.registry.digests["amd64"])
            self.assertEqual(self.registry.tags, {"current-amd64": self.registry.digests["amd64"]})

    def test_backend_hit_does_not_decide_sqitch(self):
        backend = Registry()
        with patch.object(ci, "Registry", side_effect={
            "erato/backend": backend, "erato/app-sqitch-migrator": self.registry,
        }.__getitem__), patch.object(ci, "lookup", side_effect=[
            (backend.digests, "main"), ValueError("unseeded"), (self.registry.digests, "main"),
        ]) as lookup:
            self.assertIn("hit", ci.resolve("amd64", "backend-key"))
            self.assertIn("miss", ci.resolve("amd64", "sqitch-key", sqitch=True))
            self.assertIn("current-amd64", backend.tags)
            self.assertFalse(self.registry.tags)
            os.environ.update(GITHUB_REF="refs/heads/main", GITHUB_EVENT_NAME="push")
            self.assertIn("hit", ci.resolve("amd64", "sqitch-key", sqitch=True))
            lookup.assert_called_with("sqitch-key", producer="build-native-amd64")
            self.assertEqual(set(self.registry.tags), {"current-amd64", "latest-amd64"})

    def test_invalid_images_and_failed_publication(self):
        with patch.object(ci, "lookup", return_value=(self.registry.digests, "main")):
            with patch.object(self.registry, "publish", side_effect=OSError), self.assertRaises(OSError):
                ci.resolve("amd64", "key")
            del self.registry.data[reuse.sha(b"unknown")]
            self.assertIn("miss", ci.resolve("amd64", "key"))
        wrong = {"amd64": self.registry.digests["arm64"]}
        with patch.object(ci, "lookup", return_value=(wrong, "main")):
            self.assertIn("wrong platform", ci.resolve("amd64", "key"))
        self.output.assert_not_called()
        self.assertFalse(self.registry.tags)

    def test_main_waiter_rechecks_after_producer(self):
        # Both pushes start without a mapping. The first job builds, publishes
        # and uploads before GitHub starts the next job in this group.
        with self.assertRaises(ValueError):
            ci.record("amd64", "key", self.mapping)
        os.environ.update(GITHUB_REF="refs/heads/main", GITHUB_EVENT_NAME="push", GITHUB_SHA="first")
        with patch.object(reuse, "api", return_value=b'{"artifacts": []}'):
            self.assertIn("miss", ci.resolve("amd64", "key"))
        digest = self.registry.digests["amd64"]
        self.registry.tags["first-amd64"] = digest
        os.environ["DIGEST"] = digest
        ci.record("amd64", "key", self.mapping)
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as files:
            files.write(self.mapping, "mapping.json")
        origin = {"head_branch": "main", "id": 123}
        artifact = dict(workflow_run=origin, expired=False, id=1, digest=reuse.sha(archive.getvalue()))
        artifacts = json.dumps({"artifacts": [artifact]})
        run = dict(
            origin, event="push", status="in_progress", conclusion=None,
            path=".github/workflows/docker-build.yml", created_at="1970-01-01T00:00:00Z",
            head_repository={"full_name": "org/repo"}, head_sha="first",
        )
        os.environ["GITHUB_SHA"] = "second"
        job = {"name": "build-native-amd64", "conclusion": "success"}
        for change in ({"conclusion": "failure"}, {"name": "build-native-arm64"}):
            jobs = json.dumps({"jobs": [job | change]})
            with patch.object(reuse, "api", side_effect=[artifacts, json.dumps(run), jobs]):
                self.assertIn("miss", ci.resolve("amd64", "key"))
        self.output.assert_not_called()

        jobs = json.dumps({"jobs": [job]})
        with patch.object(reuse, "api", side_effect=[artifacts, json.dumps(run), jobs, archive.getvalue()]):
            self.assertIn("hit", ci.resolve("amd64", "key"))
        self.output.assert_called_once_with("digest", digest)
        self.assertEqual(self.registry.tags, {f"{tag}-amd64": digest for tag in ("first", "second", "latest")})

        for event in ("pull_request", "schedule", "workflow_dispatch"):
            with patch.object(reuse, "api", side_effect=[artifacts, json.dumps(run | {"event": event})]):
                self.assertIn("miss", ci.resolve("amd64", "key"))

    def test_completed_run_requires_the_native_producer_to_succeed(self):
        run = dict(
            id=123, event="push", status="completed", head_branch="main",
            path=".github/workflows/docker-build.yml", created_at="1970-01-01T00:00:00Z",
            head_repository={"full_name": "org/repo"},
        )
        producer = "build-native-arm64"
        for conclusion in ("success", "failure", "cancelled"):
            for result in ("success", "failure", "cancelled", "skipped", None):
                jobs = [
                    {"name": producer, "conclusion": result},
                    {"name": "build-native-amd64", "conclusion": "success"},
                ]
                with self.subTest(workflow=conclusion, job=result), patch.object(
                    reuse, "api", return_value=json.dumps({"jobs": jobs})
                ):
                    trusted = reuse.trusted(run | {"conclusion": conclusion}, 10, producer, ("push",))
                    self.assertEqual(trusted, result == "success")


if __name__ == "__main__":
    unittest.main()
