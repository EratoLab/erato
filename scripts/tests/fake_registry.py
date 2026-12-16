"""In-memory native OCI indexes and tags for CI resolver tests."""

import json

import image_reuse as reuse


class Registry:
    def __init__(self):
        self.data = {}
        self.tags = {}
        self.digests = {}
        children = []
        for arch in reuse.ARCHES:
            image = self.descriptor(arch)
            attestation = self.descriptor("unknown")
            attestation["annotations"] = {
                "vnd.docker.reference.type": "attestation-manifest",
                "vnd.docker.reference.digest": image["digest"],
            }
            self.index(arch, [image, attestation])
            children.extend([image, attestation])
        self.index("index", children)

    def descriptor(self, arch):
        body = arch.encode()
        self.data[reuse.sha(body)] = body
        return {
            "platform": {"os": "unknown" if arch == "unknown" else "linux", "architecture": arch},
            "mediaType": reuse.MANIFEST,
            "digest": reuse.sha(body),
            "size": len(body),
        }

    def index(self, arch, manifests):
        body = json.dumps({"mediaType": reuse.INDEX, "schemaVersion": 2, "manifests": manifests}).encode()
        self.data[reuse.sha(body)] = body
        self.digests[arch] = reuse.sha(body)

    def get(self, ref, media=reuse.INDEX):
        return self.data[ref]

    def publish(self, tag, body):
        self.tags[tag] = reuse.sha(body)
