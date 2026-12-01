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
so the old backport is no longer an experiment. The 5.0.3 patches remain for Vite+'s bundled
version; their backport switch stays off.

The same option also measures Vitest and Vite+ in happy-dom with a warm `NODE_COMPILE_CACHE`,
in separate directories per runner, with isolation on. Each suite warms the cache before timing;
the main tables keep runner defaults. This follows the compile-cache conditions discussed in
[#12135](https://github.com/vitest-dev/vitest/pull/12135#issuecomment-7312348348), but uses the
released opt-in. The automatic Linux forks cache from that PR is not part of 5.1.2.

## Notes

- `vp test` uses Vite+'s own Vitest, Vite and matching Playwright provider (5.0.3).
  [`.pnpmfile.cjs`](../.pnpmfile.cjs) keeps the provider dependency separate from standalone
  Vitest and its 5.1.2 provider, so updating one does not silently change the other.
- `playwright` is pinned to the version of nixpkgs' `playwright-driver`. That way Playwright uses
  the Chromium from Nix and downloads nothing.
