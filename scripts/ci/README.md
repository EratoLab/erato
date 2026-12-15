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
success, age and revision. A PR artifact with the same name is ineligible.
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
