# Mock image reuse

`resolve-mock-images` fingerprints each mock in the actual GitHub checkout,
including PR merge commits. For each hit it copies the three OCI indexes by
digest inside the same Harbor repository and reads back the destination tags.
All six tags on a full PR hit use the current SHA. Only main adds `latest`
and its architecture variants. Releases always use the native builders and
keep the version tags. There are no changes to local build commands.

## Trust and retention

Each successful main manifest job uploads a single GitHub Actions artifact
named `mock-v1-<server>-<sha256>`. Its `mapping.json` binds the key and revision
to the `amd64`, `arm64` and combined `index` digests. The original build time
is the owning workflow run's creation time in GitHub, including for reruns.
The resolver checks the owning repository, event, main branch, workflow path,
age and revision. The matching mock manifest job must have succeeded, even
if the workflow passed. Failures in unrelated jobs do not invalidate the
mapping. A PR artifact with the same name is ineligible.
No registry tag is a trust source. Hits never upload mappings.

Keep main protected, allow Actions artifact reads and uploads, and retain
artifacts and Harbor manifests for at least eight days. The current Harbor
setup requires token exchange and pull/push access to the mock repositories.
PR jobs need SHA tags only. The workflow never requests latest tags in PRs.
Shared registry credentials do not enforce tag-level access against edited
workflow code. Use separate restricted credentials or registry policy if
untrusted contributors can run workflows with secrets. Keep secrets away
from untrusted PRs.

## Operation

- The first successful main build seeds both mappings automatically. Missing,
  expired, inaccessible or incomplete inputs trigger both native builds of
  the affected mock. Once a tag write starts, any error fails the job.
- The limit is seven days. Tuesday and Friday at 03:17 UTC the workflow
  refreshes just the mocks. To refresh early, dispatch **Build and Push Docker
  Images** on main with **force_rebuild** enabled. Native builds always bypass
  the runtime stage cache so certificate installation runs again.
- Set repository variable `DISABLE_MOCK_REUSE=true` to skip lookup and
  recording and always build both mocks. Delete it to resume reuse.
  To invalidate all past mappings, bump `VERSION` in `mock_inputs.py`.
- Check the resolver summary for source revision, original run, digests,
  timings or fallback reason. Compare the elapsed time from workflow creation
  to both AMD64 tags being ready and sum actual job durations for the resolver,
  mock builds and manifests when comparing runner usage.

## Changing the inputs

Run `python3 -m unittest discover -s scripts/tests -v` with Python 3.11+.
Keep the input model in sync with Docker and Cargo. Both servers embed the
LLM image data. The MCP path dependency on OAuth is dev-only. A new local
release dependency, build script, unrecognized include, dynamic build argument
or changed Docker recipe disables reuse until reviewed. Model any new inputs
before updating the reviewed recipe checksum reported in the job summary.
The checksum normalizes the two server names, ports and pinned base references.
The fingerprint still hashes the entire Dockerfile.

# Backend and Sqitch image reuse

`backend-inputs` fingerprints each Docker context from the same sparse checkout
as the two native jobs, including the PR merge commit. Each job independently
looks up `backend-v2-<arch>-<sha256>` and `sqitch-v1-<arch>-<sha256>` and verifies
the native OCI index, Linux image and attestation manifests in Harbor. A hit
copies the original index to the current SHA tag and, on main, the architecture's
latest tag. Two hits skip Docker setup. Either miss builds just that image.
Both multi-platform manifests consume immutable native digests.

Sharing the existing native jobs avoids additional runner starts. A miss for
both images runs the builds sequentially. The AMD64 job must publish both
images before the combined build can run, so a failed migrator blocks E2E.
Only successful main push jobs can seed mappings, one per freshly built
image. Hits never extend the seven-day lifetime. The eight-day retention and
registry credential precautions described above apply. Releases bypass reuse
and publish SHA and version tags. The scheduled and manual mock refreshes
do not touch these images.

Every Sqitch miss bypasses the Docker cache so apt installs current packages
even when the previous image expired with unchanged inputs. To force a fresh
build set the repository variable `DISABLE_SQITCH_REUSE=true`. The equivalent
backend switch is `DISABLE_BACKEND_REUSE=true`. Each disables lookup and
recording for that image only. Remove it to resume reuse. Bump the relevant
version in `IMAGES` in `backend_inputs.py` to invalidate all previous mappings.

