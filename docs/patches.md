# Profiling patches

[`patches/`](../patches) holds `pnpm patch` patches. They're always installed, but do nothing
until you set their environment variable.

## Measuring

| Package                      | Variable         | What it records                                                                     |
| ---------------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| `@vitest/browser`            | `REPRO_PROF_DIR` | per test file: requests and load time; server side: `200` vs `304`, event loop load |
| `@vitest/browser-playwright` | `REPRO_PROF_DIR` | routes added, route checks, time spent adding and removing routes                   |

`vp run bench --profile` turns them on and prints a summary.
[`scripts/profile.ts`](../scripts/profile.ts) reads what they write.

## Experiments

| Package           | Variable                       | What it changes                                        |
| ----------------- | ------------------------------ | ------------------------------------------------------ |
| `@vitest/mocker`  | `REPRO_EXP_PARALLEL_IMPORTS=1` | starts all of a file's imports at once, not one by one |
| `playwright-core` | `REPRO_EXP_KEEP_CACHE=1`       | leaves the HTTP cache alone while intercepting         |

`vp run bench --experiments` runs each of them on Vitest's `mock` suite, plus the unpatched
`mixed` suite. Vitest 5.1.2 includes [#11083](https://github.com/vitest-dev/vitest/pull/11083),
so the old backport is no longer an experiment. Vite+ uses matching 5.1.1 profiling patches.

The same option also measures Vitest and Vite+ in happy-dom with `NODE_COMPILE_CACHE`, using both
an empty cache per run and a cache warmed before timing. Directories are separate per runner and
mode; isolation is on. The main tables keep runner defaults. This follows the conditions discussed in
[#12135](https://github.com/vitest-dev/vitest/pull/12135#issuecomment-7312348348), but uses the
released opt-in. The automatic Linux forks cache from that PR is not part of 5.1.2.

## Notes

- `vp test` uses Vite+'s own Vitest, Vite and matching Playwright provider (5.1.1).
  [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) keeps its provider separate from standalone
  Vitest and its 5.1.2 provider.
- The lockfile pins Playwright and its Chromium revision. Every browser runner, including uf,
  launches that same downloaded headless shell, and the results record the observed executables.
