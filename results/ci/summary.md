
Wall-clock time of the whole run, each runner with its default isolation.
**Bold**: the fastest in its column among cases passing every round. **(×N)**: the median of the within-round mock / no-mock ratios.

| Runner | Browser, no mocks | Browser, with mocks | happy-dom, no mocks | happy-dom, with mocks |
| --- | ---: | ---: | ---: | ---: |
| Vitest | **22.1 s** | **25.1 s** (×1.13) | 77.3 s | 77.5 s (×1.00) |
| Vite+ (`vp test`) | 22.9 s | 25.4 s (×1.12) | 76.4 s | 77.2 s (×1.01) |
| Rstest | 52.3 s | 53.0 s (×1.01) | 62.1 s | 62.2 s (×1.01) |
| `uf test` | 54.0 s | n/a | 16.8 s | 18.9 s (×1.12) |
| Jest | – | – | **11.1 s** | **10.7 s** (×0.96) |
| `bun test` | – | – | 17.9 s | 18.0 s (×1.01) |
| `node --test` | – | – | 111.2 s | 112.9 s (×1.02) |
| `deno test` | – | – | 63.2 s | 78.4 s (×1.21) |

<sub>5,000 tests in 500 files per suite · 1,883 mocks in the mock suite · 3 workers per runner · median of 3 rounds<br>n/a: `uf test` (browser): `--browser` cannot mock modules</sub>

<details>
<summary>Every run: isolation on and off, CPU time</summary>

