import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import { hostPlugin } from "./host/vitest/plugin.ts";

// REPRO_ENV=happy-dom runs the suite in Node with happy-dom instead of a real browser.
const browser = process.env.REPRO_ENV !== "happy-dom";

export default defineConfig({
  // Keep another runner's Vite/transform cache from replacing this one's warm state.
  cacheDir: "node_modules/.cache/repro/vitest/vite",
  plugins: [hostPlugin()],
  test: {
    fsModuleCachePath: "node_modules/.cache/repro/vitest/modules",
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
