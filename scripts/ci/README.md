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

# Backend image reuse

`backend-inputs` fingerprints the same sparse checkout used by both native
jobs, including the PR merge commit. Each job looks up its own
`backend-v1-<arch>-<sha256>` artifact and verifies the native OCI index,
Linux image and attestation manifests in Harbor. A hit copies the original
index to the current SHA tag and, on main, the architecture's latest tag.
Both the combined build and the backend multi-platform manifest consume the
immutable native digests. Sqitch still runs on both architectures, so AMD64
E2E readiness includes the migrator even on a backend hit.

Only a main push that built the backend and published Sqitch uploads a
mapping. Hits never extend its lifetime. The same seven-day limit, eight-day
retention and registry credential precautions described above apply. A
matching PR artifact cannot establish trust. The scheduled and manual mock
refreshes do not touch the backend. Releases bypass reuse and publish SHA
and version tags. Set `DISABLE_BACKEND_REUSE=true` to bypass lookup,
coordination and recording, or bump `VERSION` in `backend_inputs.py` to
invalidate previous mappings.

Main pushes with the same key use a [GitHub job queue](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency#example-queueing-multiple-pending-runs)
per architecture. Each job resolves **after** it starts. The resolver checks
that the matching native job succeeded regardless of the overall workflow
result. A missing, failed, expired or unverifiable producer means a normal
build. This is best effort. Artifact visibility delays or API outages can
still cause duplicate builds. After a tag write starts, publication errors
fail the job. Independent inputs and PRs do not wait for each other.

## Input changes

The backend Dockerfile copies the entire context. Hash paths, modes and
bytes under `backend/`, including manifests, lockfile, toolchain, Dockerfile,
base digests, SBOM templates and ignore rules. Only the root `target` is
pruned under the current ignore rules. Changed rules may cause extra misses.
The fingerprint also covers the platform, Docker action pins and literal
build inputs. Review the input model before changing the anchored native
steps, adding dynamic inputs, changing context or using unpinned bases.
Run `python3 -m unittest discover -s scripts/tests -v` with Python 3.11+.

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
