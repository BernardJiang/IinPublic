# Build and qualification provenance: proposed design

Status: local build qualification safeguards implemented, 2026-12-21. Runner registration and
external release actions remain under OPEN-12 and owner control.

## Local build and test safeguards (2026-12-21)

`npm run build:embedded` captures the web/server source fingerprint before starting either build.
The qualification-output builder performs the same capture. The stamp rejects a changed source
fingerprint before publication and records deterministic SHA-256 measurements of the two output
trees, excluding their generated identity stamp and web checksum manifest. It retains the common
build identity and records the mixed-release fixture selection. The phone-path setup rejects
uncaptured, changed-source, mismatched-fixture and modified-output builds before running specs.
The full host runner retains the initial source fingerprint and production phone-path build stamp
beside the phase logs, then checks both again before returning success. These checks apply to
tracked and untracked build inputs on disk, and detect both changed files and substituted output
content. The ordinary embedded and mobile build commands passed the strengthened artifact check.

The normal development checkout can still be modified and the source guard measures a declared
set of inputs rather than a frozen filesystem. The existing opt-in snapshot/manifest/test-record
tools supply additional local evidence. Full immutable toolchain and signed APK/AAB binding,
external attestation and CI runner provisioning remain the separately gated release work.

### Standalone package evidence

The local evidence tool accepts a regular output file through the existing `--artifact` option.
For example, pass `--artifact apk=/absolute/path/to/build.apk` to `build`, `verify`, `test` and
`verify-test`. The manifest records bytes, size and mode. A test that selects the package with
`--use-artifact apk` receives its absolute path in `IINPUBLIC_QUALIFICATION_ARTIFACT` and records
the selected artifact name and digest with the report. The runner rejects a changed package
before launching the test and checks it again after the test. The desktop fixture uses a
standalone synthetic binary and checks that substitution prevents launch. An Android runner still
has to consume the selected artifact and record what it installed.

## Historical evidence and limitations (2026-11-29)

`scripts/stamp-build-id.js` places the same short Git commit and timestamp in web and server
outputs. Embedded startup warns if those IDs differ. It does not hash the working tree, build
inputs or outputs; a dirty checkout can therefore have the same stamp as a different build of its
HEAD. `scripts/generate-web-checksums.js` checks web files, but does not prove which source produced
them. `release.sh` rejects tracked working-tree edits, while untracked input and toolchain identity
need separate treatment. The phone-path Playwright config expects a prebuilt `dist/`; the npm
wrapper builds first, whereas a direct Playwright call can run stale files.

The local full-suite runner keeps phase logs in a run-specific directory under `test-logs` and
preserves earlier merged reports and namespaced blob reports. Every Playwright invocation uses a
separate attachment directory; phone-path reports and results are also separated by run and shard.
Each merged full-run report is copied into its run's log directory for later standalone runs.
These artifacts are not automatically pruned, so an operator must manage disk use and retention of
potentially sensitive test output. This improves evidence retention but is not a provenance
manifest, an immutable build, or protection against stale direct Playwright runs.

## Proposed artifact record

Build from a clean, immutable source snapshot. A machine-readable manifest records the full source
commit, source-tree content digest, dirty/untracked-input policy, build command, relevant dependency
lockfile digests, toolchain versions, platform/ABI, configuration identifiers without secrets, and
SHA-256 digests of each output. Record failures instead of writing a valid-looking manifest if an
input, digest or command cannot be verified. Sensitive environment values and signing material
must never be included. Deterministic/reproducible builds require independent verification; do not
claim reproducibility merely because a manifest exists.

Test reports reference the exact manifest digest, test command, environment, OS/device version,
start/end times, failures, skips and physical-device inventory. Before tests start, compare the
manifest with the source snapshot and actual artifacts. For a dirty developer checkout either build
from an explicitly hashed snapshot or refuse the run; a Git HEAD hash alone is insufficient.
Distinguish the debug APK tested on a phone from a separately signed production APK/AAB, and verify
the relationship between them rather than assuming identical packaging or signing.

### Proposed verification protocol

1. Materialize a source snapshot and a declared list of build inputs. Capture the full commit,
   snapshot digest, tracked/untracked policy, lockfile digests, toolchain versions and non-secret
   configuration identifiers **before** building. A source archive without Git metadata must
   supply a verifiable snapshot digest; a short commit stamp alone is insufficient.
2. Build only from that snapshot. Hash the web directory, embedded-node output and each APK/AAB
   separately after the build, using deterministic path ordering and recording file type and mode.
   Capture a second source/input digest and fail the record if an input changed during the build.
   Record signing-certificate fingerprints where applicable, never signing keys or credentials.
