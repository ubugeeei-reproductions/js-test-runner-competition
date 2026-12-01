# Module mocks in Vitest browser mode

Vitest 5.1 introduced [import-map mocks](https://main.vitest.dev/config/browser/importmapmocks).
On a supported browser with isolation enabled, Vitest serves mocked modules through import-map
rules in each test document. Playwright does not need to intercept those module requests.
With isolation disabled, Vitest normally uses request interception because files share a document
and an import-map rule cannot be removed.

This changes the mechanism behind the original [5.0.3 measurements](vi-mock-in-browser-mode-5.0.3.md).
The current [comparison tables](../README.md#results) use released versions and runner defaults.
The older results remain dated historical observations; hardware, runtimes and dependencies have
also changed, so the two dates do not isolate the effect of a Vitest release.

## Current observations

The [2026-12-01 Actions run](https://github.com/ubugeeei-reproductions/js-test-runner-competition/actions/runs/46678402105)
measured 50 conditions for three rounds on one 4-vCPU Linux VM, with three workers per runner.
All 150 timed runs completed their 5,000 tests: 750,000 passing tests, no failures and no detected
mock misses. All 11 separate browser diagnostic runs passed too.

With isolation enabled, standalone Vitest 5.1.2 took a median 22.1 s without mocks and 25.1 s
with mocks (a paired mock/no-mock ratio of 1.13). On the same release, explicitly disabling
import-map mocks took 87.3 s for the mock suite. The profile observed 1,883 import-map mock
registrations and no provider routes with defaults; forced interception observed 1,883 provider
routes and no import-map registrations. Both profiles covered all 500 test files.

Keeping HTTP caching enabled during interception took 86.5 s, compared with 87.3 s for ordinary
interception. The observed round ranges overlap; this small difference does not establish a
benefit from the diagnostic cache patch. It does not reproduce the large cache effect in the
historical 5.0.3 run.

In happy-dom with isolation enabled, explicit Node compile caching reduced paired times by
10.5–12.9% across the Vitest and Vite+ cases on this workload. An empty directory per run and a
prewarmed persistent directory gave similar times. This does not establish an advantage from
persisting the cache between invocations, or measure the before/after effect of #12135.

The [main raw records](../results/ci/runs.json) retain commands, warm-ups, cache variables and
all samples. The [profile records](../results/ci-profile/runs.json) retain the transport and
request counters. These observations describe this workload and machine, not a general ranking.

## What is measured

The same generated 500-file frontend workload runs as `nomock`, `mock`, and `mixed` suites.
The last assertion in a mocked file checks that the module really came from its factory.
Times, failed tests and mock misses are all recorded. The [methodology](fairness.md)
describes paired rounds, cache warm-up, isolation differences, and the limits of this workload.

The extra browser comparisons keep the same Vitest release and select:

- the default transport, which uses import maps when supported with isolation on;
- request interception, selected with `browser.importMapMocks: false`;
- request interception with the diagnostic Playwright HTTP-cache patch enabled.

The request-interception cases also include `mixed`, where every other file mocks a module.
The cache patch is compared with the request-interception case of the same suite. Other mode
changes are compared with the default case. Small percentage differences need more evidence
than three rounds before attributing a general performance advantage.

## Reading the profile

Mock registration counts distinguish import maps from provider routes. Zero route registrations
is expected for an import-map run; the corresponding import-map count establishes that the
profiler observed the mocks. Forced request interception is qualified separately and must record
provider routes. Every supported runner, both Vitest/provider versions, both mock transports,
and profiling are smoke-tested in Actions before collecting the long benchmark.

With request interception, Playwright checks requests in Node and changes Chromium's HTTP-cache
behavior. The browser/server profile records requests, conditional responses, route checks and
Node event-loop utilization. V8 CPU profiles provide a separate diagnostic view of the Node
process. Their timings stay separate from the repeated, unprofiled comparison.

## Node compile caches

The happy-dom experiments independently measure `NODE_COMPILE_CACHE` with an empty directory
per run and with a persistent directory warmed before timing, for both Vitest and Vite+.
These cache compiled Node modules; the Playwright experiment controls browser HTTP caching.
The directories, warm-ups and variables are retained in the raw records.

The [#12135 discussion](https://github.com/vitest-dev/vitest/pull/12135#issuecomment-7312348348)
motivated this comparison. Its automatic temporary cache for Linux forks is newer than Vitest
5.1.2. The experiments use the released environment-variable opt-in and do not backport that PR.

## Profile

One diagnostic round of browser runs, with profiling patches and a V8 CPU profile enabled.

<!-- profile:start -->

Per test file, unless noted:

| Run | test file import, p50 | requests per file | answered with 304 | mock registrations, import maps / provider routes | `context.route()` registrations | route predicate calls | Node event loop busy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Vitest, browser, mock, request interception, HTTP cache kept | 492 ms | 214 | 97% | 0 / 1,883 | 1,883 | 401,605 | 87% |
| Vitest, browser, mock, request interception (import maps disabled) | 477 ms | 214 | 83% | 0 / 1,883 | 1,883 | 401,596 | 88% |
| Vitest, browser, mixed, request interception (import maps disabled) | 402 ms | 218 | 82% | 0 / 936 | 936 | 201,779 | 80% |
| Vitest, browser, nomock | 58 ms | 222 | 31% | 0 / 0 | 0 | 0 | 80% |
| Vitest, browser, mock | 77 ms | 214 | 47% | 1,883 / 0 | 0 | 0 | 84% |
| Vitest, browser, mixed | 68 ms | 218 | 38% | 936 / 0 | 0 | 0 | 83% |
| Vite+ (`vp test`), browser, nomock | 57 ms | 222 | 31% | 0 / 0 | 0 | 0 | 81% |
| Vite+ (`vp test`), browser, mock | 78 ms | 214 | 46% | 1,883 / 0 | 0 | 0 | 84% |

Where the runner's busiest Node process spends its CPU time (self time, by package):

- Vitest, browser, mock, request interception, HTTP cache kept (68.1 s busy): playwright-core 49%, node: internals 12%, (native) 11%, vite 11%, (gc) 8%, (program) 3%, rolldown 2%, @vitest/browser 2%
- Vitest, browser, mock, request interception (import maps disabled) (70.5 s busy): playwright-core 48%, node: internals 12%, (native) 11%, vite 11%, (gc) 8%, (program) 3%, rolldown 2%, @vitest/browser 2%
- Vitest, browser, mixed, request interception (import maps disabled) (55.7 s busy): playwright-core 42%, node: internals 16%, (native) 13%, vite 10%, (gc) 8%, (program) 4%, rolldown 3%, @vitest/browser 2%
- Rstest, browser, nomock (25.6 s busy): playwright-core 41%, node: internals 23%, (native) 20%, (gc) 5%, (program) 3%, @rstest/core 3%, @rsbuild/core 3%, @rstest/browser 1%
- Rstest, browser, mock (26.3 s busy): playwright-core 40%, node: internals 23%, (native) 20%, (gc) 5%, (program) 4%, @rstest/core 3%, @rsbuild/core 3%, @rstest/browser 1%
- Vitest, browser, nomock (14.7 s busy): playwright-core 33%, node: internals 23%, (native) 13%, vite 7%, rolldown 7%, (gc) 5%, (program) 4%, @vitest/browser 4%
- Vitest, browser, mock (17.7 s busy): playwright-core 28%, node: internals 19%, (native) 12%, vite 11%, rolldown 9%, (program) 5%, (gc) 5%, @vitest/browser 4%
- Vitest, browser, mixed (16.9 s busy): playwright-core 29%, node: internals 20%, (native) 13%, vite 10%, rolldown 8%, (gc) 5%, (program) 5%, @vitest/browser 4%
- Vite+ (`vp test`), browser, nomock (15.0 s busy): playwright-core 33%, node: internals 23%, (native) 13%, @voidzero-dev/vite-plus-core 13%, (gc) 5%, (program) 5%, @vitest/browser 4%, vitest 2%
- Vite+ (`vp test`), browser, mock (18.3 s busy): playwright-core 28%, @voidzero-dev/vite-plus-core 20%, node: internals 19%, (native) 11%, (gc) 5%, (program) 5%, @vitest/browser 5%, vitest 2%

<details>
<summary>Machine and versions</summary>

- Intel(R) Xeon(R) 6975P-C, 4 logical CPUs, 15 GiB RAM, Linux 7.0.0-1018-aws (x64), toolchain from flake.nix, 2026-12-01
- every browser run launched the same Chromium (`chromium_headless_shell-1255`)
- [Actions run](https://github.com/ubugeeei-reproductions/js-test-runner-competition/actions/runs/46678402105), source commit `efaf8c1e0326ed66e254b0e877006e3ef47fc888`
- Fixture SHA-256: `fd2624c860d8843f21de0cbc701f771002ecd57bdbd7066dda88b1b10963902e`
- Schedule seed: 42; matched suites run adjacently, suite order alternates, and runner groups rotate across rounds
- Baseline Node compile cache: NODE_COMPILE_CACHE=unset, NODE_DISABLE_COMPILE_CACHE=unset
- Node v26.14.0, vitest 5.1.2, @vitest/browser-playwright 5.1.2, vite 8.4.0, vite-plus 1.8.0, vite-plus's vitest 5.1.1, vite-plus's browser provider 5.1.1, vite-plus's core 8.3.8001 (Vite 8.3.8), @rstest/core 0.12.6, jest 30.5.2, bun 1.4.5, deno 2.9.8, uf 0.51.1, playwright 1.65.1, chromium (headless shell) 159.0.8154.6, happy-dom 20.14.6

</details>

<!-- profile:end -->