**In a real browser** (Playwright's headless Chromium):

| Runner | isolate | no mocks | with mocks | mocks cost | CPU, no mocks → mocks (of which Chromium) |
| --- | --- | ---: | ---: | ---: | ---: |
| Vitest | true | 22.1 s | 25.1 s | **×1.13** | 74.0 → 82.0 s (58.0 → 62.0 s) |
| Vite+ (`vp test`) | true | 22.9 s | 25.4 s | **×1.12** | 75.0 → 83.0 s (58.0 → 62.0 s) |
| Rstest | true | 52.3 s | 53.0 s | **×1.01** | 58.2 → 59.3 s (28.0 → 28.0 s) |
| `uf test` | true | 54.0 s | n/a (`--browser` cannot mock modules) | – | 199.0 → – s (181.0 → – s) |
| Vitest | false | 6.2 s | 9.9 s | **×1.59** | 14.0 → 24.0 s (8.0 → 14.0 s) |
| Vite+ (`vp test`) | false | 6.1 s | 10.3 s | **×1.68** | 14.0 → 25.0 s (8.0 → 14.0 s) |
| Rstest | false | 10.0 s | 10.2 s | **×1.01** | 21.0 → 25.0 s (9.0 → 13.0 s) |

**In happy-dom** (no browser; every runner uses the same happy-dom):

| Runner | isolate | no mocks | with mocks | mocks cost | CPU, no mocks → mocks |
| --- | --- | ---: | ---: | ---: | ---: |
| Vitest | true | 77.3 s | 77.5 s | **×1.00** | 264.1 → 264.1 s |
| Vite+ (`vp test`) | true | 76.4 s | 77.2 s | **×1.01** | 260.3 → 262.6 s |
| Rstest | true | 62.1 s | 62.2 s | **×1.01** | 180.3 → 180.9 s |
| Jest | true | 11.1 s | 10.7 s | **×0.96** | 37.3 → 35.7 s |
| `bun test` | true | 17.9 s | 18.0 s | **×1.01** | 63.4 → 63.9 s |
| `node --test` | true | 111.2 s | 112.9 s | **×1.02** | 356.3 → 363.6 s |
| `deno test` | true | 63.2 s | 78.4 s | **×1.21** | 193.0 → 233.5 s |
| `uf test` | true | 16.8 s | 18.9 s | **×1.12** | 55.0 → 61.4 s |
| Vitest | false | 5.1 s | 5.4 s | **×1.06** | 16.4 → 17.3 s |
| Vite+ (`vp test`) | false | 5.3 s | 5.6 s | **×1.06** | 16.9 → 17.7 s |
| Rstest | false | 10.9 s | 11.7 s | **×1.07** | 35.1 → 38.3 s |
| `bun test` | false | 1.9 s | 2.2 s | **×1.20** | 6.1 → 7.6 s |
| `node --test` | false | 14.8 s | n/a (mocks persist across files) | – | 22.0 → – s |

</details>

<details>
<summary>Vitest in a browser: default mocks and request interception</summary>

Defaults use import maps in supported browsers with isolation on. Request interception is selected explicitly with `browser.importMapMocks: false` on the same Vitest release.

| Suite | Variant | time | Reference | Change | CPU (of which Chromium) |
| --- | --- | ---: | --- | ---: | ---: |
| nomock | default | 22.1 s | – | – | 74.0 s (58.0 s) |
| mixed | default | 23.7 s | – | – | 81.0 s (62.0 s) |
| mixed | request interception (import maps disabled) | 82.8 s | default | +249% | 274.0 s (210.0 s) |
| mock | default | 25.1 s | – | – | 82.0 s (62.0 s) |
| mock | request interception (import maps disabled) | 87.3 s | default | +247% | 287.0 s (206.0 s) |
| mock | request interception, HTTP cache kept | 86.5 s | request interception | -1% | 280.0 s (203.0 s) |

</details>

<details>
<summary>happy-dom: empty and warm Node compile caches</summary>

Isolation is on. Baseline uses runner defaults. Empty caches are deleted before each timed run; warm caches are warmed once per suite before timing. Each runner and mode has a separate directory. The reset itself is outside the timed interval.
Vitest 5.1.2 does not yet include the automatic Linux forks cache from [#12135](https://github.com/vitest-dev/vitest/pull/12135). This measures the explicit opt-in, not a backport of that PR.

| Runner | Suite | Cache | Baseline | With cache | Change |
| --- | --- | --- | ---: | ---: | ---: |
| Vitest | nomock | warm | 77.3 s | 67.8 s | -12.9% |
| Vitest | mock | warm | 77.5 s | 68.7 s | -11.5% |
| Vitest | nomock | empty per run | 77.3 s | 68.0 s | -12.1% |
| Vitest | mock | empty per run | 77.5 s | 68.1 s | -12.1% |
| Vite+ (`vp test`) | nomock | warm | 76.4 s | 67.5 s | -11.2% |
| Vite+ (`vp test`) | mock | warm | 77.2 s | 67.9 s | -10.5% |
| Vite+ (`vp test`) | nomock | empty per run | 76.4 s | 67.8 s | -12.1% |
| Vite+ (`vp test`) | mock | empty per run | 77.2 s | 68.5 s | -11.3% |

</details>

<details>
<summary>Every sample, spread and correctness</summary>

These are observations from one machine and a small number of rounds; small differences are not evidence of a general speed advantage. Completed runs with failing tests remain visible with ⚠. Incomplete and timed-out runs are excluded from timing medians.

| Case | Samples (s) | Min–max (s) | Passing rounds | Failed tests per round | Mock misses per round |
| --- | --- | --- | ---: | --- | --- |
| Vitest, browser, nomock | 21.9 / 22.6 / 22.1 | 21.9–22.6 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, browser, mock | 25.1 / 25.5 / 24.5 | 24.5–25.5 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), browser, nomock | 23.6 / 22.9 / 22.4 | 22.4–23.6 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), browser, mock | 24.6 / 25.7 / 25.4 | 24.6–25.7 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Rstest, browser, nomock | 52.4 / 52.3 / 51.8 | 51.8–52.4 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Rstest, browser, mock | 53.0 / 53.7 / 51.5 | 51.5–53.7 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `uf test`, browser, nomock | 54.0 / 54.1 / 53.3 | 53.3–54.1 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, browser, nomock, isolate: false | 6.3 / 6.2 / 5.9 | 5.9–6.3 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, browser, mock, isolate: false | 10.0 / 9.9 / 9.6 | 9.6–10.0 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), browser, nomock, isolate: false | 6.1 / 6.3 / 6.0 | 6.0–6.3 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), browser, mock, isolate: false | 10.3 / 10.6 / 10.0 | 10.0–10.6 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Rstest, browser, nomock, isolate: false | 10.0 / 10.1 / 9.5 | 9.5–10.1 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Rstest, browser, mock, isolate: false | 10.2 / 10.2 / 9.6 | 9.6–10.2 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, happy-dom, nomock | 77.3 / 78.7 / 77.3 | 77.3–78.7 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, happy-dom, mock | 77.2 / 78.5 / 77.5 | 77.2–78.5 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), happy-dom, nomock | 75.8 / 77.4 / 76.4 | 75.8–77.4 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), happy-dom, mock | 77.2 / 77.8 / 75.9 | 75.9–77.8 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Rstest, happy-dom, nomock | 61.4 / 63.9 / 62.1 | 61.4–63.9 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Rstest, happy-dom, mock | 62.2 / 64.6 / 62.1 | 62.1–64.6 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Jest, happy-dom, nomock | 11.1 / 11.1 / 11.0 | 11.0–11.1 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Jest, happy-dom, mock | 10.7 / 11.1 / 10.2 | 10.2–11.1 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `bun test`, happy-dom, nomock | 17.4 / 17.9 / 18.6 | 17.4–18.6 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `bun test`, happy-dom, mock | 17.6 / 18.0 / 18.5 | 17.6–18.5 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `node --test`, happy-dom, nomock | 112.5 / 109.2 / 111.2 | 109.2–112.5 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `node --test`, happy-dom, mock | 114.6 / 112.3 / 112.9 | 112.3–114.6 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `deno test`, happy-dom, nomock | 63.2 / 67.3 / 62.6 | 62.6–67.3 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `deno test`, happy-dom, mock | 78.4 / 78.9 / 75.6 | 75.6–78.9 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `uf test`, happy-dom, nomock | 16.8 / 16.9 / 16.8 | 16.8–16.9 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `uf test`, happy-dom, mock | 18.9 / 19.0 / 18.9 | 18.9–19.0 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, happy-dom, nomock, isolate: false | 5.1 / 5.4 / 4.9 | 4.9–5.4 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, happy-dom, mock, isolate: false | 5.4 / 5.7 / 5.3 | 5.3–5.7 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), happy-dom, nomock, isolate: false | 5.3 / 5.5 / 5.2 | 5.2–5.5 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), happy-dom, mock, isolate: false | 5.5 / 5.8 / 5.6 | 5.5–5.8 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Rstest, happy-dom, nomock, isolate: false | 10.9 / 11.1 / 10.9 | 10.9–11.1 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Rstest, happy-dom, mock, isolate: false | 11.7 / 11.7 / 11.7 | 11.7–11.7 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `bun test`, happy-dom, nomock, isolate: false | 1.9 / 1.9 / 1.8 | 1.8–1.9 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `bun test`, happy-dom, mock, isolate: false | 2.3 / 2.2 / 2.2 | 2.2–2.3 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| `node --test`, happy-dom, nomock, isolate: false | 14.4 / 14.8 / 15.3 | 14.4–15.3 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, browser, mock, request interception (import maps disabled) | 86.6 / 88.4 / 87.3 | 86.6–88.4 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, browser, mock, request interception, HTTP cache kept | 85.8 / 88.5 / 86.5 | 85.8–88.5 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, browser, mixed | 23.5 / 24.1 / 23.7 | 23.5–24.1 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, browser, mixed, request interception (import maps disabled) | 82.1 / 83.5 / 82.8 | 82.1–83.5 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, happy-dom, nomock, warm Node compile cache | 67.8 / 68.5 / 65.8 | 65.8–68.5 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, happy-dom, mock, warm Node compile cache | 68.7 / 69.5 / 67.4 | 67.4–69.5 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, happy-dom, nomock, empty Node compile cache per run | 67.6 / 69.3 / 68.0 | 67.6–69.3 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vitest, happy-dom, mock, empty Node compile cache per run | 67.8 / 70.4 / 68.1 | 67.8–70.4 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), happy-dom, nomock, warm Node compile cache | 67.5 / 68.7 / 66.3 | 66.3–68.7 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), happy-dom, mock, warm Node compile cache | 67.9 / 69.8 / 67.9 | 67.9–69.8 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), happy-dom, nomock, empty Node compile cache per run | 67.8 / 67.8 / 67.1 | 67.1–67.8 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |
| Vite+ (`vp test`), happy-dom, mock, empty Node compile cache per run | 68.5 / 68.6 / 67.3 | 67.3–68.6 | 3/3 | 0 / 0 / 0 | 0 / 0 / 0 |

</details>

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
