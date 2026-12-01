// Qualify each supported runner/environment/isolation combination before the long benchmark.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseTestCounts, runEnvironment } from "./protocol.ts";
import { summarizeProfileDir } from "./profile.ts";
import { ENVS, invocation, RUNNERS, SUPPORT, supports, type Invocation } from "./runners.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const OUT = join(ROOT, "results/smoke");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const fixture = JSON.parse(readFileSync(join(ROOT, "fixture/summary.json"), "utf8"));
const expected = fixture.args.FILES_PER_FEATURE * fixture.args.TESTS_PER_FILE;
const runs: object[] = [];

function run(
  inv: Invocation,
  label: string,
  variables: Record<string, string> = {},
  expectedCount = expected,
) {
  const { argv, env } = invocation(inv);
  const requested: Record<string, string> = {
    ...env,
    ...variables,
    FORCE_COLOR: "0",
    NO_COLOR: "1",
  };
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd: ROOT,
    env: runEnvironment(requested),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 180_000,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  writeFileSync(join(OUT, `${label}.log`), output);
  const counts = parseTestCounts(output, inv.runner);
  runs.push({
    label,
    argv,
    variables: { ...env, ...variables },
    unsetVariables: requested.NODE_COMPILE_CACHE ? ["NODE_DISABLE_COMPILE_CACHE"] : [],
    exitCode: result.status,
    ...counts,
    expected: expectedCount,
  });
  writeFileSync(join(OUT, "runs.json"), JSON.stringify(runs, null, 2) + "\n");
  if (result.status !== 0 || counts.passed !== expectedCount || counts.failed !== 0)
    process.stderr.write(output);
  assert.ifError(result.error);
  assert.equal(result.status, 0, label);
  assert.deepEqual(counts, { passed: expectedCount, failed: 0 }, label);
  console.log(`${label}: ${counts.passed}/${expectedCount} passed`);
}

// Verify the actual test worker's Node version, including native CLI launchers such as Vite+.
const probeDir = join(ROOT, "fixture/tests/nomock/__runtime-probe__");
mkdirSync(probeDir, { recursive: true });
writeFileSync(
  join(probeDir, "runtime.test.ts"),
  `import { expect, host, it } from "#host";\nit("uses the shared Node runtime", () => expect(process.version).toBe(${JSON.stringify(process.version)}));\n`,
);
try {
  for (const runner of ["vitest", "vp", "rstest", "jest", "node", "uf"] as const) {
    run(
      {
        runner,
        env: "happy-dom",
        isolate: true,
        suite: "nomock",
        workers: 3,
        subset: "__runtime-probe__/",
      },
      `${runner}-runtime`,
      {},
      1,
    );
  }
} finally {
  rmSync(probeDir, { recursive: true, force: true });
}

for (const runner of RUNNERS)
  for (const env of ENVS)
    for (const isolate of SUPPORT[runner].isolate) {
      for (const suite of ["nomock", "mock"] as const) {
        if (supports(runner, env, suite, isolate))
          run(
            { runner, env, isolate, suite, workers: 3, subset: "feature-00/" },
            `${runner}-${env}-${suite}-${isolate}`,
          );
      }
    }
for (const runner of ["vitest", "vp"] as const) {
  const dir = join(OUT, `profile-${runner}`);
  run(
    { runner, env: "browser", isolate: true, suite: "mock", workers: 3, subset: "feature-00/" },
    `${runner}-profile`,
    { REPRO_PROF_DIR: dir },
  );
  const profile = summarizeProfileDir(dir);
  assert.ok(profile, `${runner}: profiling produced no summary`);
  assert.equal(
    profile.files,
    fixture.args.FILES_PER_FEATURE,
    `${runner}: browser import profiling`,
  );
  assert.ok(profile.mocking && profile.mocking.importMaps > 0, `${runner}: import-map profiling`);
  assert.equal(
    profile.routes.registers,
    0,
    `${runner}: default import maps should not register routes`,
  );
  const routeDir = join(OUT, `profile-routes-${runner}`);
  run(
    { runner, env: "browser", isolate: true, suite: "mock", workers: 3, subset: "feature-00/" },
    `${runner}-profile-routes`,
    { REPRO_PROF_DIR: routeDir, REPRO_IMPORT_MAP_MOCKS: "false" },
  );
  const routed = summarizeProfileDir(routeDir);
  assert.ok(routed && routed.routes.registers > 0, `${runner}: provider profiling`);
  assert.ok(routed.mocking && routed.mocking.providerRoutes > 0, `${runner}: transport profiling`);
  assert.equal(routed.mocking.importMaps, 0, `${runner}: disabled import maps`);
  run(
    { runner, env: "happy-dom", isolate: true, suite: "mock", workers: 3, subset: "feature-00/" },
    `${runner}-compile-cache`,
    { NODE_COMPILE_CACHE: join(OUT, "compile-cache", runner) },
  );
  assert.ok(
    readdirSync(join(OUT, "compile-cache", runner), { recursive: true, withFileTypes: true }).some(
      (entry) => entry.isFile(),
    ),
    `${runner}: native compile cache wrote no files`,
  );
}
const experiments: Record<string, string>[] = [
  { REPRO_IMPORT_MAP_MOCKS: "false", REPRO_EXP_KEEP_CACHE: "1" },
];
for (const variables of experiments) {
  run(
    {
      runner: "vitest",
      env: "browser",
      isolate: true,
      suite: "mock",
      workers: 3,
      subset: "feature-00/",
    },
    `vitest-${Object.keys(variables).join("+")}`,
    variables,
  );
}
