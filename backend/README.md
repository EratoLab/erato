<!-- .... -->

## Release build time and backtraces

The release profile uses `debug = "limited"`: qualified function names, inline
frames and source locations are retained, while type and local-variable debug
information is omitted. `line-tables-only` is insufficient here because it loses
qualified function names. Set `CARGO_PROFILE_RELEASE_DEBUG=full` when inspecting
types or local variables in a debugger.

Debug information is embedded (`split-debuginfo = "off"`). A comparison with
`packed` and a shipped `.dwp` found no material application build-time benefit
from splitting (see measurements below). Embedding also avoids a separate
runtime artifact. With `packed`, omitting the matching `.dwp` loses inline frames
and can attribute an application's frame to an inlined dependency's source
location.

The Docker build compresses the embedded DWARF with zlib at link time. This
preserves backtrace details while keeping the runtime executable smaller.
`cargo auditable rustc` passes the linker option only to the final binary;
dependencies retain the same flags as the cargo-chef cache. Plain Cargo release
builds keep the same debug information without compression.

To check the binary-only packaging contract on Linux with Python 3.11+ and the
pinned Rust toolchain:

```sh
python3 check_release_backtraces.py
```

The check compares the configured release debug settings against full embedded
debug information using an optimized panic with generic methods, an inline
frame and a closure. It removes build-side artifacts before running each
executable and compares the complete traces after normalizing addresses and
process IDs, both with and without the Docker linker's compression option.

### ERMAIN-894 investigation

Measurements were taken on `eratolabs-hetzner-1` under `/root/stuff/ermain-894`,
using revision `07c5df8304cbd18e67509828089361755ff8afc8`, the pinned Docker
builder (Rust 1.96.0, Debian Trixie), cargo-auditable 0.7.4 and an eight-CPU
container limit. Raw logs, Cargo timing reports, compiler profiles, executables
and backtrace probes remain in that directory.

The slow final Cargo step is predominantly compilation, not system linking.
Use the uninstrumented measurements below for build-time comparisons. An early
profiling wrapper dropped Cargo's jobserver file descriptors, changing compiler
parallelism; its phase measurements are superseded by the corrected profiling
described below. This did not affect the uninstrumented builds.

With dependencies cached and without compiler instrumentation:

| Build | Library | Binary | Executable size |
| --- | ---: | ---: | ---: |
| Original `full` / `packed` | 233 s | 39 s | 408 MiB, excluding its missing `.dwp` |
| Final `limited` / embedded | 188 s | 26 s | 719 MiB |
| Final binary with linker compression | cached | 27 s | 300 MiB |
| `limited` / `packed`, with linker compression | 189 s | 29 s | 190 MiB executable + 361 MiB `.dwp` |
| Embedded + compression, Erato codegen units increased to 64 | 198 s | 32 s | 317 MiB |
| Embedded + compression, shared generation loop | 161 s | 27 s | 299 MiB |

The follow-up packed build used `limited` for **all** dependencies, matching the
embedded variant, and the same final-binary linker compression. Its application
compilation totaled 218 seconds versus 215 seconds for the embedded library and
compressed binary: effectively a tie for individual runs, with no evidence of
a split-debug speedup. The actual relocated executable plus its `.dwp` produced
the same complete application backtrace as the embedded executable after
normalizing symbol hashes. A standalone probe also verified that removing the
`.dwp` loses inline frames. The `.dwp` was not compressed; reported sizes are
artifact sizes, not compressed OCI image-layer sizes. Raw results are in
`results/all-limited-packed*` in the remote investigation directory.

These are individual runs on Linux x86_64, not repeated statistical benchmarks
or ARM64/CI measurements. The original application timings came from the first
dependency build; subsequent runs reused dependencies. The final compressed
binary was rebuilt separately against the completed library. Its application
backtrace matched the uncompressed executable exactly. The audit metadata
section (`.dep-v0`) was retained. No runtime throughput benchmark was performed.

