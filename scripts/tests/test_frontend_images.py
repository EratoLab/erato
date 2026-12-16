import io
import json
import os
import re
import shutil
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "scripts/ci"), str(ROOT / "scripts/tests")]
import frontend_images as ci
import image_reuse as reuse
from fake_registry import Registry
from frontend_inputs import INPUTS, fingerprint


class Inputs(unittest.TestCase):
    def setUp(self):
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for name in INPUTS:
            path = self.repo / name
            if (ROOT / name).is_dir():
                path.mkdir(parents=True)
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy(ROOT / name, path)
        self.dockerfile = self.repo / "frontend/Dockerfile"
        shutil.copy(ROOT / "frontend/Dockerfile", self.dockerfile)
        self.workflow = self.repo / ".github/workflows/docker-build.yml"
        shutil.copytree(ROOT / ".github/workflows", self.workflow.parent)

    def test_fresh_checkout_and_backend_only(self):
        key = fingerprint(self.repo)
        for name in ("backend/main.rs", "site/content.md", "frontend/node_modules/lib/index.js",
                     "desktop-sidecar-protocol/dist/index.js", "office-addin/tmp/log"):
            path = self.repo / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()
        self.assertEqual(key, fingerprint(self.repo))
        override = self.repo / "frontend/Dockerfile.dockerignore"
        override.touch()
        changed = fingerprint(self.repo)
        self.assertNotEqual(key, changed)
        (self.repo / "frontend/node_modules/lib/index.js").write_text("now included")
        self.assertNotEqual(changed, fingerprint(self.repo))

    def test_checked_out_inputs(self):
        for name in (
            "frontend/src/app.tsx", "frontend/pnpm-lock.yaml", "frontend/package.json",
            "frontend/serve.edited.json", "frontend-utils/src/index.ts",
            "desktop-sidecar-protocol/.npmrc", "desktop-sidecar-protocol/src/main.ts",
            "office-addin/src/taskpane.ts", "office-addin/pnpm-workspace.yaml",
            "office-addin/pnpm-lock.yaml", "site/public/setup/teams/setup.ps1",
            "scripts/normalize-pnpm-license-json.mjs", ".dockerignore", "frontend/Dockerfile",
        ):
            with self.subTest(path=name):
                before = fingerprint(self.repo)
                path = self.repo / name
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("a") as out:
                    out.write("\n# edit\n")
                self.assertNotEqual(before, fingerprint(self.repo))
        key = fingerprint(self.repo)
        path.chmod(0o755)
        self.assertNotEqual(key, fingerprint(self.repo))
        (self.repo / "frontend/link").symlink_to(self.repo / "frontend-utils")
        with self.assertRaisesRegex(ValueError, "symlink"):
            fingerprint(self.repo)

    def test_recipe_settings_and_pins(self):
        key = fingerprint(self.repo)
        source = self.dockerfile.read_text()
        self.dockerfile.write_text(re.sub(r"@sha256:[a-f0-9]{64}", "@sha256:" + "1" * 64, source))
        self.assertNotEqual(key, fingerprint(self.repo))
        for change in (source.replace("@sha256:", "@unpinned:"), source + "\nCOPY other /other\n"):
            self.dockerfile.write_text(change)
            with self.assertRaisesRegex(ValueError, "Dockerfile"):
                fingerprint(self.repo)
        self.dockerfile.write_text(source)
        workflow = self.workflow.read_text()
        marker = "          file: ./frontend/Dockerfile\n"
        self.workflow.write_text(workflow.replace(marker, marker + "          build-args: FLAG=1\n"))
        self.assertNotEqual(key, fingerprint(self.repo))
        self.workflow.write_text(workflow.replace(marker, marker + "          build-args: ${{ env.FLAGS }}\n"))
        with self.assertRaisesRegex(ValueError, "dynamic"):
            fingerprint(self.repo)
        self.workflow.write_text(workflow.replace("linux/amd64,linux/arm64", "linux/amd64"))
        with self.assertRaisesRegex(ValueError, "platform"):
            fingerprint(self.repo)
        self.workflow.write_text(workflow)
        lock = self.workflow.with_name("actions.lock")
        lock.write_text(lock.read_text().replace("sha1-", "sha1-a"))
        self.assertNotEqual(key, fingerprint(self.repo))

    def test_workflow_contract(self):
        workflow = self.workflow.read_text()
        push, pr = workflow.split("\n  pull_request:", 1)
        for triggers in (push, pr.split("\nconcurrency:", 1)[0]):
            for name in INPUTS:
                pattern = name + "/**" if (ROOT / name).is_dir() else name
                self.assertIn(f"- '{pattern}'", triggers)
        job = workflow.split("\n  build-frontend:", 1)[1].split("\n  backend-inputs:", 1)[0]
        self.assertIn("steps.resolve.outputs.digest || steps.frontend.outputs.digest", job)
        self.assertIn("github.ref_type != 'tag'", job)
        self.assertIn("vars.DISABLE_FRONTEND_REUSE != 'true'", job)
        self.assertIn('$image:$RELEASE_VERSION-$arch', job)
        self.assertIn("steps.frontend.outcome == 'success'", job)
        self.assertIn("steps.record.outcome == 'success'", job)
        self.assertEqual(job.count("uses: useblacksmith/build-push-action"), 1)
        steps = job.split("\n      - ")[1:]
        self.assertIn("id: resolve", steps[1])
        for step in steps[2:6]:
            self.assertIn("if: steps.resolve.outputs.digest == ''", step)
        self.assertIn("FRONTEND_IMAGE=${{ env.FRONTEND_IMAGE_NAME }}@${{ needs.build-frontend.outputs.digest }}", workflow)
        for arch in reuse.ARCHES:
            self.assertIn(f"needs: [build-native-{arch}, build-frontend]", workflow)

    def test_final_frontend_tags_retain_original_index(self):
        # Reassembling the two platform tags can produce a different digest
        # and leave the recorded parent index untagged.
        workflow = self.workflow.read_text()
        job = workflow.split("\n  create-manifests:\n", 1)[1]
        job = re.split(r"\n  \S", job, maxsplit=1)[0]
        self.assertIn("build-frontend", job.split("env:", 1)[0])
        self.assertIn("FRONTEND_DIGEST: ${{ needs.build-frontend.outputs.digest }}", job)
        self.assertIn('docker buildx imagetools create "${tags[@]}" "$image@$FRONTEND_DIGEST"', job)