3. Write a versioned manifest atomically only after all required hashes and build commands succeed.
   Bind each test report to the manifest digest, the exact artifact digest it exercised, the test
   command and environment, results, skips and device/OS versions. Keep failed build and test logs
   with the run; do not manufacture a successful manifest for a partial build.
4. Before qualification, recompute the snapshot/input and artifact digests and reject a missing,
   malformed or mismatched manifest. A dirty checkout is acceptable only if its complete declared
   input snapshot was captured and independently checked; ignored configuration and generated
   inputs must not silently escape the declaration. Tests for edits, untracked files, missing
   outputs, substituted APKs, failed builds and mid-build changes are required.
5. Retain manifests and reports according to a documented access and expiry policy. A manifest
   establishes what was measured, not that a build is reproducible, a signer is trusted, a
   deployment uses that artifact, or an independent security review passed.

The local runner's retained reports are a first step only. `scripts/lib/qualification-tree.js`
provides a tested deterministic tree measurement primitive (paths, types, permissions and content;
links and special files are rejected for source and output trees). Declared dependency trees may
contain links that resolve within that same tree; their link targets and contents are measured.
`scripts/lib/qualification-manifest.js` adds pre/post tree
comparison, named output measurements, exclusive manifest publication and remeasurement checks.
`scripts/lib/qualification-source.js` can materialize and measure a specified committed Git
archive in a new directory, excluding working-tree edits and untracked files and rejecting
symlinks and submodules; a capture from this repository was exercised. The resulting directory is
writable and Git archive attributes may affect its contents. These libraries are not connected to
the build or a qualification gate, do not freeze files while they are being read, and do not prove
that the declared command consumed the snapshot or produced the artifacts. Immutable build inputs,
a complete input declaration, toolchain and APK binding, test-result binding and stale-artifact
rejection have not yet been implemented.

The local evidence tool can exercise those primitives explicitly (paths below are examples;
the snapshot, capture record, artifacts and manifest must be outside one another):

```sh
node scripts/qualification-evidence.js capture --repo . --snapshot /tmp/source-snapshot --capture /tmp/source-capture.json
# Build the intended artifacts from the captured source using an independently isolated toolchain.
node scripts/qualification-evidence.js build --capture /tmp/source-capture.json --snapshot /tmp/source-snapshot --dependency modules=/tmp/node_modules --artifact web=/tmp/web-output --manifest /tmp/build-manifest.json -- node scripts/build-qualification-output.js
node scripts/qualification-evidence.js verify --repo . --snapshot /tmp/source-snapshot --dependency modules=/tmp/node_modules --artifact web=/tmp/web-output --manifest /tmp/build-manifest.json
```

The example requires an appropriately installed external dependency tree and an absolute
`IINPUBLIC_BUILD_OUTPUT` environment variable matching the declared output path. The command
after `--` is only a declaration when using `complete`. The `build` action runs that argument-vector
command with the snapshot as its working directory, and publishes a manifest only after it exits
successfully and the snapshot still matches. The opt-in `build:qualification-output` writes web
and server outputs under an absolute `IINPUBLIC_BUILD_OUTPUT`; an external-output build from the
working tree passed web checksum verification and produced the server entry point. The build action
requires artifacts outside the snapshot. It inherits the caller's environment and does not isolate
the toolchain. Executed-build records measure the launcher before and after, and record the OS,
architecture and evidence runner's Node version. Verification checks those again; other system
programs and inherited environment values are not measured. For newly executed builds, the tool
also passes the captured commit and its commit time to the build, and verification checks that
time against a fresh Git archive. The web and server stamps use that commit and time; those stamps
remain identifiers rather than trust proofs. A snapshot build from commit `8f228642` succeeded and its manifest
and web checksums verified; it used the existing working-tree `node_modules` through a symlink in
the snapshot's parent, so it is not an isolated or release-qualified build. The snapshot and
outputs are in `/tmp/iinpublic-snapshot-build.SK6x2t`; the capture, manifest and build log are
also retained in `test-logs/qualification-8f228642/`. The manifest SHA-256 is
`6a62c32a906ceebbe3daf03539e31c3da08a32bb8cdc024d555f84afadc96222`. The archive's own build
stamp used its local fallback because the snapshot has no `.git`; the manifest records the commit.
A second snapshot build from `8c4e9720` used a fresh parent-directory `npm ci` and also passed
manifest and 47 web-checksum verification. npm blocked several dependency lifecycle scripts,
including native components; the dependency tree and toolchain were not measured and runtime
usability was not established. Its capture, manifest and log are retained in
`test-logs/qualification-8c4e9720/` (manifest SHA-256
`2cdd6e7ce6117ca6095b2978aaf265feec8cc47b43bac220bf5e88e466922471`).
The next build, from `0e06ea8e`, reused that installation after checking its lockfile against the
captured commit. It measured the 69,752-entry dependency tree before and after, and verified it
alongside source, output and all 47 web checksums. Its manifest SHA-256 is
`4a38e0005d53799e0a9b169099ce67e34859462efdad4f0c686b0d6f68e20e6f`; records are in
`test-logs/qualification-0e06ea8e/`. The blocked install scripts, system toolchain and test/Android
artifact binding remain open.
Another build from `ad9bdb10` additionally measured and reverified the launcher; its manifest
SHA-256 is `4b32d0e1e63cbe310c699db907a2b3aafbf6e46403c7073fdb98e6bf4c8f216c`, with records in
`test-logs/qualification-ad9bdb10/`. The installation and system-toolchain limitations remain.
The manifest distinguishes `executed` from `declared`; neither proves that a command actually read
the snapshot or produced the supplied artifacts. Do not put credentials or secret configuration in
the recorded command. A capture represents the selected commit, not dirty working-tree changes. This local
verification detects changes to measured trees and compares the source to a fresh archive of the
declared commit; it does not establish trusted provenance, a clean toolchain, a complete dependency
set, or that a test used those artifacts.