The shared generation loop removes the response-type parameter from
`stream_generate_chat_completion`. Submit, edit and regenerate have the same
SSE tags and JSON payloads for the six event kinds emitted inside this loop, so
it can use one concrete response type while preserving each endpoint's public
response enum. A regression test compares the tags and serialized payloads
across all three enums. This avoids repeatedly optimizing the large async
body without reducing optimization settings or adding dynamic dispatch.
The executable contains two large copies of the loop instead of six. Its
compiler-reported instantiation count fell from nine to three.
The first comparison against the earlier 215-second build suggested a 12%
saving, but a repeated uninstrumented pair measured **194.6 to 188.3 seconds
(3.2%)**: library 167.15 to 161.11 seconds, binary 27.45 to 27.21 seconds.
The two shared-loop runs agreed closely (188.9 and 188.3 seconds); do not
attribute the earlier baseline's entire difference to this source change.
This remains a small number of runs, not a statistical confidence interval.
The repeated binaries were 300.3 and 298.8 MiB. Raw results are in
`results/repeat-{before,shared}*`. Increasing codegen units to 64 was slower
and was not adopted; the release default remains 16.

Validation: all 76 `server::api::v1beta::message_streaming::` library tests
passed, including the wire-format regression; file formatting passed. The test
build reused release dependencies with test-only Erato overrides
`opt-level=0` and `codegen-units=256`; benchmark builds used the normal release
settings. The optimized executable also produced the expected missing-config
error and symbolized backtrace from the empty runtime-check directory.

#### Compiler phase breakdown

A corrected wrapper uses `os.execvpe` to preserve Cargo's jobserver descriptors.
The lightweight run enables `-Ztime-passes` and `-Zdump-mono-stats` only for
Erato, leaving dependencies cached. Library phase times were:

| Phase | Generic loop | Shared loop |
| --- | ---: | ---: |
| Macro expansion and name resolution | 3.0 s | 2.9 s |
| Type checking | 13.2 s | 13.3 s |
| Borrow checking | 10.5 s | 10.7 s |
| Metadata and generic-code collection | 26.6 s | 26.1 s |
| Code generation and waiting for LLVM | 110.2 s | 106.4 s |
| Library archive/link work | 0.4 s | 0.4 s |
| Whole library compiler invocation, including other work | 166.2 s | 162.0 s |

The code-generation row combines `codegen_crate` and
`finish_ongoing_codegen`. Within that work, emitting LLVM IR took 25.5 / 23.8
seconds, initial LLVM passes took 48.8 / 48.1 seconds and local ThinLTO took
60.5 / 57.6 seconds. These subphases overlap: **do not add them**. Generic-code
collection itself took 18.1 / 17.6 seconds, included in the metadata row.
The subsequent binary compiler invocation took about 27 seconds in both
runs, including 3.1 / 2.7 seconds in the system linker with debug compression.

A separate detailed LLVM time trace identified the repeated generation-loop
functions among the most expensive functions to optimize. Across compiler
threads, instruction combining and inlining each accounted for about 80
seconds, followed by global value numbering (31 seconds) and control-flow
simplification (28 seconds). These are accumulated pass durations, not elapsed
build times. The trace produced roughly 15 GB for the library alone and spent
66 seconds dumping it; its total build time is unsuitable for comparisons.
The monomorphization report also identifies MessagePack deserialization
(`rmp_serde::decode::Deserializer::any_inner`, 198 instantiations) as a source
of generated code, but that has not been refactored or benchmarked separately.

The remote `profile-phases.py` wrapper, `results/phases-{before,shared}-*`,
`results/granular-llvm-summary.json` and `results/llvm-traces` retain the
measurements. Lower optimization levels or disabling local ThinLTO are further
experiments, but require runtime-performance validation before changing the
release profile. Replacing the system linker offers little headroom here.

For repeat measurements, use `cargo auditable build --locked --release -p erato
--bin erato --timings`. Once dependencies are built, touching `erato/src/lib.rs`
and `erato/src/main.rs` forces the application to rebuild. Inspect the separate
library and binary entries in `target/cargo-timings/cargo-timing.html`; changing
global profile settings also rebuilds dependencies, so that invocation's total
is not a cached-dependency comparison. Compiler self-profiling adds overhead
and its parallel event durations must not be summed as wall-clock time.
To reproduce Docker's compressed binary, use:

```sh
cargo auditable rustc --locked --release -p erato --bin erato --timings -- \
  -C link-arg=-Wl,--compress-debug-sections=zlib
```

## Linux allocator

Normal Linux builds (including `--no-default-features` and production images)
use tikv-jemallocator 0.6.1 with statistics, independently of heap profiling.
Non-Linux and musl targets use the system allocator; this jemalloc version does
not support background threads on musl. `profiling-dial9` deliberately overrides
jemalloc with Dial9's system allocator wrapper, and does not expose jemalloc
metrics. `profiling` remains Linux/non-musl only and mutually exclusive with
`profiling-dial9`.

The binary exports unprefixed `malloc_conf`, matching the allocator's
`unprefixed_malloc_on_supported_platforms` feature. Embedded defaults are
`dirty_decay_ms:10000,muzzy_decay_ms:0,background_thread:false`. At the beginning
of `main`, before starting Tokio, Erato enables background purging with the
runtime control API. Initialization/control failures stop startup with an error.
This avoids the startup thread-creation concerns in the
[jemalloc documentation](https://jemalloc.net/jemalloc.3.html#opt.background_thread).
Startup logs report effective background-thread status, arena decay defaults and
heap-profiling status. Ordinary builds do not compile heap sampling support or
expose profiling endpoints. `--features profiling` adds sampling with the existing
`prof:true,prof_active:true,lg_prof_sample:19` defaults.

To override decay, set e.g. `MALLOC_CONF=dirty_decay_ms:5000,muzzy_decay_ms:0` in
the process environment **before launch**, not in an Erato dotenv file. To disable
runtime background purging, set `ERATO_JEMALLOC_BACKGROUND_THREAD=false` (only
`true`/`false` are accepted). That switch takes precedence over jemalloc's
background-thread option; do not use `MALLOC_CONF=background_thread:true`, which
would start threads during allocator initialization. Restart to apply changes.
For a complete allocator rollback, deploy the previous system-allocator image;
disabling purging does not switch allocators. `--no-default-features` does not
switch allocators either.

Prometheus exposes allocated, active, resident, mapped, retained and metadata
bytes in ordinary builds. `ERATO_MEMORY_COMPONENTS=1` enables diagnostic arena
attribution without heap sampling; it remains opt-in because it disables thread
caches within scopes and changes performance. See the
[metric reference](../site/content/docs/integrations/prometheus.mdx).

Dirty decay is approximate, not a 10-second deadline. Background purging can
reclaim completely unused pages even while requests are idle. Live allocations,
partially occupied pages, thread caches and metadata can keep RSS above baseline.
Retained/mapped virtual address space is not physical RSS. This change is not a
proven leak fix.

On Linux/non-musl, validate the embedded settings and live statistics with
`cargo test -p erato --bin erato allocator_settings_and_live_statistics`, then
repeat with `--features profiling`. Run with `MALLOC_CONF` and
`ERATO_JEMALLOC_BACKGROUND_THREAD` unset to check defaults. For an isolated
256 MiB temporary-allocation probe (prints allocator totals and RSS at
10/30/60 seconds, does not explicitly flush or purge), run:

```sh
cargo test --release -p erato --bin erato background_reclamation_after_temporary_allocations -- --ignored --nocapture --test-threads=1
```

This probe is not a substitute for workload comparisons or a normal release
container check. Native macOS checks do not validate Linux allocator behavior.

Before production rollout, compare equivalent unsampled release builds with and
without this change using repeated chat-list/history, token-estimation and
file/image workloads followed by idle periods. Keep inputs, concurrency, cache
warmup and resource limits fixed; leave component attribution off. Record p50,
p95/p99 latency, CPU, peak RSS/container working set, allocated bytes and RSS at
10/30/60 seconds after each cycle. Repeat cycles to distinguish stable retention
from continuing growth. A heap-sampled profiling build is not an allocator-only
baseline. Verify startup settings and allocator metrics in the release container
and measure latency/CPU regression before deployment.

## Dial9 profiling

Run `just run_dial9` from this directory to build and run the backend in release
mode with the opt-in `profiling-dial9` feature. It records Tokio runtime events,
application spans and process resource usage, plus sampled allocations using
Dial9's system allocator wrapper and CPU samples on Linux. Do not combine it
with the jemalloc/pprof `profiling` feature.

The recipe explicitly loads `profiling-dial9/.cargo/config.toml` to enable
`tokio_unstable` and frame pointers, and uses a separate `target/dial9` build
directory. Normal Cargo commands do not load this configuration. Unset
`RUSTFLAGS` and `CARGO_ENCODED_RUSTFLAGS` when running the recipe, since they
override Cargo's configured flags. Release builds include debug information for
qualified function names, inline frames and source locations. For type and
local-variable inspection in a debugger, set `CARGO_PROFILE_RELEASE_DEBUG=full`.

Traces default to `/tmp/dial9-traces`, with a 1 GiB disk budget and 60-second
rotation. For example:

```sh
DIAL9_TRACE_DIR=/tmp/erato-dial9 DIAL9_MAX_DISK_USAGE_MB=512 just run_dial9
```

Stop with Ctrl-C to shut down the server and flush the final trace segment.
To view traces:

```sh
cargo install --locked dial9 --features cli
dial9 serve --local-dir /tmp/erato-dial9
```

The recipe enables recording and allocation sampling. Other `DIAL9_*` settings
can be supplied in the shell, including `DIAL9_MEMORY_TRACK_LIVESET=true` for
tracking frees. These settings are read before the application's dotenv files
are loaded. When running Cargo directly, also set `DIAL9_ENABLED=true` and
`DIAL9_MEMORY_PROFILE_ENABLED=true` to enable recording and allocation sampling.

CPU profiling and scheduler events are Linux-only. Dial9 0.5.0's allocation
unwinder also does not support macOS; Tokio events, application spans and process
resource counters are available there. Linux perf permissions can limit CPU
and scheduler capture. Runtime hooks cover ordinary Tokio tasks; detailed wake
causality requires spawning tasks through Dial9's APIs. See the
[Dial9 documentation](https://github.com/dial9-rs/dial9/tree/main/dial9#readme)
for platform requirements and additional configuration.

The feature installs `dial9-utils`' `tracing-layer` alongside normal logging.
Only spans marked `dial9 = true` are recorded: HTTP method/path (without query
strings), diagnostic stages, synchronous policy evaluation and its queries,
translation compilation, and frontend path/file operations. HTTP spans cover
response-body polling as well as handler execution. Entered synchronous spans
never cross an await. Capture filtering is independent of `RUST_LOG`.

Policy evaluation runs on Tokio's blocking pool with at most four admitted
evaluations process-wide. Callers await capacity before checking snapshot
freshness; the engine read lock is held only while cloning the snapshot.
The blocking job owns its permit until completion, including after caller
cancellation. Diagnostics separate capacity wait, blocking dispatch wait and
evaluation time.

For the isolated mock-only setup, use
`just run_latency_dial9 /tmp/erato-profiles/my-run/traces`.
The [local concurrency workflow](../e2e-tests/load-tests/README.md) documents
Dex setup, the shared infrastructure workload and diagnostics.

## Embedded PDF image integration tests

From `backend/`, run:

```sh
just test -p erato --test integration_tests api::embedded_images
```

Use Rust 1.94 or newer (required by the workspace dependencies). The tests use
`erato/tests/integration_tests/test_files/embedded-images.pdf`, containing two
distinct images, and start `mock-llm-server`'s chat handler in-process on an
ephemeral HTTP port. No external LLM or separately running mock server is needed.

As with the existing upload integration tests, PostgreSQL must be available at
`postgres://eratouser:eratopw@127.0.0.1:5432/erato` (or set `DATABASE_URL` to a
PostgreSQL role that can create test databases), and SeaweedFS must expose S3 at
`http://127.0.0.1:8333`, with bucket `erato-storage` and credentials `admin` / `admin`.
The existing `./run_postgres.sh` and `./run_seaweedfs.sh` scripts start these services.
The normal backend file-processing build/runtime dependencies are also required;
PDF extraction uses the real xberg pipeline, with no mocked extraction results.

The four cases cover inherited global enablement, both provider overrides, and
omitted/default-disabled configuration. Enabled cases select different images
from the actual request's tool allowlist, validate the MIME type and decoded
bytes in the follow-up model request, and repeat those assertions on a later
chat turn to cover persisted replay and tool-response/image ordering.

### Background worker ownership

Apply Sqitch change `0080_worker_instances` before starting upgraded replicas. All backend replicas sharing a PostgreSQL database form one coordination group and should share worker configuration. Supply the Kubernetes pod name in `ERATO_POD_NAME`. Outside Kubernetes the backend uses `HOSTNAME`, then a generated name. Each supervisor start gets a fresh incarnation UUID. Older binaries ignore coordination, so drain them before enabling upgraded replicas if duplicate scans during rollout are unacceptable. Reverse the migration only after stopping coordinated replicas.

Every replica renews its registration each minute. PostgreSQL supplies the clock. The first live name under the bytewise C collation wins, with ascending UUID as the tie-breaker. Election excludes a row at ten minutes of age, even before a survivor deletes it. Graceful shutdown removes the incarnation. With a healthy database, a crash normally delays work by up to ten minutes plus one job interval (five minutes for cleanup). An in-flight statement can extend handoff until PostgreSQL finishes it or detects disconnection.

Cleanup (delivery recovery, interrupted parts, waiting parents, auto-archive and retention) and scheduled delivery each take a separate session advisory lock before checking the election again. An earlier-sorting newcomer waits until a subsequent tick if the old session still holds the lock. Each running job uses its locking connection for database operations. Losing that session fences further writes from the old tick. Use PostgreSQL 14 or later for the worker idle-session timeout. Configure direct PostgreSQL connections or session pooling. Allow one additional connection per concurrently executing job. PostgreSQL closes a worker connection idle for ten minutes, including idle transactions. External delivery still relies on the delivery claim and channel idempotency when a sender loses its database connection mid-request.

Ordinary PostgreSQL tables have no automatic per-row TTL. A scheduled deletion with pg_cron would require installing and preloading an extension and could be delayed during an outage. The timestamp predicate and native session locks work independently of scheduled deletion. Transaction locks would end between the worker's separately committed operations. [PostgreSQL advisory locks](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS) · [pg_cron installation](https://github.com/citusdata/pg_cron#setting-up-pg_cron)

Generation heartbeats, client-operation polling, streaming progress, MCP session housekeeping and process metrics run on the replica that owns their local state. For registry diagnostics, the first live row in the following result is the elected instance.

```sql
SELECT name, incarnation, heartbeat, now() - heartbeat AS age,
       heartbeat > now() - interval '10 minutes' AS live
FROM public.worker_instances
ORDER BY name COLLATE "C", incarnation;

SELECT pid, objid AS job, granted
FROM pg_locks
WHERE locktype = 'advisory' AND classid = 1163018580 AND objsubid = 2;
```

Job 1 is cleanup and job 2 is scheduled delivery. Logs include startup, leadership changes, expiry, execution and database failures. Skipped ticks are logged at debug level.

### Files from purged chats

Apply Sqitch change `0081_chat_file_cleanup` before rolling out the updated cleanup worker. The migration backfills stored file references and takes write locks on their source tables. Schedule it for a low-traffic window on large databases. The existing `cleanup_enabled` setting controls chat purges and storage deletion retries. Archived chats keep their files until the configured retention cutoff.

The purge transaction removes upload metadata only after the last chat, assistant, or persisted content reference has gone. The worker deletes Erato-managed objects after commit. Give the configured S3 or Azure Blob credentials object-delete permission. The worker uses the provider recorded on the upload. SharePoint and OneDrive picker files require no delete permission because cleanup removes only Erato's metadata.

Check `public.file_storage_deletions` for pending jobs, retry counts and the last error. Failed jobs retry on later ticks. After correcting permissions or restoring a provider's original target, set a job's `due_at` to `now()` to make it eligible on the next tick. Jobs with an unverified path or no recorded storage namespace need the original target and object ownership verified before manual recovery. A surviving upload with the same final path component protects possible aliases across providers and roots. Keep provider identifiers mapped to the same storage targets across replicas and rollouts.
