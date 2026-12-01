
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
