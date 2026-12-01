# Is the comparison fair?

Short version: the runners get the same tests, the same machine and the same tools. Where a
runner can't do something, the table says so instead of guessing.

## Same inputs

- **Same tests.** Every runner runs the exact same test files ([how](host.md)).
- **Same mocks.** Only the kinds every runner supports: a plain factory, or `{ spy: true }`.
- **Proof that mocks apply.** The last test of every file checks which module it got: `"Test User"`
  from the mock, `"Guest"` from the real one.

## Same machine

- **One job.** Every runner runs in the same CI job, on the same freshly provisioned machine.
- **Balanced order.** A recorded seed shuffles runner/environment/isolation groups. Mock and
  no-mock suites run next to each other; their order reverses every other round. Groups rotate
  by a fraction of the whole schedule each round. The mock cost is the median of paired,
  within-round ratios.
- **Pinned tools.** Nix pins Node, Bun, Deno and uf; `toolchain.json` records official Node/Bun
  archive hashes. `pnpm-lock.yaml` pins the npm packages, Playwright and its Chromium revision.

## Same settings

- **Same number of workers** for every runner: `min(12, CPUs − 1)`, Vitest's and Rstest's own
  default in browser mode.
- **Same Chromium.** Vitest, Vite+ and Rstest launch it through Playwright, and uf through
  `UF_BROWSER`. Every run records which executable it started.
- **Same happy-dom** for every runner without a browser.
- **Compatible releases.** Runners use the latest stable releases checked on 2026-12-01.
  happy-dom stays on 20.14.6, the newest version in Rstest 0.12.6's supported `^20.8.3` range;
  its 21.x release is outside that range. Jest's Babel packages use the newest compatible
  7.x releases, matching the peer ranges of its syntax plugins. Vite+ 1.8.0 bundles Vitest
  5.1.1, while standalone Vitest uses 5.1.2. Each uses its matching provider.
- **Warm caches.** Jest and Deno keep compiled files on disk, so every runner runs each suite once
  before measuring. An empty Node compile cache does not clear these transform caches.
- **Independent cache directories.** Standalone Vitest and Vite+ use separate Vite optimizer
  and filesystem-module cache paths. Their cache enablement stays at runner defaults; alternating
  the two versions cannot replace each other's warmed optimizer metadata.
- **Explicit Node compile-cache comparison.** Main tables use runner defaults and record the
  inherited `NODE_COMPILE_CACHE` / `NODE_DISABLE_COMPILE_CACHE` settings. The extra happy-dom
  table opts both Vitest and Vite+ into a compile cache. It measures both an empty directory
  per run and a persistent directory warmed before measurement, in separate directories per
  runner and mode. Directory deletion happens outside the timer. This uses the released
  `NODE_COMPILE_CACHE` opt-in; [#12135](https://github.com/vitest-dev/vitest/pull/12135)'s automatic
  Linux workers cache is not included in Vitest 5.1.2.

## What the numbers establish

The tables describe this generated TypeScript/DOM workload on one GitHub Actions VM. They do
not establish a universal ranking for small suites, real application repositories, watch mode,
coverage, or other operating systems. Three rounds provide a useful check on variation; small
percentage differences need more evidence before attributing them to a change.

Every sample, its range, passing-round count, failed tests and mock misses are shown.
Completed runs with failing tests keep their measured time and a warning; they are
excluded from the fastest highlighting. Incomplete or timed-out runs are excluded from timing
medians. A timeout kills the whole process group to keep its workers out of later measurements.

`runs.json` retains commands, benchmark variables, warm-ups, the source commit, fixture SHA-256,
schedule seed and the Actions link. CPU profiles are separate diagnostic runs; profiling changes
timings, so their wall times are not mixed into the main table. Total CPU time uses the larger of GNU
`time` and the process-tree estimate. The Chromium subset is sampled twice a second and can miss
short-lived processes; the wall-clock samples are the primary comparison.

## Where runners differ

Some differences are part of the runner, so they stay in.

- **Vitest serves modules one by one.** Every isolated test file loads its few hundred modules
  again from the dev server. Rstest serves a bundle per file. The `isolate: false` rows show
  runs that can reuse their module graphs across files.
- **Isolation differs.** Rstest opens a browser context per file; Vitest uses an iframe and uf
  loads a page per file. In happy-dom, Node uses processes, Bun uses workers, and Jest resets
  its module registry. Equal worker limits do not make these isolation mechanisms equivalent.
- **The "mocks cost" column** holds the runner configuration fixed while changing the suite.

## Supported cases and limitations

- **`deno test`** now runs both suites: its `node:test` compatibility layer implements
  [`mock.module`](https://docs.deno.com/runtime/test/), and the adapter hoists calls before imports.
- **`node --test`** needs process isolation for mocks: without it, a mock from one file stays
  registered for the next. Without isolation, only `nomock` runs.
- **`uf test --browser`** cannot mock modules in the pinned release. This benchmark uses a
  JavaScript copy of `nomock` with imports resolved beforehand, so uf avoids the TypeScript
  transform inside the timed browser run (see [host.md](host.md#uf-in-the-browser)).
