// Config for `vp test` (Vite+): the same settings as vitest.config.ts, through Vite+'s entry points.
// It also defines the `vpr` tasks: `vpr <runner>:<env>:<suite>` (e.g. `vpr vitest:browser:mock`) and
// `vpr <runner>:<env>` (its no-mock and mock suites), the exact commands the benchmark runs
// (scripts/runners.ts). REPRO_ISOLATE=false switches isolation off where a runner has the switch.
import { defineConfig } from "vite-plus";
import { playwright } from "vite-plus/test/browser-playwright";
import { hostPlugin } from "./host/vitest/plugin.ts";
import { tasks } from "./scripts/runners.ts";

// REPRO_ENV=happy-dom runs the suite in Node with happy-dom instead of a real browser.
const browser = process.env.REPRO_ENV !== "happy-dom";

export default defineConfig({
  cacheDir: "node_modules/.cache/repro/vp/vite",
  run: { tasks: tasks() },
  // results/ is written by the benchmark, fixture/ by the generator
  fmt: { ignorePatterns: ["results/**", "fixture/**"] },
  plugins: [hostPlugin()],
  test: {
    fsModuleCachePath: "node_modules/.cache/repro/vp/modules",
    include: ["fixture/tests/**/*.test.ts"],
    // REPRO_ISOLATE=false: browser mode runs the files of a worker in the same iframe,
    // happy-dom keeps one module graph per worker.
    isolate: process.env.REPRO_ISOLATE !== "false",
    ...(browser
      ? {
          browser: {
            enabled: true,
            headless: true,
            ...(process.env.REPRO_IMPORT_MAP_MOCKS === undefined
              ? {}
              : { importMapMocks: process.env.REPRO_IMPORT_MAP_MOCKS === "true" }),
            provider: playwright(),
            instances: [{ browser: "chromium" }],
          },
        }
      : { environment: "happy-dom" }),
  },
});
