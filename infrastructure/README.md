# Erato Infrastructure & deployment

This directory contains the Kubernetes infrastructure configuration for the Erato application, including Helm charts and local development environment setup.

## Prerequisites

- [k3d](https://k3d.io/) - Lightweight Kubernetes distribution
- [kubectl](https://kubernetes.io/docs/tasks/tools/) - Kubernetes command-line tool
- [Helm](https://helm.sh/) - Kubernetes package manager
- [Docker](https://www.docker.com/) - Container runtime

## Directory Structure

```
infrastructure/
├── erato-chaos-creator/ # local FastAPI/CLI failure-injection service
├── charts/             # Helm charts
│   └── erato/         # Main application chart
├── k3d/                # k3d configuration for running a local k3d cluster with erato deployed
└── scripts/            # Setup and utility scripts
```

## Local Development Setup

1. Install prerequisites (macOS):
   ```bash
   brew install k3d kubectl helm
   ```

2. Run the setup script:
   ```bash
   ./scripts/setup-dev --wait --chart-dep-update --erato-image-tag fetch-latest-main
   ```

3. Verify the installation:
   ```bash
   kubectl get pods -n erato-local-ns
   ```

## Accessing the Application

- Frontend: https://app.erato.internal:8443

## Development Workflow

1. Build and push images to local registry:
   ```bash
   docker build -t k3d-registry.localhost:5000/erato/backend:latest ./backend
   docker push k3d-registry.localhost:5000/erato/backend:latest
   ```

2. Update deployment:
   ```bash
   helm upgrade erato ./charts/erato -n erato
   ```

## Cleaning Up

To delete the local development cluster:
```bash
k3d cluster delete erato-dev
```

## Configuration

The application can be configured through the `values.yaml` file in the Helm chart. See the comments in the file for available options. 

## Concurrent worktree E2E environments

Run the following from the root of **each worktree**, in separate terminals.
The checkout path, scenario, and label together identify the cluster. Both
terminals can use the same label. The `assistants` scenario exercises the
in-cluster mock model without cloud credentials.

```sh
export E2E_INSTANCE=review E2E_SCENARIO=assistants
local_e2e=infrastructure/scripts/local-instance
# Use a published app tag with matching migrator and mock images.
infrastructure/scripts/setup-dev --wait --chart-dep-update --with-telepresence \
  --erato-image-tag fetch-latest-main
"$local_e2e" urls
```

Open each printed **app** URL in a tab in the same browser and accept the local
ingress certificate. Sign in as `admin@example.com` with password `admin`.
The app, Dex, MCP Apps sandbox, and embedded host use instance-specific
`.localhost` names. For an Entra ID scenario, register the printed app URL
with `/oauth2/callback` appended as a redirect URI in the test tenant.

For fixed ports pass `--ingress-port` (HTTPS), `--dex-port` (HTTP), or
`--api-port` to setup. The corresponding environment variables are
`E2E_INGRESS_PORT`, `E2E_DEX_PORT`, and `E2E_API_PORT`. Flags take precedence.
An omitted port or zero requests automatic allocation. Re-running setup or
`urls` reads the running cluster's bindings. To change a published port,
tear down that instance and start it again. Each command also accepts
`--instance NAME --scenario SCENARIO` in place of the exported selection.

### Check browser sessions and database isolation

In each worktree install Playwright and run the same spec against the printed
URL. Named runs select that scenario's projects and store cookies, results,
and reports under the worktree's `tmp/e2e/<cluster>/` directory.

```sh
(cd e2e-tests && pnpm install --frozen-lockfile && pnpm exec playwright install chromium)
"$local_e2e" test -- --project=chromium-assistants tests/welcome-screen-overrides.assistants.spec.ts
```

In worktree A, create a database fixture. In worktree B, the query should
return `t`. Sign out in tab A, then refresh tab B and verify that the
assistant list is still available in the original session.

```sh
# A
"$local_e2e" psql -- -c 'CREATE TABLE worktree_probe (id integer)'
# B
"$local_e2e" psql -- -Atc "SELECT to_regclass('worktree_probe') IS NULL"
```

Use `"$local_e2e" diagnostics` for workload status and events, or
`"$local_e2e" kubectl -- get pods` to inspect the selected namespace.

### Attach two native backends and tear down one

Run in both worktrees with the same selection as above. Install the native
backend's build prerequisites and Telepresence with Docker daemon support.
The command builds the frontend into the instance directory, builds the
worktree's Rust binary, and forwards ingress to it. Its database and scenario
services are reached through private loopback forwards.

```sh
(cd frontend && just install)
(cd backend && just k3d_native)
```

Keep both native terminals open. From another terminal in each worktree,
repeat the Playwright command with the same environment variables. Press
Ctrl-C in A or run `"$local_e2e" detach` from another terminal in A.
Check that A serves the packaged app again, then run `"$local_e2e" down`
in A. Refresh B in its original tab and rerun its Playwright test. Finally
detach and run `"$local_e2e" down` in B.

Use `--local-port` or `E2E_LOCAL_PORT` for the native listener and
`--database-port` or `E2E_DATABASE_PORT` for its database forward.

On a Docker VM, simultaneous k3s clusters and Telepresence connections share
the VM's memory and Linux file-watch limits. If a daemon exits during
`connect` with `couldn't initialize inotify: too many open files` in the
Telepresence connector log, check `fs.inotify.max_user_instances` inside
that VM. The two-cluster run used a 12 GiB VM with this limit set to 1024.