@patch.dict(
    os.environ,
    GITHUB_SHA="current",
    GITHUB_REF="refs/pull/42/merge",
    GITHUB_EVENT_NAME="pull_request",
    GITHUB_REPOSITORY="org/repo",
    FRONTEND_IMAGE_NAME="erato/frontend",
    KEY="key",
)
class Reuse(unittest.TestCase):
    def setUp(self):
        self.registry = Registry()
        self.enterContext(patch.object(ci, "Registry", return_value=self.registry))
        self.enterContext(patch.object(ci, "fingerprint", return_value="key"))
        self.output = self.enterContext(patch.object(ci, "output"))
        self.mapping = Path(self.enterContext(tempfile.TemporaryDirectory())) / "mapping.json"
        self.digest = self.registry.digests["index"]
        os.environ["DIGEST"] = self.digest

    def test_main_seed_then_fresh_pr(self):
        with self.assertRaises(ValueError):
            ci.record(self.mapping)
        with patch.dict(os.environ, GITHUB_REF="refs/heads/main", GITHUB_EVENT_NAME="push", GITHUB_SHA="seed"):
            ci.record(self.mapping)
        self.assertEqual(self.registry.tags, {"seed": self.digest})
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as files:
            files.write(self.mapping, "mapping.json")
        origin = {"head_branch": "main", "id": 123}
        artifact = dict(workflow_run=origin, expired=False, id=1, digest=reuse.sha(archive.getvalue()))
        artifacts = json.dumps({"artifacts": [artifact]})
        run = dict(
            origin, event="push", path=".github/workflows/docker-build.yml",
            created_at="1970-01-01T00:00:00Z", head_repository={"full_name": "org/repo"}, head_sha="seed",
        )
        self.enterContext(patch.object(reuse.time, "time", return_value=10))
        for event, conclusion in (("pull_request", "success"), ("push", "failure"), ("push", "success")):
            jobs = json.dumps({"jobs": [{"name": "build-frontend", "conclusion": conclusion}]})
            responses = [artifacts, json.dumps(run | {"event": event}), jobs, archive.getvalue()]
            with patch.object(reuse, "api", side_effect=responses):
                result = ci.resolve()
            if event == "push" and conclusion == "success":
                self.assertIn("hit", result)
                self.output.assert_called_with("digest", self.digest)
            else:
                self.assertIn("miss", result)
                self.assertEqual(self.registry.tags, {"seed": self.digest})
        self.assertEqual(self.registry.tags, {
            "seed": self.digest, "current-amd64": self.registry.digests["amd64"],
            "current-arm64": self.registry.digests["arm64"],
        })

    def test_main_hit_and_failed_publication(self):
        os.environ.update(GITHUB_REF="refs/heads/main", GITHUB_EVENT_NAME="push")
        with patch.object(ci, "lookup", return_value=({"index": self.digest}, "main")):
            self.assertIn("hit", ci.resolve())
            self.assertEqual(self.registry.tags, {
                f"{tag}-{arch}": self.registry.digests[arch]
                for arch in reuse.ARCHES for tag in ("current", "latest")
            })
            with patch.object(self.registry, "publish", side_effect=OSError), self.assertRaises(OSError):
                ci.resolve()

    def test_interleaved_attestations(self):
        amd, first, arm, second = json.loads(self.registry.get(self.digest))["manifests"]
        extra = dict(first, annotations=first["annotations"] | {"test": "additional"})
        self.registry.index("index", [amd, arm, second, first, extra])
        with patch.object(ci, "lookup", return_value=(self.registry.digests, "main")):
            self.assertIn("hit", ci.resolve())
        self.assertEqual(self.registry.tags["current-amd64"], reuse.sha(reuse.make_index([amd, first, extra])))
        self.assertEqual(self.registry.tags["current-arm64"], self.registry.digests["arm64"])

    def test_no_partial_hit(self):
        entries = json.loads(self.registry.get(self.digest))["manifests"]
        for broken in (
            entries[:2],  # no ARM64 image
            entries[:-1],  # no ARM64 attestation
            entries + entries[:1],  # duplicate AMD64
            entries[:-1] + [entries[1]],  # both attestations point to AMD64
            entries + [dict(entries[1], annotations={})],
        ):
            self.registry.index("index", broken)
            with patch.object(ci, "lookup", return_value=(self.registry.digests, "main")):
                self.assertIn("miss", ci.resolve())
        for ref in (self.digest, reuse.sha(b"arm64"), reuse.sha(b"unknown")):
            with patch.dict(self.registry.data, {ref: b"bad"}), patch.object(
                ci, "lookup", return_value=({"index": self.digest}, "main")
            ):
                self.assertIn("miss", ci.resolve())
        with patch.object(ci, "lookup", side_effect=OSError):
            self.assertIn("miss", ci.resolve())
        self.output.assert_called_with("key", "key")
        self.assertFalse(self.registry.tags)


if __name__ == "__main__":
    unittest.main()
