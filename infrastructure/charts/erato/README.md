# erato

![Version: 0.11.0](https://img.shields.io/badge/Version-0.11.0-informational?style=flat-square) ![Type: application](https://img.shields.io/badge/Type-application-informational?style=flat-square) ![AppVersion: 0.11.0](https://img.shields.io/badge/AppVersion-0.11.0-informational?style=flat-square)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/erato)](https://artifacthub.io/packages/helm/erato/erato)

Helm chart for the Erato chat application

**Homepage:** <https://erato.chat>

## TL;DR

```bash
helm repo add erato https://eratolab.github.io/erato
helm install my-erato erato/erato
```

## Introduction

This chart bootstraps an [Erato](https://github.com/EratoLab/erato) deployment on a [Kubernetes](https://kubernetes.io) cluster using the [Helm](https://helm.sh) package manager.

Erato is a chat application that provides a modern interface for AI-powered conversations.

## Prerequisites

- Kubernetes 1.23+
- Helm 3.8.0+
- PV provisioner support in the underlying infrastructure (if persistence is required)

## Installing the Chart

To install the chart with the release name `my-erato`:

```bash
helm install my-erato erato/erato
```

The command deploys Erato on the Kubernetes cluster with default configuration. The [Parameters](#parameters) section lists the parameters that can be configured during installation.

> **Tip**: List all releases using `helm list`

## Uninstalling the Chart

To uninstall/delete the `my-erato` deployment:

```bash
helm uninstall my-erato
```

The command removes all the Kubernetes components associated with the chart and deletes the release.

## Security

This chart is statically analyzed with Kubescape during local checks and CI.

Current Kubescape compliance score thresholds by framework:

- ![Kubescape AllControls](https://img.shields.io/badge/Kubescape-AllControls-yellow) `AllControls`: 80
- ![Kubescape ArmoBest](https://img.shields.io/badge/Kubescape-ArmoBest-yellow) `ArmoBest`: 70
- ![Kubescape DevOpsBest](https://img.shields.io/badge/Kubescape-DevOpsBest-yellow) `DevOpsBest`: 80
- ![Kubescape MITRE](https://img.shields.io/badge/Kubescape-MITRE-brightgreen) `MITRE`: 100
- ![Kubescape NSA](https://img.shields.io/badge/Kubescape-NSA-yellow) `NSA`: 80
- ![Kubescape SOC2](https://img.shields.io/badge/Kubescape-SOC2-brightgreen) `SOC2`: 100

## Configuration and Installation Details

### External PostgreSQL Database

The chart requires an external PostgreSQL database. Configure the connection using:

```yaml
postgresql:
  external:
    connectionString:
      value: "postgresql://user:password@hostname:5432/database"
```

For production deployments, it's recommended to use a secret:

```yaml
postgresql:
  external:
    connectionString:
      valueFrom:
        secretKeyRef:
          name: postgres-credentials
          key: connection-string
```

### Erato Configuration File

The application configuration can be provided in three ways:

1. **Using a Secret (Recommended for Production)**:

```yaml
backend:
  configFile:
    secretName: erato-config
    secretKey: erato.toml
```

2. **Using a ConfigMap**:

```yaml
backend:
  configFile:
    configMapName: erato-config
    configMapKey: erato.toml
```

3. **Inline Configuration**:

```yaml
backend:
  configFile:
    inlineContent: |
      [server]
      host = "0.0.0.0"
      port = 8080
```

### Additional Configuration Files

You can mount additional configuration files (e.g., `*.auto.erato.toml` files) using the `backend.extraConfigFiles` array:

```yaml
backend:
  extraConfigFiles:
    - name: mcp-servers
      secretName: mcp-config-secret
      secretKey: mcp-servers.toml
    - name: custom-settings
      inlineContent: |
        [custom]
        setting = "value"
```

### Component Kits

Component kits can be mounted into the backend container under `/app/component-kits/<name>`.
Erato discovers component kits from `/app/component-kits`.

For Kubernetes 1.36 and newer, use an `image` volume to mount the component-kit OCI image directly:

```yaml
backend:
  extraVolumes:
    - name: component-kit-example
      image:
        reference: registry.example.com/erato/component-kit-example:v1
        pullPolicy: IfNotPresent
  extraVolumeMounts:
    - name: component-kit-example
      mountPath: /app/component-kits/example
      subPath: app/component-kits/example
      readOnly: true
```

For older Kubernetes versions, use an init container to copy the component kit into an `emptyDir`.
The component-kit image used as the init container must include a shell and copy utility, such as `sh` and `cp`.

```yaml
backend:
  extraInitContainers:
    - name: copy-component-kit-example
      image: registry.example.com/erato/component-kit-example:v1
      command:
        - /bin/sh
        - -c
      args:
        - cp -a /app/component-kits/example/. /component-kit/
      volumeMounts:
        - name: component-kit-example
          mountPath: /component-kit
  extraVolumes:
    - name: component-kit-example
      emptyDir: {}
  extraVolumeMounts:
    - name: component-kit-example
      mountPath: /app/component-kits/example
      readOnly: true
```

The same patterns are available for oauth2-proxy assets, such as future theme bundles, by using
`oauth2Proxy.extraVolumes`, `oauth2Proxy.extraVolumeMounts`, and `oauth2Proxy.extraInitContainers`.
For example, the older-cluster copy pattern can prepare a theme volume before oauth2-proxy starts:

```yaml
oauth2Proxy:
  extraInitContainers:
    - name: copy-oauth2-proxy-theme
      image: registry.example.com/erato/oauth2-proxy-theme:v1
      command:
        - /bin/sh
        - -c
      args:
        - cp -a /theme/. /oauth2-proxy-theme/
      volumeMounts:
        - name: oauth2-proxy-theme
          mountPath: /oauth2-proxy-theme
  extraVolumes:
    - name: oauth2-proxy-theme
      emptyDir: {}
  extraVolumeMounts:
    - name: oauth2-proxy-theme
      mountPath: /etc/oauth2-proxy/theme
      readOnly: true
```

### OAuth2 Proxy

The chart includes an optional OAuth2 Proxy for authentication. To enable it:

```yaml
oauth2Proxy:
  enabled: true
  # Scale this deployment as needed. All replicas use the same Redis session store.
  replicaCount: 2
  config: |
    http_address = "0.0.0.0:4180"
    email_domains = ["example.com"]
    cookie_secret = "your-secret-here"
```

The chart injects `OAUTH2_PROXY_UPSTREAMS` by default and automatically selects
the direct Erato backend Service. Configure `oauth2Proxy.upstreams` to customize
this routing, or disable it to define `upstreams` in the configuration file.

Set `oauth2Proxy.replicaCount` to scale the authentication proxy. The default is
`1` for backwards compatibility. When the chart-managed Redis is enabled, all
OAuth2 Proxy replicas use the same Redis Service for session storage.

The chart-managed Redis deployment is a single-instance session store, not an HA
Redis deployment. If HA Redis is required, provide it as a separate deployment,
set `oauth2Proxy.redis.enabled` to `false`, and configure the external connection
through `oauth2Proxy.config` (or the existing OAuth2 Proxy environment-variable
Secret support):

```yaml
oauth2Proxy:
  replicaCount: 2
  redis:
    enabled: false
  config: |
    session_store_type = "redis"
    redis_connection_url = "redis://external-redis.example.com:6379"
```

### Intermediate sticky load balancer

For multi-replica backend deployments, enable the optional Traefik layer to route
requests consistently to the same backend pod based on the original client IP:

```yaml
backend:
  replicaCount: 3
  loadBalancer:
    enabled: true
```

This layer uses Traefik's Kubernetes CRD provider and therefore requires the
Traefik `IngressRoute` CRD to be installed in the cluster. The chart deploys a
namespaced Traefik instance, configures its HRW strategy, and automatically
points oauth2-proxy at the generated load-balancer Service. oauth2-proxy is
configured to preserve the ingress-provided `X-Forwarded-For` header.

To route an admin panel before the intermediate load balancer, configure its
base URL. The chart generates exact and prefix upstreams for `/admin` and
`/admin/`, followed by the load balancer as the catch-all fallback:

```yaml
oauth2Proxy:
  upstreams:
    adminPanelUrl: http://erato-admin-panel:3131
```

Set `oauth2Proxy.upstreams.backendUrl` to override the automatically selected
backend fallback. When the load balancer is enabled it is selected by default;
otherwise the chart selects the Erato backend Service. To define upstreams in
`oauth2Proxy.config` or through externally supplied environment variables, set
`oauth2Proxy.upstreams.enabled` to `false`.

The default `forwardedHeaders.insecure` setting is suitable only when the
load-balancer Service is reachable exclusively by trusted in-cluster clients.
For production, set it to `false` and provide the CIDRs of the trusted
oauth2-proxy pods or network:

```yaml
backend:
  loadBalancer:
    forwardedHeaders:
      insecure: false
      trustedIPs:
        - 10.42.0.0/16
```

The load-balancer NetworkPolicy is disabled by default because Kubernetes
NetworkPolicy egress is evaluated after Service DNAT on some clusters. If you
enable it, configure the Kubernetes API endpoint's post-DNAT CIDR(s) for the
target cluster so Traefik can discover routes and services:

```yaml
backend:
  loadBalancer:
    networkPolicy:
      enabled: true
      apiServerCIDRs:
        - 20.101.197.138/32
```

Use the actual API endpoint address for the target cluster; the example above
is cluster-specific.

The backend adds its pod and node names to the `Server` response header and to
the `pod_name` and `node_name` labels on `erato_info`, which makes it easier to
verify routing and diagnose cache behavior.

### Ingress Configuration

To expose Erato externally, configure the ingress:

```yaml
ingress:
  enabled: true
  host: chat.example.com
  className: nginx
  tls:
    enabled: true
    secretName: erato-tls
```

### Gateway API Configuration

As an alternative to Ingress, the chart can create a v1 `HTTPRoute` that attaches to
an existing Gateway. Gateway API CRDs and a compatible controller must already be
installed in the cluster; this chart does not create or configure the Gateway,
GatewayClass, controller, or CRDs.

Ingress and Gateway API exposure are mutually exclusive. Disable the Ingress before
enabling Gateway API:

```yaml
ingress:
  enabled: false

gatewayApi:
  enabled: true
  parentRefs:
    - name: shared-gateway
      namespace: gateway-system
      sectionName: https
  hostnames:
    - chat.example.com
```

The default HTTPRoute sends `/` to the OAuth2 Proxy when it is enabled, or directly
to the Erato application Service otherwise. Add `gatewayApi.extraRules` for additional
matches, filters, redirects, rewrites, or backend references.

For a Gateway in another namespace, set `parentRefs.namespace` and configure the
required `ReferenceGrant` in the Gateway namespace. Gateway listeners, including TLS
termination and their certificates, are configured on the Gateway rather than in this
chart.

### Microsoft Teams bot

The Teams bot endpoint `/api/integrations/ms_teams/messages` must bypass oauth2-proxy:
oauth2-proxy strips client `Authorization` headers on every route, including routes in
`skip_auth_regex`, and the backend verifies the Bot Connector token itself. Enable the
direct route, which adds an exact-path rule to the Ingress or HTTPRoute that targets the
Erato application Service, and allow the ingress controller or Gateway pods through the
backend NetworkPolicy:

```yaml
msTeamsBot:
  directRoute:
    enabled: true
    ingressFrom:
      - namespaceSelector:
          matchLabels:
            kubernetes.io/metadata.name: ingress-nginx
```

### Desktop UI package

Desktop sidecars that host the desktop UI download the deployment's UI package from
`/api/v1beta/desktop-sidecar/ui-package` and `/api/v1beta/desktop-sidecar/ui-package/manifest.json`
with a package token in the `Authorization` header, which oauth2-proxy strips. Enable
the direct route, which adds exact-path rules for the two endpoints to the Ingress or
HTTPRoute that target the Erato application Service, and allow the ingress controller
or Gateway pods through the backend NetworkPolicy (the peers default to
`msTeamsBot.directRoute.ingressFrom`):

```yaml
desktopSidecar:
  uiPackage:
    directRoute:
      enabled: true
      ingressFrom:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: ingress-nginx
```

The backend verifies the package token itself and serves the endpoints only while
its desktop sidecar distribution ships a `ui` artifact.

### Mobile description

The phone apps read `/api/v1beta/mobile/description` before anyone signs in, for
example to learn the Intune app protection settings from `[mobile.intune]` in the
Erato configuration. oauth2-proxy would send that request to sign-in. Enable the
direct route, which adds an exact-path rule for the endpoint to the Ingress or
HTTPRoute that targets the Erato application Service, and allow the ingress controller
or Gateway pods through the backend NetworkPolicy (the peers default to
`msTeamsBot.directRoute.ingressFrom`):

```yaml
mobile:
  directRoute:
    enabled: true
    ingressFrom:
      - namespaceSelector:
          matchLabels:
            kubernetes.io/metadata.name: ingress-nginx
```

The endpoint carries only public settings.

## Requirements

| Repository | Name | Version |
|------------|------|---------|
| oci://registry-1.docker.io/bitnamicharts | common | 2.30.0 |

## Values

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| backend.configFile.configMapKey | string | `""` | Key in the configMap that contains the erato.toml content |
| backend.configFile.configMapName | string | `""` | Name of the configMap containing the erato.toml file (alternative to secretName/secretKey) |
| backend.configFile.inlineContent | string | `""` | Inline content for erato.toml (alternative to secret/configMap) |
| backend.configFile.secretKey | string | `""` | Key in the secret that contains the erato.toml content |
| backend.configFile.secretName | string | `""` | Name of the secret containing the erato.toml file |
| backend.deploymentAnnotations | object | `{}` | Annotations to add to the backend deployment |
| backend.deploymentStrategy | object | `{}` | Optional deployment strategy for backend rollout (e.g., RollingUpdate/Recreate). Example: deploymentStrategy:   type: RollingUpdate   rollingUpdate:     maxUnavailable: 25%     maxSurge: 25% |
| backend.deploymentVersion | string | `""` | Optional deployment version for cache headers on static files (falls back to image tag if not set) |
| backend.envSecrets | list | `[]` | Array of secret names to load as environment variables |
| backend.extraConfigFiles | list | `[]` | Optional list of additional config files to mount (e.g., *.auto.erato.toml files) Example: extraConfigFiles:   - name: mcp-servers     secretName: mcp-config-secret     secretKey: mcp-servers.toml   - name: additional-config     configMapName: additional-config-cm     configMapKey: additional.toml   - name: inline-config     inlineContent: |       [mcp_servers.example]       ... |
| backend.extraEnvVars | list | `[]` | Array with extra environment variables to add to backend |
| backend.extraEnvVarsCM | string | `""` | Name of existing ConfigMap containing extra env vars for backend |
| backend.extraEnvVarsSecret | string | `""` | Name of existing Secret containing extra env vars for backend |
| backend.extraInitContainers | list | `[]` | Optionally specify extra init containers for the backend pod |
| backend.extraVolumeMounts | list | `[]` | Optionally specify extra list of additional volumeMounts for the backend container |
| backend.extraVolumes | list | `[]` | Optionally specify extra list of additional volumes for the backend pod |
| backend.image.pullPolicy | string | `"IfNotPresent"` | Backend image pull policy |
| backend.image.pullSecrets | list | `[]` | Backend image pull secrets |
| backend.image.repository | string | `"registry.eratolabs.com/erato/app"` | Backend image repository |
| backend.image.tag | string | `""` | Backend image tag (immutable tags are recommended) |
| backend.loadBalancer.deploymentAnnotations | object | `{}` | Annotations to add to the intermediate load balancer Deployment |
| backend.loadBalancer.enabled | bool | `false` | Add an optional intermediate Traefik load balancer between oauth2-proxy and backend pods. |
| backend.loadBalancer.forwardedHeaders | object | `{"insecure":true,"trustedIPs":[]}` | Trust forwarded headers from oauth2-proxy so HRW sees the original client IP. |
| backend.loadBalancer.forwardedHeaders.insecure | bool | `true` | Trust forwarded headers from every source. Restrict this with trustedIPs in production. |
| backend.loadBalancer.forwardedHeaders.trustedIPs | list | `[]` | Trusted proxy CIDRs. Used when insecure is false. |
| backend.loadBalancer.image.pullPolicy | string | `"IfNotPresent"` | Intermediate load balancer image pull policy |
| backend.loadBalancer.image.pullSecrets | list | `[]` | Intermediate load balancer image pull secrets |
| backend.loadBalancer.image.repository | string | `"traefik"` | Intermediate load balancer image repository |
| backend.loadBalancer.image.tag | string | `"v3.6.1"` | Intermediate load balancer image tag |
| backend.loadBalancer.networkPolicy.apiServerCIDRs | list | `[]` | CIDRs for the Kubernetes API endpoint after Service DNAT. Required when the load balancer NetworkPolicy is enabled and the API endpoint is external to the cluster. |
| backend.loadBalancer.networkPolicy.enabled | bool | `false` | Enable NetworkPolicy for intermediate load balancer pods. This is opt-in because the Kubernetes API endpoint may be reached through a Service and its post-DNAT address is cluster-specific. |
| backend.loadBalancer.podAnnotations | object | `{}` | Annotations to add to the intermediate load balancer pods |
| backend.loadBalancer.provider | string | `"kubernetescrd"` | Traefik provider used to discover the intermediate load balancer route. `kubernetescrd` supports the full Traefik CRD feature set; `kubernetesingress` uses standard Kubernetes Ingress resources. |
| backend.loadBalancer.replicaCount | int | `1` | Number of intermediate load balancer replicas |
| backend.loadBalancer.resources.limits.cpu | string | `"200m"` | The CPU limit for the intermediate load balancer |
| backend.loadBalancer.resources.limits.memory | string | `"128Mi"` | The memory limit for the intermediate load balancer |
| backend.loadBalancer.resources.requests.cpu | string | `"50m"` | The requested CPU for the intermediate load balancer |
| backend.loadBalancer.resources.requests.memory | string | `"64Mi"` | The requested memory for the intermediate load balancer |
| backend.loadBalancer.service.port | int | `8080` | Intermediate load balancer HTTP port |
| backend.loadBalancer.service.type | string | `"ClusterIP"` | Intermediate load balancer Service type |
| backend.loadBalancer.serviceAccount.create | bool | `true` | Create a ServiceAccount for Traefik Kubernetes endpoint discovery |
| backend.loadBalancer.serviceAccount.name | string | `""` | ServiceAccount name. Defaults to the release-specific name. |
| backend.loadBalancer.strategy | string | `"hrw"` | Traefik CRD-provider load-balancing strategy. `hrw` provides client-IP affinity. |
| backend.logJson | bool | `true` | Emit backend logs as JSON by setting LOGGING__FORMAT=json |
| backend.metrics.configFile.enabled | bool | `true` | Render and mount an additional `*.auto.erato.toml` config file that enables `integrations.prometheus`. |
| backend.metrics.enabled | bool | `false` | Enable backend Prometheus metrics integration and related chart resources. |
| backend.metrics.host | string | `"0.0.0.0"` | Host to bind the backend metrics listener to. |
| backend.metrics.port | int | `3131` | Port for backend metrics listener. |
| backend.metrics.service.addPrometheusAnnotations | bool | `true` | Add standard `prometheus.io/*` scrape annotations to the metrics Service. |
| backend.metrics.service.annotations | object | `{}` | Additional annotations for metrics Service. |
| backend.metrics.service.enabled | bool | `false` | Create a dedicated Service for the backend metrics endpoint. |
| backend.metrics.service.labels | object | `{}` | Additional labels for metrics Service. |
| backend.metrics.service.port | int | `3131` | Metrics Service port. |
| backend.metrics.service.type | string | `"ClusterIP"` | Metrics Service type. |
| backend.metrics.serviceMonitor.enabled | bool | `false` | Create a ServiceMonitor resource for Prometheus Operator. |
| backend.metrics.serviceMonitor.honorLabels | bool | `false` | Whether to honor labels from scraped metrics. |
| backend.metrics.serviceMonitor.interval | string | `"30s"` | Scrape interval for ServiceMonitor endpoint. |
| backend.metrics.serviceMonitor.labels | object | `{}` | Additional labels for ServiceMonitor (for Prometheus selection). |
| backend.metrics.serviceMonitor.metricRelabelings | list | `[]` | Metric relabel configs for ServiceMonitor endpoint. |
| backend.metrics.serviceMonitor.namespace | string | `""` | Namespace for ServiceMonitor. Defaults to the chart namespace (or namespaceOverride when set) when empty. |
| backend.metrics.serviceMonitor.relabelings | list | `[]` | Relabel configs for ServiceMonitor endpoint. |
| backend.metrics.serviceMonitor.scrapeTimeout | string | `""` | Optional scrape timeout for ServiceMonitor endpoint. |
| backend.migrations.image.pullPolicy | string | `"IfNotPresent"` | Sqitch migrator image pull policy |
| backend.migrations.image.repository | string | `"registry.eratolabs.com/erato/app-sqitch-migrator"` | Sqitch migrator image repository |
| backend.migrations.image.tag | string | `""` | Sqitch migrator image tag. Defaults to backend.image.tag when empty. |
| backend.migrations.waitForDatabase | bool | `false` | Wait up to 90 seconds for PostgreSQL before running Sqitch (requires pg_isready) |
| backend.networkPolicy.enabled | bool | `true` | Enable NetworkPolicy for backend pods |
| backend.podAnnotations | object | `{}` | Annotations to add to the backend pod |
| backend.replicaCount | int | `1` | Number of backend replicas to deploy |
| backend.resources.limits.cpu | string | `"500m"` | The CPU limit for backend |
| backend.resources.limits.memory | string | `"512Mi"` | The memory limit for backend |
| backend.resources.requests.cpu | string | `"100m"` | The requested CPU for backend |
| backend.resources.requests.memory | string | `"128Mi"` | The requested memory for backend |
| backend.rustLog | string | `"warn"` | Backend RUST_LOG filter. Set to an empty string to omit the RUST_LOG env var. |
| backend.service.port | int | `8080` | Backend service HTTP port |
| backend.service.type | string | `"ClusterIP"` | Backend service type |
| commonAnnotations | object | `{}` | Annotations to add to all deployed objects |
| commonLabels | object | `{}` | Labels to add to all deployed objects |
| desktopSidecar.uiPackage.directRoute.enabled | bool | `false` | Route the desktop UI package endpoints (`/api/v1beta/desktop-sidecar/ui-package` and `/api/v1beta/desktop-sidecar/ui-package/manifest.json`, exact paths) straight to the backend Service instead of through oauth2-proxy, which strips the sidecar's `Authorization` header. The backend verifies the package token itself. Only relevant while oauth2-proxy is enabled; required for desktop sidecars that host the desktop UI. |
| desktopSidecar.uiPackage.directRoute.ingressFrom | list | `[]` | NetworkPolicy peers (for example the ingress controller or Gateway pods) allowed to reach the backend port for this direct route. Empty falls back to `msTeamsBot.directRoute.ingressFrom`; one of the two is required while `backend.networkPolicy.enabled` is true, and these peers reach every backend route on that port. Example: ingressFrom:   - namespaceSelector:       matchLabels:         kubernetes.io/metadata.name: ingress-nginx |
| gatewayApi.annotations | object | `{}` | Additional annotations for the HTTPRoute resource |
| gatewayApi.enabled | bool | `false` | Enable Gateway API HTTPRoute generation. Requires an existing Gateway API v1 Gateway. |
| gatewayApi.extraRules | list | `[]` | Additional HTTPRoute rules, rendered with tpl for advanced matches, filters, redirects, rewrites, or backends. Example: extraRules:   - matches:       - path:           type: PathPrefix           value: /custom-path |
| gatewayApi.hostnames | list | `[]` | Optional hostnames for the HTTPRoute. Omit to match all hostnames accepted by the Gateway listener. |
| gatewayApi.parentRefs | list | `[]` | Gateway resources to attach the HTTPRoute to. A namespace is required for cross-namespace attachment. Example: parentRefs:   - name: shared-gateway     namespace: gateway-system     sectionName: https |
| global.environment | string | `"production"` | Environment marker for diagnostic/observability tools (not parsed by application) |
| global.imagePullSecrets | list | `[]` | Global Docker registry secret names as an array |
| ingress.annotations | object | `{}` | Additional annotations for the Ingress resource |
| ingress.className | string | `"nginx"` | IngressClass that will be used to implement the Ingress |
| ingress.enabled | bool | `true` | Enable ingress record generation for Erato |
| ingress.extraPaths | list | `[]` | Additional paths to add to the ingress (e.g., for custom services) Example: extraPaths:   - path: /custom-path     pathType: Prefix     backend:       service:         name: my-service         port:           name: http |
| ingress.host | string | `"app.erato.internal"` | Default host for the ingress record |
| ingress.tls.enabled | bool | `false` | Enable TLS configuration for the host defined at ingress.host |
| ingress.tls.secretName | string | `""` | Secret containing TLS certificate |
| mobile.directRoute.enabled | bool | `false` | Route the mobile description endpoint (`/api/v1beta/mobile/description`, exact path) straight to the backend Service instead of through oauth2-proxy. The phone apps read it before anyone signs in; it only carries public settings such as `[mobile.intune]` from the Erato configuration. Only relevant while oauth2-proxy is enabled; required for the iPhone app with Intune app protection. |
| mobile.directRoute.ingressFrom | list | `[]` | NetworkPolicy peers (for example the ingress controller or Gateway pods) allowed to reach the backend port for this direct route. Empty falls back to `msTeamsBot.directRoute.ingressFrom`; one of the two is required while `backend.networkPolicy.enabled` is true, and these peers reach every backend route on that port. Example: ingressFrom:   - namespaceSelector:       matchLabels:         kubernetes.io/metadata.name: ingress-nginx |
| msTeamsBot.appPassword.existingSecret | object | `{"key":"","name":""}` | Existing Secret holding the bot's client secret, passed to the backend as `integrations.ms_office.teams.bot.app_password`. The bot uses the add-in's Entra app registration by default, so this can point at the secret the oauth2-proxy client secret already lives in; no new credential is needed. Example: existingSecret:   name: erato-secrets   key: OAUTH2_PROXY_CLIENT_SECRET |
| msTeamsBot.appPassword.existingSecret.key | string | `""` | Key within the Secret |
| msTeamsBot.appPassword.existingSecret.name | string | `""` | Name of the Secret |
| msTeamsBot.directRoute.enabled | bool | `false` | Route the Microsoft Teams bot endpoint (`/api/integrations/ms_teams/messages`, exact path) straight to the backend Service instead of through oauth2-proxy, which strips the Bot Connector's `Authorization` header. The backend verifies that token itself. Only relevant while oauth2-proxy is enabled; enable together with `integrations.ms_office.teams.bot` in the Erato configuration. |
| msTeamsBot.directRoute.ingressFrom | list | `[]` | NetworkPolicy peers (for example the ingress controller or Gateway pods) allowed to reach the backend port for the direct route and `msTeamsBot.publicIngress`. Required while `backend.networkPolicy.enabled` is true; keep it narrow, because these peers reach every backend route on that port. Example: ingressFrom:   - namespaceSelector:       matchLabels:         kubernetes.io/metadata.name: ingress-nginx |
| msTeamsBot.publicIngress.annotations | object | `{}` | Annotations for the public Ingress, for example rate limits or a body size limit of about 256 KB Example (ingress-nginx): annotations:   nginx.ingress.kubernetes.io/proxy-body-size: 256k   nginx.ingress.kubernetes.io/limit-rps: "20" |
| msTeamsBot.publicIngress.className | string | `""` | IngressClass for the public Ingress, for example a controller in a DMZ. Defaults to `ingress.className`. |
| msTeamsBot.publicIngress.enabled | bool | `false` | Render a separate Ingress that routes only the exact path `/api/integrations/ms_teams/messages` (the backend accepts only POST there) on a public hostname, for deployments whose main host is internal-only. Azure Bot Service must reach the messaging endpoint from the internet; everything else on this host returns 404. Set `integrations.ms_office.teams.bot.messaging_endpoint` to the same hostname. Requires `msTeamsBot.directRoute.ingressFrom` while `backend.networkPolicy.enabled` is true. |
| msTeamsBot.publicIngress.host | string | `""` | Public hostname of the messaging endpoint |
| msTeamsBot.publicIngress.tls.enabled | bool | `false` | Enable TLS for the public hostname. Azure Bot Service requires a certificate from a publicly trusted CA. |
| msTeamsBot.publicIngress.tls.secretName | string | `""` | Secret containing the TLS certificate |
| nameOverride | string | `""` | String to partially override common.names.fullname |
| namespaceOverride | string | `""` | String to fully override the namespace for all chart resources |
| oauth2Proxy.config | string | `"# Example configuration - replace with your own\n# http_address = \"0.0.0.0:4180\"\n# upstreams = [\"http://localhost:8080\"]\n# email_domains = [\"*\"]\n# cookie_secret = \"\"\n# cookie_secure = true\n# skip_auth_regex = [\"^/health\", \"^/metrics\"]\n# The Teams bot and desktop UI package endpoints cannot be exempted here\n# (oauth2-proxy strips the Authorization header on every route); use\n# `msTeamsBot.directRoute` and `desktopSidecar.uiPackage.directRoute` instead.\n"` | Full configuration file content for oauth2-proxy |
| oauth2Proxy.deploymentAnnotations | object | `{}` | Annotations to add to the oauth2-proxy deployment |
| oauth2Proxy.deploymentStrategy | object | `{}` | Optional deployment strategy for oauth2-proxy (e.g., RollingUpdate/Recreate). Example: deploymentStrategy:   type: RollingUpdate   rollingUpdate:     maxUnavailable: 25%     maxSurge: 25% |
| oauth2Proxy.enabled | bool | `true` | Enable OAuth2 Proxy for authentication |
| oauth2Proxy.extraEnvVars | list | `[]` | Array with extra environment variables to add to oauth2-proxy |
| oauth2Proxy.extraEnvVarsCM | string | `""` | Name of existing ConfigMap containing extra env vars for oauth2-proxy |
| oauth2Proxy.extraEnvVarsSecret | string | `""` | Name of existing Secret containing extra env vars for oauth2-proxy |
| oauth2Proxy.extraInitContainers | list | `[]` | Optionally specify extra init containers for the oauth2-proxy pod |
| oauth2Proxy.extraVolumeMounts | list | `[]` | Optionally specify extra list of additional volumeMounts for the oauth2-proxy container |
| oauth2Proxy.extraVolumes | list | `[]` | Optionally specify extra list of additional volumes for the oauth2-proxy pod |
| oauth2Proxy.image.pullPolicy | string | `"IfNotPresent"` | OAuth2 Proxy image pull policy |
| oauth2Proxy.image.pullSecrets | list | `[]` | OAuth2 Proxy image pull secrets |
| oauth2Proxy.image.repository | string | `"registry.eratolabs.com/erato/oauth2-proxy"` | OAuth2 Proxy image repository |
| oauth2Proxy.image.tag | string | `"v7.15.2-erato.4"` | OAuth2 Proxy image tag |
| oauth2Proxy.metrics.enabled | bool | `false` | Enable oauth2-proxy metrics exposure resources. |
| oauth2Proxy.metrics.port | int | `44180` | oauth2-proxy metrics listener port. Must match oauth2-proxy config (e.g. metrics_address). |
| oauth2Proxy.metrics.service.addPrometheusAnnotations | bool | `true` | Add standard `prometheus.io/*` scrape annotations to the metrics Service. |
| oauth2Proxy.metrics.service.annotations | object | `{}` | Additional annotations for metrics Service. |
| oauth2Proxy.metrics.service.enabled | bool | `false` | Create a dedicated Service for the oauth2-proxy metrics endpoint. |
| oauth2Proxy.metrics.service.labels | object | `{}` | Additional labels for metrics Service. |
| oauth2Proxy.metrics.service.port | int | `44180` | Metrics Service port. |
| oauth2Proxy.metrics.service.type | string | `"ClusterIP"` | Metrics Service type. |
| oauth2Proxy.metrics.serviceMonitor.enabled | bool | `false` | Create a ServiceMonitor resource for Prometheus Operator. |
| oauth2Proxy.metrics.serviceMonitor.honorLabels | bool | `false` | Whether to honor labels from scraped metrics. |
| oauth2Proxy.metrics.serviceMonitor.interval | string | `"30s"` | Scrape interval for ServiceMonitor endpoint. |
| oauth2Proxy.metrics.serviceMonitor.labels | object | `{}` | Additional labels for ServiceMonitor (for Prometheus selection). |
| oauth2Proxy.metrics.serviceMonitor.metricRelabelings | list | `[]` | Metric relabel configs for ServiceMonitor endpoint. |
| oauth2Proxy.metrics.serviceMonitor.namespace | string | `""` | Namespace for ServiceMonitor. Defaults to the chart namespace (or namespaceOverride when set) when empty. |
| oauth2Proxy.metrics.serviceMonitor.relabelings | list | `[]` | Relabel configs for ServiceMonitor endpoint. |
| oauth2Proxy.metrics.serviceMonitor.scrapeTimeout | string | `""` | Optional scrape timeout for ServiceMonitor endpoint. |
| oauth2Proxy.networkPolicy.enabled | bool | `true` | Enable NetworkPolicy for oauth2-proxy pods |
| oauth2Proxy.podAnnotations | object | `{}` | Annotations to add to the oauth2-proxy pod |
| oauth2Proxy.redis.enabled | bool | `true` | Enable Redis for OAuth2 Proxy session storage |
| oauth2Proxy.redis.image.digest | string | `"sha256:09160599abd229764c0fb44cb6be640294e1d360a54b19985ab4843dcf2d90f1"` | Redis image digest |
| oauth2Proxy.redis.image.pullPolicy | string | `"IfNotPresent"` | Redis image pull policy |
| oauth2Proxy.redis.image.repository | string | `"redis"` | Redis image repository |
| oauth2Proxy.redis.image.tag | string | `"8.8.0-alpine3.23"` | Redis image tag |
| oauth2Proxy.redis.networkPolicy.enabled | bool | `true` | Enable NetworkPolicy for oauth2-proxy redis pods |
| oauth2Proxy.redis.persistence.accessModes | list | `["ReadWriteOnce"]` | Persistent Volume access modes |
| oauth2Proxy.redis.persistence.enabled | bool | `true` | Enable persistence using Persistent Volume Claims |
| oauth2Proxy.redis.persistence.size | string | `"1Gi"` | Persistent Volume size |
| oauth2Proxy.redis.resources.limits.cpu | string | `"100m"` | The CPU limit for Redis |
| oauth2Proxy.redis.resources.limits.memory | string | `"128Mi"` | The memory limit for Redis |
| oauth2Proxy.redis.resources.requests.cpu | string | `"10m"` | The requested CPU for Redis |
| oauth2Proxy.redis.resources.requests.memory | string | `"32Mi"` | The requested memory for Redis |
| oauth2Proxy.replicaCount | int | `1` | Number of OAuth2 Proxy replicas to deploy |
| oauth2Proxy.resources.limits.cpu | string | `"500m"` | The CPU limit for oauth2-proxy |
| oauth2Proxy.resources.limits.memory | string | `"256Mi"` | The memory limit for oauth2-proxy |
| oauth2Proxy.resources.requests.cpu | string | `"100m"` | The requested CPU for oauth2-proxy |
| oauth2Proxy.resources.requests.memory | string | `"128Mi"` | The requested memory for oauth2-proxy |
| oauth2Proxy.upstreams.adminPanelUrl | string | `""` | Base URL for the admin-panel service. When set, both /admin and /admin/ (including nested assets and API routes) are routed to this service before the backend fallback. |
| oauth2Proxy.upstreams.backendUrl | string | `""` | Base URL for non-admin routes. Defaults to the intermediate backend load balancer when enabled, otherwise to the Erato backend Service. |
| oauth2Proxy.upstreams.enabled | bool | `true` | Automatically inject OAUTH2_PROXY_UPSTREAMS. Disable this to manage upstreams through oauth2Proxy.config or external environment variables. |
| postgresql.enabled | bool | `false` | Deprecated - has no effect. Support for postgresql sub-chart has been removed. |
| postgresql.external.connectionString | object | `{"value":"postgresql://postgres:postgres@localhost:5432/postgres"}` | PostgreSQL connection string (plain value) |

## Troubleshooting

### Database Connection Issues

If you're experiencing database connection issues, verify:

1. The connection string is correct and accessible from the cluster
2. Network policies allow traffic to the database
3. The database user has appropriate permissions

### OAuth2 Proxy Configuration

If authentication isn't working:

1. Check the OAuth2 Proxy logs: `kubectl logs -l app.kubernetes.io/component=oauth2-proxy`
2. Verify the cookie secret is properly configured
3. Ensure redirect URIs are correctly registered with your OAuth provider

## Upgrading

### To 0.5.0

This version removed the embedded PostgreSQL subchart. You must now provide an external PostgreSQL database connection string.

## Maintainers

| Name | Email | Url |
| ---- | ------ | --- |
| Erato Team |  |  |
| Maximilian Goisser | <max@eratolabs.com> |  |

## Source Code

* <https://github.com/EratoLab/erato/tree/main/infrastructure/charts/erato>
* <https://github.com/EratoLab/erato>

---

----------------------------------------------
Autogenerated from chart metadata using [helm-docs v1.14.2](https://github.com/norwoodj/helm-docs/releases/v1.14.2)
