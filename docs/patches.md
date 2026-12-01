# Profiling patches and controlled comparisons

[`patches/`](../patches) holds the `pnpm patch` patches for Vitest 5.1.2 and Vite+'s bundled
Vitest 5.1.1. Profiling is enabled with `REPRO_PROF_DIR`; it records observations while preserving
the runner's mocking decisions.

## Measuring

| Package                      | Variable         | What it records                                                                                                |
| ---------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `@vitest/browser`            | `REPRO_PROF_DIR` | per-file imports and requests; HTTP 200/304; event-loop load; import-map and provider-route mock registrations |
| `@vitest/browser-playwright` | `REPRO_PROF_DIR` | route registrations, predicate calls, and route setup/cleanup time                                             |

`vp run bench --profile` enables the patches. [`scripts/profile.ts`](../scripts/profile.ts)
reads their output. Import-map runs legitimately record zero provider routes; the separate mock
transport counters and the forced-route smoke tests qualify both paths.

## Comparisons

`vp run bench --experiments` adds Vitest browser cases with request interception, selected by the
released `browser.importMapMocks: false` option (`REPRO_IMPORT_MAP_MOCKS=false` in these configs),
and a `mixed` suite with and without that setting. Defaults use import maps on supported browsers
when isolation is enabled; the main tables retain those defaults.

The `playwright-core` patch is enabled only by `REPRO_EXP_KEEP_CACHE=1`. It leaves Chromium's HTTP
cache enabled while routing requests. That diagnostic case also disables import-map mocks and
is compared with the otherwise matching request-interception case. Correctness results remain
visible for every variant. The old parallel-import and #11083 backport experiments belong to
[the 5.0.3 analysis](vi-mock-in-browser-mode-5.0.3.md); they are not applied to current runs.

The same command measures Vitest and Vite+ in happy-dom with explicit `NODE_COMPILE_CACHE`, both
empty per run and warmed before timing. Each runner/mode has its own directory. The reset is
outside the timer. These are released opt-ins motivated by
[#12135](https://github.com/vitest-dev/vitest/pull/12135#issuecomment-7312348348); its automatic
Linux forks cache is not included in 5.1.2.

## Versions

- Vite+ 1.8.0 uses its bundled Vitest 5.1.1, Vite and matching Playwright provider.
  [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) keeps this pair separate from standalone 5.1.2.
- Playwright 1.65.1 and its exact Chromium revision come from the lockfile. All browser runners,
  including uf, launch that same downloaded headless shell. Observed executables are recorded.
