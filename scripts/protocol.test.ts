import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseTestCounts, roundOrder, runEnvironment, type OrderedCase } from "./protocol.ts";

test("explicit compile-cache runs write native bytecode even when the parent disables caching", () => {
  const dir = mkdtempSync(join(os.tmpdir(), "runner-cache-"));
  try {
    writeFileSync(join(dir, "dependency.mjs"), "export default 42;\n");
    writeFileSync(
      join(dir, "probe.mjs"),
      'import value from "./dependency.mjs"; import { getCompileCacheDir } from "node:module"; console.log(JSON.stringify({ value, cache: getCompileCacheDir(), disabled: Object.hasOwn(process.env, "NODE_DISABLE_COMPILE_CACHE") }));\n',
    );
    for (const disabled of ["", "1"]) {
      const cache = join(dir, disabled === "" ? "empty-disable" : "one-disable");
      const result = JSON.parse(
        execFileSync(process.execPath, [join(dir, "probe.mjs")], {
          encoding: "utf8",
          env: runEnvironment(
            { NODE_COMPILE_CACHE: cache },
            { ...process.env, NODE_DISABLE_COMPILE_CACHE: disabled },
          ),
        }),
      );
      assert.equal(result.value, 42);
      assert.equal(result.disabled, false);
      assert.ok(result.cache);
      assert.ok(
        readdirSync(cache, { recursive: true, withFileTypes: true }).some((entry) =>
          entry.isFile(),
        ),
      );
    }
    assert.equal(
      runEnvironment({}, { NODE_DISABLE_COMPILE_CACHE: "1" }).NODE_DISABLE_COMPILE_CACHE,
      "1",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function reportingFixture() {
  const cases = ["vitest", "rstest"].flatMap((runner) =>
    ["nomock", "mock"].map((suite) => ({
      id: `happy-dom/${runner}/${suite}/isolate=true`,
      runner,
      suite,
      env: "happy-dom",
      isolate: true,
      vars: {},
    })),
  );
  return {
    complete: true,
    environment: {
      date: "2026-12-01",
      machine: "fixture",
      os: "fixture",
      pinned: false,
      node: "fixture",
      workers: 1,
      rounds: 3,
      versions: {},
      fixture: { testCasesPerSuite: 10, testFilesPerSuite: 1, mockCallsInMockSuite: 3 },
    },
    cases,
    runs: cases.flatMap((c) =>
      [1, 2, 3].map((round) => {
        const failed = c.runner === "rstest" && c.suite === "nomock" && round === 2 ? 1 : 0;
        return {
          case: c.id,
          round,
          wallSec:
            c.runner === "rstest"
              ? c.suite === "mock"
                ? 3
                : 1
              : (c.suite === "nomock" ? [10, 20, 100] : [20, 100, 101])[round - 1],
          exitCode: failed ? 1 : 0,
          passed: 10 - failed,
          failed,
          mockMisses: 0,
          cpuSec: { total: 1, browser: 0 },
        };
      }),
    ),
  };
}

function renderFixture(result: unknown): string {
  const dir = mkdtempSync(join(os.tmpdir(), "runner-report-"));
  try {
    const file = join(dir, "runs.json");
    writeFileSync(file, JSON.stringify(result));
    return execFileSync(
      process.execPath,
      [new URL("./bench.ts", import.meta.url).pathname, "--render", file],
      { encoding: "utf8" },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the report uses paired ratios and never highlights a failing case as fastest", () => {
  const output = renderFixture(reportingFixture());
  assert.match(output, /Vitest \| \*\*20\.0 s\*\* \| 100\.0 s \(×2\.00\)/);
  assert.match(output, /Rstest \| 1\.0 s ⚠/);
  assert.doesNotMatch(output, /\*\*1\.0 s/);
  assert.match(output, /Every sample, spread and correctness/);
});

test("timed-out runs keep their raw sample and are excluded from timing medians", () => {
  const fixture = reportingFixture();
  const output = renderFixture({
    ...fixture,
    runs: fixture.runs.map((r, i) =>
      i === 0 ? { ...r, wallSec: 0.01, exitCode: null, timedOut: true } : r,
    ),
  });
  assert.match(output, /Vitest \| 60\.0 s ⚠/);
  assert.match(output, /0\.0 ⚠ \/ 20\.0 \/ 100\.0 \| 20\.0–100\.0/);
  assert.match(output, /incomplete \/ 0 \/ 0/);
});

test("reporter summaries preserve failing assertion counts rather than counting files", () => {
  for (const [runner, output] of [
    ["vitest", "Test Files 1 failed | 499 passed\nTests 2 failed | 4998 passed (5000)"],
    ["jest", "Test Suites: 1 failed, 499 passed\nTests: 2 failed, 4998 passed, 5000 total"],
    ["bun", "4998 pass\n2 fail"],
    ["node", "ℹ pass 4998\nℹ fail 2"],
    ["uf", "passed 4998\nfailed 2"],
    ["deno", "FAILED | 499 passed (5497 steps) | 1 failed (3 steps)"],
  ])
    assert.deepEqual(parseTestCounts(output, runner), { passed: 4998, failed: 2 });
  assert.deepEqual(parseTestCounts("ok | 500 passed (5500 steps) | 0 failed", "deno"), {
    passed: 5000,
    failed: 0,
  });
  assert.deepEqual(parseTestCounts("No test files found", "vitest"), {
    passed: undefined,
    failed: 0,
  });
});

const cases: OrderedCase[] = ["vitest", "vp", "rstest", "jest", "node", "bun"].flatMap((runner) =>
  ["nomock", "mock"].map((suite) => ({
    id: `${runner}/${suite}`,
    runner,
    env: "happy-dom",
    suite,
    isolate: true,
  })),
);

test("every round measures each case once and keeps mock comparisons adjacent", () => {
  for (let round = 1; round <= 3; round++) {
    const order = roundOrder(cases, round, 3, 42);
    assert.deepEqual(order.map((c) => c.id).sort(), cases.map((c) => c.id).sort());
    for (let i = 0; i < order.length; i += 2) {
      assert.equal(order[i].runner, order[i + 1].runner);
      assert.deepEqual(
        [order[i].suite, order[i + 1].suite],
        round % 2 ? ["nomock", "mock"] : ["mock", "nomock"],
      );
    }
  }
});

test("the seed reproduces the schedule, and rounds move every pair to a new position", () => {
  assert.deepEqual(roundOrder(cases, 1, 3, 42), roundOrder(cases, 1, 3, 42));
  assert.notDeepEqual(roundOrder(cases, 1, 3, 42), roundOrder(cases, 1, 3, 43));
  for (const c of cases) {
    const positions = [1, 2, 3].map((round) =>
      Math.floor(roundOrder(cases, round, 3, 42).findIndex((x) => x.id === c.id) / 2),
    );
    assert.equal(new Set(positions).size, 3);
  }
});

test("browser, isolation and experiments remain distinct comparison groups", () => {
  const variants = [
    ...cases,
    ...cases.map((c) => ({ ...c, id: `browser/${c.id}`, env: "browser" })),
    ...cases.map((c) => ({ ...c, id: `shared/${c.id}`, isolate: false })),
    ...cases.map((c) => ({ ...c, id: `cached/${c.id}`, experiment: "compile-cache" })),
  ];
  const order = roundOrder(variants, 2, 3, 42);
  for (let i = 0; i < order.length; i += 2) {
    assert.equal(order[i].env, order[i + 1].env);
    assert.equal(order[i].isolate, order[i + 1].isolate);
    assert.equal(order[i].experiment, order[i + 1].experiment);
  }
});
