"""Identity, private kubeconfig and published endpoints for named erato-local clusters."""

import argparse
import hashlib
import json
import os
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

from k3d_common import VALID_SCENARIOS

ROOT = Path(__file__).resolve().parents[2]


def instance_label(value):
    if not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", value):
        raise argparse.ArgumentTypeError("expected a lowercase DNS label (1–63 characters)")
    return value


def add_selection(parser):
    parser.add_argument("--instance", type=instance_label, default=os.environ.get("E2E_INSTANCE"))
    parser.add_argument("--scenario", choices=VALID_SCENARIOS,
                        default=os.environ.get("E2E_SCENARIO", "basic"))


def port_number(value):
    port = int(value)
    if not 0 <= port <= 65535:
        raise argparse.ArgumentTypeError("expected a port from 0 to 65535")
    return port


def add_port(parser, name):
    variable = "E2E_" + name.upper().replace("-", "_") + "_PORT"
    parser.add_argument(f"--{name}-port", type=port_number, default=os.getenv(variable, "0"),
                        help=f"Override {variable} (default 0 selects a free port)")


@dataclass(frozen=True)
class Instance:
    scenario: str
    label: str

    def __post_init__(self):
        instance_label(self.label)
        if self.scenario not in VALID_SCENARIOS:
            raise ValueError(f"Unknown scenario: {self.scenario}")

    @property
    def name(self):
        digest = hashlib.sha256(f"{ROOT}/{self.scenario}/{self.label}".encode()).hexdigest()[:10]
        return f"erato-{self.label[:12].rstrip('-')}-{digest}"

    @property
    def state(self):
        return ROOT / "tmp" / "e2e" / self.name

    @property
    def kubeconfig(self):
        return self.state / "kubeconfig"

    def activate(self):
        self.state.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.environ["KUBECONFIG"] = str(self.kubeconfig)
        # Concurrent helm repo adds and cache refreshes must stay private.
        os.environ["HELM_REPOSITORY_CONFIG"] = str(self.state / "repositories.yaml")
        os.environ["HELM_REPOSITORY_CACHE"] = str(self.state / "helm-cache")

    def refresh_kubeconfig(self):
        config = subprocess.check_output(["k3d", "kubeconfig", "get", self.name])
        self.kubeconfig.write_bytes(config)
        self.kubeconfig.chmod(0o600)
        subprocess.run(["kubectl", "config", "set-context", "--current", "--namespace", self.name],
                       check=True, stdout=subprocess.DEVNULL)

    def endpoints(self, ingress=0, dex=0, api=0):
        bindings = json.loads(subprocess.check_output([
            "docker", "inspect", "--format", "{{json .NetworkSettings.Ports}}",
            f"k3d-{self.name}-serverlb",
        ]))
        def published(target, expected):
            port = next((int(b["HostPort"]) for b in bindings.get(f"{target}/tcp") or []
                         if b["HostIp"] == "127.0.0.1"), None)
            if port is None:
                raise ValueError(f"{self.name} has no loopback binding for port {target}")
            if expected and port != expected:
                raise ValueError(f"{self.name} already publishes {target} on {port}, requested {expected}")
            return port

        https = published(443, ingress)
        http = published(80, dex)
        published(6443, api)
        domain = f"{self.name}.localhost"
        return {"app": f"https://app.{domain}:{https}", "dex": f"http://dex.{domain}:{http}",
                "sandbox": f"https://mcp-apps.{domain}:{https}",
                "embedded": f"https://embedded-host.{domain}:{https}"}