Main pushes with the same backend key use a [GitHub job queue](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency#example-queueing-multiple-pending-runs)
per architecture. Each job resolves **after** it starts. The resolver checks
that the matching native job succeeded regardless of the overall workflow
result. A missing, failed, expired or unverifiable producer means a normal
build. This is best effort. Artifact visibility delays or API outages can
still cause duplicate builds. After a tag write starts, publication errors
fail the job. Independent inputs and PRs do not wait for each other.

## Input changes

Each Dockerfile-specific ignore file starts with `**` and lists literal
paths to include. Add new workspace members and compile-time assets there.
CI hashes the same files and directories, including modes, the scoped rules,
Dockerfile, pinned bases, platform, Docker action pins and build settings.
Unsupported patterns disable reuse for that image. The mock Dockerfiles
continue to use `backend/.dockerignore`. Local Docker build commands are unchanged.

The release context includes mock manifests because they are workspace
members. The planner supplies empty library targets so cargo-chef retains
their manifests without reading mock implementations. The Rust binary embeds
`sqitch/latest_change.txt`. The migrator ships the whole `sqitch/` directory.

| Change | Backend key | Sqitch key |
| --- | --- | --- |
| Mock Dockerfile or mock implementation | Same | Same |
| Rust application, workspace manifest or SBOM template | Changed | Same |
| Migration SQL or deployment script with unchanged hash | Same | Changed |
| Migration hash | Changed | Changed |

Run `python3 -m unittest discover -s scripts/tests -v` with Python 3.11+.
Replaying the 50 first-parent changes ending at `21da25d73` with these rules,
workflow and action pins changed neither key 32 times, only the backend key
16 times and both keys twice. This includes the mock Dockerfile edits in
#1858, which left both keys unchanged. This measures input changes only.
Expiry and missing artifacts can still trigger builds.

## Measuring the change

Baseline from GitHub Actions and Blacksmith on 14–15 December 2026.
Count real `Compiling erato v` lines in **Build and push Backend image**,
excluding cargo-chef's synthetic v0.0.1. Readiness runs from workflow
creation through completion of `build-and-push-amd64`. Native cost includes
Sqitch, using rounded-up job minutes at $0.008/min AMD64 and $0.010/min ARM64.

| Run | Compiles AMD64 / ARM64 | Native seconds AMD64 / ARM64 | Estimated cost | AMD64 ready |
| --- | --- | --- | --- | --- |
| [Fresh frontend PR #1855](https://github.com/EratoLab/erato/actions/runs/49520328743) | 1 / 1 | 1077 / 1328 | $0.374 | 19m31s |
| [Main #1832](https://github.com/EratoLab/erato/actions/runs/49271101921) | 1 / 1 | 1015 / 1536 | $0.396 | 18m26s |
| [Main #1833](https://github.com/EratoLab/erato/actions/runs/49271118368) | 1 / 1 | 896 / 1534 | $0.380 | 16m43s |

Replaying the historical backend trees with the same workflow and action
pins produced matching keys on both platforms for #1855 (`485c33d26` vs
its parent) and #1832 vs #1833 (`fd1d0d6bd` vs `172021431`). The 0.11.0
backend changes (`e9fd1021a` vs `0fefc65aa`) changed both keys.

For post-rollout measurements include `backend-inputs` at $0.004/min.
Check the native job summaries for keys, origin, digest and lookup time.
A seeded frontend-only PR should skip both backend steps. A backend edit
should miss both, and a missing index should rebuild just that platform.
For overlapping identical main pushes with a cold key, expect one build
per platform across both runs and SHA tags for both commits. If the first
producer fails, the next job should build. Local resolver tests simulate
these decisions. Live post-change runner costs and readiness are pending.

# Frontend and Office add-in image reuse

`build-frontend` checks the actual checkout before starting Docker. A match
requires a successful main push's `build-frontend` job and a GitHub artifact
named `frontend-v1-<sha256>`. The seven-day age limit, eight-day retention and
credential precautions above apply. A fresh main build tags the original
multi-platform index with its SHA to retain it through garbage collection.
The artifact records the digest returned by BuildKit. No tag establishes trust.

On a hit the resolver downloads that index by digest, checks both Linux
images and their attestation manifests, then publishes each platform's
descriptors together under `<sha>-amd64` and `<sha>-arm64`. Only main pushes
also update `latest-<arch>`. Both combined jobs use the original index digest.
Hits skip Docker setup and compilation and never refresh the mapping. A
missing platform, bad attestation or failed lookup rebuilds both images.
Once tag publication starts an error fails the job.

Releases and `DISABLE_FRONTEND_REUSE=true` bypass lookup and recording.
The existing build compiles the browser assets on the builder once for both
targets. It still publishes the SHA and applicable latest or release tags.
Office-only and Teams helper changes invalidate the image, but can still
reuse the earlier web compiler layers.

Keep `INPUTS` in `frontend_inputs.py` and both workflow path filters aligned
with Dockerfile sources. The fingerprint covers paths, modes, bytes, ignore
files, dependency metadata, the Dockerfile with pinned Node and Corepack,
builder settings, action pins and target platforms. Changes to the reviewed
ignore rules conservatively include extra files. Review any new Dockerfile
commands for additional inputs before accepting the recipe checksum printed
in the job summary. Unsupported recipes or dynamic settings disable reuse.
Bump `VERSION` to invalidate existing mappings. Run
`python3 -m unittest discover -s scripts/tests -v` with Python 3.11+.

## Frontend measurements

Count actual Vite starts in the image job's BuildKit logs by build step.
The library command builds the library and component host. A dependency
`prepare` can run both again. Exclude lint and tests. AMD64 readiness spans
workflow creation to completion of `build-and-push-amd64`. Frontend cost uses
rounded-up job minutes at $0.008/min for Blacksmith's 4-vCPU Ubuntu runner.

| Historical run | Library + host / web / Office Vite starts | Frontend | Cost | AMD64 ready | Replayed key vs parent |
| --- | --- | --- | --- | --- | --- |
| [Fresh PR #1864](https://github.com/EratoLab/erato/actions/runs/49762247841) | 2 / 1 / 1 | 262s | $0.040 | 20m49s | Same |
| [Backend-only #1834](https://github.com/EratoLab/erato/actions/runs/49286266396) | 4 / 1 / 1 | 268s | $0.040 | 9m22s | Same |
| [Office-only #1828](https://github.com/EratoLab/erato/actions/runs/48543890119) | 0 / 0 / 1 | 87s | $0.016 | 2m27s | Changed |
| [Warm main #1864](https://github.com/EratoLab/erato/actions/runs/49776425169) | 0 / 0 / 0 | 35s | $0.008 | 1m26s | Same |
| [Draft #1865, first build](https://github.com/EratoLab/erato/actions/runs/49808483690) | 2 / 1 / 1 | 268s | $0.040 | 5m41s | Changed |
| [Draft #1865, follow-up](https://github.com/EratoLab/erato/actions/runs/49810418565) | 0 / 0 / 0 | 31s | $0.008 | 1m36s | Same |

For the first four runs, replayed each checkout and its parent with the
same pinned Dockerfile and workflow settings. The two draft runs both
missed because main had yet to publish a mapping. The follow-up reused
Docker layers. A separate [11s replay job](https://github.com/EratoLab/erato/actions/runs/49810418565/job/153465898696)
supplied the first draft's mapping as a test fixture, verified the registry
manifests, compared both proposed tags with the original platform tags and
skipped builder setup and compilation. It made no registry writes.

A local hit replay with the published main #1864 index
took about 2s and ran zero compilers. It used a supplied mapping and local
tag writes, so it excludes GitHub lookup and registry publication. Both
combined images built from the returned digest. All 1,782 public assets,
compressed copies, SBOMs and notices matched byte for byte. A local miss
with the pinned Dockerfile on an ARM64 builder produced both targets with
identical asset layers and 2 / 1 / 1 Vite starts.

Live post-rollout measurements are pending. With a seeded hit under one
minute the frontend job would cost $0.008, saving $0.032 on each cold
matching example. The native AMD64 job finished later in all three matching
runs, so faster frontend builds alone would not have moved their combined
start times. After rollout compare the same metrics for hits and misses
separately, using the job summary for the key, source run and resolver time.
