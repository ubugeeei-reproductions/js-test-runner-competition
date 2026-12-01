# Module mocks in Vitest browser mode

Vitest 5.1 introduced [import-map mocks](https://main.vitest.dev/config/browser/importmapmocks).
On a supported browser with isolation enabled, Vitest serves mocked modules through import-map
rules in each test document. Playwright does not need to intercept those module requests.
With isolation disabled, Vitest normally uses request interception because files share a document
and an import-map rule cannot be removed.

This changes the mechanism behind the original [5.0.3 measurements](vi-mock-in-browser-mode-5.0.3.md).
The current [comparison tables](../README.md#results) use released versions and runner defaults.
The older results remain dated historical observations; runtimes and dependencies have also changed.

## What is measured

The same generated 500-file frontend workload runs as `nomock`, `mock`, and `mixed` suites.
The last assertion in a mocked file checks that the module really came from its factory.
Times, failed assertions and mock misses are all recorded. The [methodology](fairness.md)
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

_Profile refresh is pending the qualified Actions run._

<!-- profile:end -->