The `test` action can run a command after verifying the build manifest and write a separate test
record containing the manifest digest, command, launcher, environment identifiers, start/end,
exit status, integrity result and hashes of explicitly named report directories. With an explicit
`--playwright-json` path inside a report directory, it also records expected, skip, unexpected and
flaky counts, requires a newly created valid report, and rejects a run with no expected results or
unexpected failures. It checks the
build evidence again afterward, writes a failed record for a failed command or changed evidence,
and exits nonzero. `verify-test` checks a passing record and its named reports against the current
manifest and trees, including any recorded Playwright summary. Other report formats must carry
their own pass/fail/skip counts. The tool cannot prove that the command selected the named
artifacts. Neither record is signed, and neither
action is integrated with the full suite or a release gate.

At commit `ec497241`, a fresh dependency install and snapshot build produced manifest SHA-256
`799f3649c5691dfc57d68d6ac6b86dd5497f2192b5fd4a9081d97c134bc0a1c3`. A two-user Nearby browser
journey then passed (one pass, zero skips), with pre/post source, dependency, launcher, artifact
and report checks; its test-record SHA-256 is
`811c15f5f7bb758e848e2ce51f4acfbaa3d616454aca9be2f480de4341a291bd`. The records and report are
retained in `test-logs/qualification-ec497241/`. The server and static harness were launched
separately against those snapshot paths and are not automatically attested by the record; npm
blocked several dependency lifecycle scripts, and the result is not release qualification. Gun's
startup banner precedes the first JSON report and must be stripped before parsing it. A repeat
using Playwright's JSON output-file setting passed one test with no skips and produced a directly
parseable report; its independently verified test-record SHA-256 is
`5cac51ef82dbe7f60b841a19bb5149bdd3d31bd381e8eb76a2d0cdc4a30b5730`.

## Runner and gate design

- Preflight runner availability, named devices, disk and port isolation, prerequisites and test
  credentials without printing secrets. Reserve devices and label destructive app-data resets.
- Use isolated workspaces and per-run ports and output paths; preserve prior reports and capture
  logs, screenshots and traces on failure. Prevent concurrent runs from deleting one another's
  artifacts. Apply least privilege and bounded retention to potentially sensitive artifacts.
  The local full-suite runner applies its base offset to phone-path ports too, supports an explicit
  phone offset, and preflights all reserved phone ports when `lsof` is available. Distinct offsets
  do not isolate CPU, memory, physical devices or a shared checkout's generated assets.
- Separate fast unit/integration/browser checks, embedded-node and mixed-version journeys, and
  opt-in physical Android gates. Report each separately, including skipped or unconfigured suites.
- Preserve independent gates for unplugged battery measurement, real movement/transit and GPS loss,
  release-key custody restoration, iOS hardware, and independent security review. Simulated phones,
  WebKit and USB-attached battery snapshots do not satisfy those gates.
- Only the owner can promote and provision OPEN-12 runners and authorize release, signing, upload,
  deployment or publication. Existing release checks remain authoritative until this design is
  implemented and verified.
