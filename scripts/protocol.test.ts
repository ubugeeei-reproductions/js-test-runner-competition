import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTestCounts, roundOrder, type OrderedCase } from "./protocol.ts";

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
