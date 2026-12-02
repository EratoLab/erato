"""Run a workstation Erato process behind one named cluster's ingress."""

import fcntl
import ipaddress
import json
import os
import re
import signal
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import ExitStack, contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from k3d_instance import ROOT

APP = "erato-local-erato-app"


def output(*args, **kwargs):
    return subprocess.check_output(args, text=True, **kwargs)


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


@contextmanager
def forward(kube, service, remote, local=0):
    """Let kubectl bind the requested loopback port and report the assigned port."""
    with tempfile.TemporaryFile() as log:
        proc = subprocess.Popen([*kube, "port-forward", "--address", "127.0.0.1",
                                 f"svc/{service}", f"{local or ''}:{remote}"],
                                stdout=log, stderr=subprocess.STDOUT)
        try:
            # kubectl logs every connection. A pipe left unread after startup
            # would eventually fill and block a long-running backend.
            deadline = time.monotonic() + 60
            while time.monotonic() < deadline:
                message = os.pread(log.fileno(), 4096, 0).decode(errors="replace")
                if proc.poll() is not None:
                    raise RuntimeError(f"Could not forward {service}:{remote}: {message}")
                binding = re.search(r"Forwarding from 127\.0\.0\.1:(\d+) ->", message)
                if binding:
                    yield int(binding[1])
                    return
                time.sleep(0.1)
            raise RuntimeError(f"Timed out forwarding {service}:{remote}")
        finally:
            stop(proc)


def addresses(instance):
    if sys.platform == "darwin":
        return "127.0.0.1", "host.docker.internal"
    network = json.loads(output("docker", "network", "inspect", f"k3d-{instance.name}"))[0]
    for subnet in network["IPAM"]["Config"]:
        gateway = subnet.get("Gateway")
        if gateway and ipaddress.ip_address(gateway).version == 4:
            return gateway, gateway
    raise RuntimeError(f"No IPv4 gateway on {instance.name}'s bridge")


def copy_configuration(kube, directory, forwards):
    # Read the actual mounted configs, including optional scenario secrets.
    spec = json.loads(output(*kube, "get", "deployment", APP, "-o", "json"))["spec"]["template"]["spec"]
    backend = next(c for c in spec["containers"] if c["name"] == "erato-backend")
    for mount in backend["volumeMounts"]:
        path = Path(mount["mountPath"])
        if path.parent == Path("/app") and path.suffix == ".toml":
            content = output(*kube, "exec", f"deployment/{APP}", "-c", "erato-backend", "--", "cat", str(path))
            for endpoint, local in forwards.items():
                content = content.replace(f"http://{endpoint}", f"http://127.0.0.1:{local}")
            (directory / path.name).write_text(content)


def detach(instance):
    with (instance.state / "native.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            (instance.state / "detach").touch()
            # The worker releases the lock after restoring the deployment.
            fcntl.flock(lock, fcntl.LOCK_EX)
            return
        # A standalone k3d_connect (or an interrupted native command) can
        # leave the instance daemon running without a workstation process.
        daemon = output("docker", "ps", "--filter", f"name=^/{instance.name}$", "--format", "{{.Names}}")
        if daemon.strip() == instance.name:
            subprocess.run(["telepresence", "--use", f"^{instance.name}$", "quit"], check=True)


def connect(instance):
    # Telepresence selects its Docker subnet before reserving it.
    lock_path = Path("/tmp") / f"erato-e2e-telepresence-{os.getuid()}.lock"
    with lock_path.open("a") as connect_lock:
        fcntl.flock(connect_lock, fcntl.LOCK_EX)
        subprocess.run(["telepresence", "connect", "--docker", "--name", instance.name,
                        "--kubeconfig", str(instance.kubeconfig), "--context", f"k3d-{instance.name}",
                        "--namespace", instance.name], check=True)


def native(instance, kube, local_port, database_port):
    def terminate(signum, frame):
        raise SystemExit(128 + signum)

    signal.signal(signal.SIGTERM, terminate)
    with (instance.state / "native.lock").open("a") as lock, ExitStack() as cleanup:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError(f"Native backend already running for {instance.name}") from None
        detach_file = instance.state / "detach"
        detach_file.unlink(missing_ok=True)
        bundle = instance.state / "frontend"
        subprocess.run(["pnpm", "run", "build:app", "--outDir", str(bundle), "--emptyOutDir"],
                       cwd=ROOT / "frontend", check=True)
        backend = ROOT / "backend"
        subprocess.run(["cargo", "build", "--locked", "--bin", "erato"], cwd=backend, check=True)
        metadata = json.loads(output("cargo", "metadata", "--no-deps", "--format-version", "1", cwd=backend))
        binary = Path(metadata["target_directory"]) / "debug" / "erato"
        directory = Path(cleanup.enter_context(tempfile.TemporaryDirectory(dir=instance.state)))

        db_port = cleanup.enter_context(forward(kube, "erato-local-postgres-rw", 5432, database_port))
        forwards = {}
        for service, port in [("erato-local-mock-llm-server", 44320),
                              ("erato-local-mock-mcp-server", 44321), ("seaweedfs-s3", 8333)]:
            if output(*kube, "get", "svc", service, "--ignore-not-found", "-o", "name").strip():
                forwards[f"{service}:{port}"] = cleanup.enter_context(forward(kube, service, port))
        copy_configuration(kube, directory, forwards)

        host, destination = addresses(instance)
        # Hold the port through the potentially slow Telepresence rollout.
        reservation = cleanup.enter_context(socket.socket())
        reservation.bind((host, local_port))
        port = reservation.getsockname()[1]
        daemon = ["telepresence", "--use", f"^{instance.name}$"]
        connect(instance)
        cleanup.callback(subprocess.run, [*kube, "rollout", "status", f"deployment/{APP}", "--timeout=180s"], check=True)
        cleanup.callback(subprocess.run, [*daemon, "quit"], check=True)
        env_file = directory / "pod.json"
        subprocess.run([*daemon, "replace", APP, "--container", "erato-backend", "--mount=false",
                        "--address", destination, "--port", f"{port}:http", "--env-json", str(env_file)],
                       check=True)
        pod_env = json.loads(env_file.read_text())
        uri = urlsplit(pod_env["DATABASE_URL"])
        credentials = uri.netloc.rsplit("@", 1)[0]
        env = {**os.environ, **pod_env,
               "DATABASE_URL": uri._replace(netloc=f"{credentials}@127.0.0.1:{db_port}").geturl(),
               "HTTP_HOST": host, "HTTP_PORT": str(port), "ERATO_SKIP_DOTENV": "1",
               "FRONTEND__WEB_FRONTEND_BUNDLE_PATH": str(bundle),
               "INTEGRATIONS__PROMETHEUS__ENABLED": "false"}
        reservation.close()
        proc = subprocess.Popen([binary], cwd=directory, env=env)
        cleanup.callback(stop, proc)
        print(f"Native backend on {host}:{port}, database on 127.0.0.1:{db_port}. "
              f"Open {instance.endpoints()['app']}. Press Ctrl-C to detach.", flush=True)
        try:
            while not detach_file.exists():
                if proc.poll() is not None:
                    raise RuntimeError(f"Native backend exited with status {proc.returncode}")
                time.sleep(0.5)
        except KeyboardInterrupt:
            pass
