#!/usr/bin/env node
// Runs every runner on both suites and prints comparison tables.
//
//   node scripts/bench.ts                      every runner × env × nomock / mock × isolate on / off
//   node scripts/bench.ts --repeat 3           more rounds (the median is reported)
//   node scripts/bench.ts --experiments        + Vitest with the experimental patches (see patches/)
//   node scripts/bench.ts --profile            + per-file request / route / event-loop stats (Vitest, vp)
//   node scripts/bench.ts --cpu-prof           + a V8 CPU profile of the runner's Node process
//   node scripts/bench.ts --runners vitest,rstest --envs browser --suites mock --isolate true
//
// Every runner gets the same number of parallel workers (`--workers`, default min(12, CPUs - 1),
// which is Vitest's and Rstest's own browser-mode default).
//
// Results go to results/<out>/ (runs.json, summary.md, logs/). `--readme <section>` also writes the
// summary into README.md between the `<!-- <section>:start -->` / `<!-- <section>:end -->` markers (CI).
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { summarizeCpuProfile, type CpuProfileSummary } from "./cpuprofile.ts";
import { summarizeProfileDir, type ProfileSummary } from "./profile.ts";
import {
  defaultWorkers,
  chromiumHeadlessShell,
  invocation,
  LABEL,
  SUPPORT,
  supports,
  type Env,
  type Runner,
  type Suite,
} from "./runners.ts";
import { UF_VERSION } from "./uf.ts";
import { parseTestCounts, roundOrder, runEnvironment } from "./protocol.ts";

const cpus = os.availableParallelism();
const { values: args } = parseArgs({
  options: {
    runners: { type: "string", default: "vitest,vp,rstest,jest,bun,node,deno,uf" },
    envs: { type: "string", default: "browser,happy-dom" },
    suites: { type: "string", default: "nomock,mock" },
    isolate: { type: "string", default: "true,false" },
    workers: { type: "string", default: String(defaultWorkers()) },
    repeat: { type: "string", default: "1" },
    seed: { type: "string", default: "42" },
    experiments: { type: "boolean", default: false },
    profile: { type: "boolean", default: false },
    "cpu-prof": { type: "boolean", default: false },
    readme: { type: "string" },
    "readme-file": { type: "string", default: "README.md" },
    /** Re-render an existing results/<out>/runs.json (and its logs) instead of running anything. */
    render: { type: "string" },
    out: { type: "string", default: "local" },
    "timeout-min": { type: "string", default: "30" },
  },
});
const WORKERS = Number(args.workers);

interface Case {
  id: string;
  runner: Runner;
  env: Env;
  suite: Suite;
  isolate: boolean;
  /** Experimental patch switches (see patches/). */
  experiment?: string;
  /** A sub-directory of the suite, e.g. "feature-00/"; the whole suite by default. */
  subset?: string;
  vars: Record<string, string>;
}

interface Run {
  case: string;
  round: number;
  wallSec: number;
  exitCode: number | null;
  timedOut?: boolean;
  expectedTests?: number;
  command?: string[];
  variables?: Record<string, string>;
  unsetVariables?: string[];
  passed?: number;
  failed?: number;
  /** Failed tests that got the real app context although it was mocked ("Guest", not "Test User"). */
  mockMisses?: number;
  /**
   * CPU time (user + sys) of the whole run and the part of it Chromium used. The total is the
   * larger of `time -p` (exact, but it only counts child processes that were waited for) and the
   * process tree sampled with `ps` twice a second (which misses processes shorter than that).
   */
  cpuSec: { total: number; browser: number };
  /** The Chromium executable(s) the run launched (browser runs). */
  browserExecutables?: string[];
  profile?: ProfileSummary;
  cpuProfile?: CpuProfileSummary;
}

const ROOT = new URL("..", import.meta.url).pathname;
const BIN = join(ROOT, "node_modules/.bin");
const OUT = join(ROOT, "results", args.out);
const warmupRuns: Run[] = [];
const list = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------
const caseId = (c: Pick<Case, "runner" | "env" | "suite" | "isolate" | "experiment">) =>
  `${c.env}/${c.runner}/${c.suite}/isolate=${c.isolate}${c.experiment ? `/${c.experiment}` : ""}`;
const cases: Case[] = [];
for (const env of list(args.envs) as Env[]) {
  for (const isolate of list(args.isolate).map((x) => x !== "false")) {
    for (const runner of list(args.runners) as Runner[]) {
      for (const suite of list(args.suites) as Suite[]) {
        if (!supports(runner, env, suite, isolate)) continue;
        const c = { runner, env, suite, isolate };
        cases.push({ ...c, id: caseId(c), vars: {} });
      }
    }
  }
}
// Extra cases: browser patches and the mixed suite, plus a warm Node compile cache in happy-dom.
// #11083 is included in Vitest 5.1.2, so it is part of the baseline now.
const EXPERIMENTS: Record<string, { label: string; vars: Record<string, string> }> = {
  "parallel-imports": {
    label: "parallel hoisted imports",
    vars: { REPRO_EXP_PARALLEL_IMPORTS: "1" },
  },
  "keep-cache": {
    label: "request interception, HTTP cache kept",
    vars: { REPRO_IMPORT_MAP_MOCKS: "false", REPRO_EXP_KEEP_CACHE: "1" },
  },
  "route-mocks": {
    label: "request interception (import maps disabled)",
    vars: { REPRO_IMPORT_MAP_MOCKS: "false" },
  },
  "parallel-imports+keep-cache": {
    label: "both",
    vars: { REPRO_EXP_PARALLEL_IMPORTS: "1", REPRO_EXP_KEEP_CACHE: "1" },
  },
  // Retained only for rendering historical results.
  pr11083: { label: "with #11083 (backport to 5.0.3)", vars: { REPRO_EXP_PR11083: "1" } },
  "compile-cache": { label: "warm Node compile cache", vars: {} },
  "compile-cache-cold": { label: "empty Node compile cache per run", vars: {} },
};
if (args.experiments) {
  const extra: Array<[Suite, string | undefined]> = [
    ["mock", "route-mocks"],
    ["mock", "keep-cache"],
    ["mixed", undefined],
    ["mixed", "route-mocks"],
  ];
  if (
    list(args.runners).includes("vitest") &&
    list(args.envs).includes("browser") &&
    list(args.isolate).includes("true")
  ) {
    for (const [suite, experiment] of extra) {
      const c = { runner: "vitest", env: "browser", suite, isolate: true, experiment } as const;
      cases.push({ ...c, id: caseId(c), vars: experiment ? EXPERIMENTS[experiment].vars : {} });
    }
  }
  // #12135 is not in 5.1.2. Measure its supported opt-in, NODE_COMPILE_CACHE, separately from
  // runner defaults. Give Vitest and Vite+ independent directories, warmed before any timing.
  for (const runner of ["vitest", "vp"] as const) {
    if (!list(args.runners).includes(runner) || !list(args.envs).includes("happy-dom")) continue;
    if (!list(args.isolate).includes("true")) continue;
    for (const experiment of ["compile-cache", "compile-cache-cold"] as const) {
      for (const suite of ["nomock", "mock"] as const) {
        if (!list(args.suites).includes(suite)) continue;
        const c = {
          runner,
          env: "happy-dom",
          suite,
          isolate: true,
          experiment,
        } as const;
        cases.push({
          ...c,
          id: caseId(c),
          vars: {
            NODE_COMPILE_CACHE: join(OUT, "compile-cache", experiment, runner),
          },
        });
      }
    }
  }
}

// Inside `nix develop` these come from flake.nix; elsewhere from PATH (uf: a downloaded release).
const BUN = process.env.REPRO_BUN ?? "bun";
const DENO = process.env.REPRO_DENO ?? "deno";
const TIME = process.env.REPRO_TIME ?? "/usr/bin/time";
/** scripts/runners.ts's invocation, with commands resolved and the benchmark's own variables. */
function resolveCommand(
  c: Case,
  extraNodeOptions: string,
): { argv: string[]; env: Record<string, string> } {
  const inv = invocation({ ...c, workers: WORKERS });
  const [cmd, ...rest] = inv.argv;
  const resolved =
    cmd === "node"
      ? process.execPath
      : cmd === "bun"
        ? BUN
        : cmd === "deno"
          ? DENO
          : existsSync(join(BIN, cmd))
            ? join(BIN, cmd)
            : cmd;
  const env: Record<string, string> = { ...inv.env, ...c.vars, FORCE_COLOR: "0", NO_COLOR: "1" };
  // Playwright logs the executable it launches; recorded to show every runner used the same Chromium.
  if (c.env === "browser") env.DEBUG = [process.env.DEBUG, "pw:browser"].filter(Boolean).join(",");
  const nodeOptions = [process.env.NODE_OPTIONS, extraNodeOptions].filter(Boolean).join(" ");
  if (nodeOptions) env.NODE_OPTIONS = nodeOptions;
  return { argv: [resolved, ...rest], env };
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
/** Version of `name` as a direct dependency of the repo, or as a dependency of package `from`. */
function pkgVersion(name: string, from?: string): string {
  try {
    // pnpm: a package's own dependencies are its siblings in node_modules/.pnpm/<pkg>/node_modules
    const dir = from
      ? join(dirname(realpathSync(join(ROOT, "node_modules", from))), name)
      : join(ROOT, "node_modules", name);
    return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
  } catch {
    return "?";
  }
}
function binVersion(bin: string, re: RegExp): string {
  try {
    return execFileSync(bin, ["--version"], { encoding: "utf8" }).match(re)?.[1] ?? "?";
  } catch {
    return "not installed";
  }
}
function vitePlusCore(): string {
  try {
    const dir = dirname(realpathSync(join(ROOT, "node_modules/vite-plus")));
    const core = JSON.parse(readFileSync(join(dir, "vite/package.json"), "utf8"));
    return `${core.version} (Vite ${core.bundledVersions?.vite ?? "?"})`;
  } catch {
    return "?";
  }
}
function chromiumVersion(): string {
  try {
    const dir = join(
      dirname(realpathSync(join(ROOT, "node_modules/playwright"))),
      "playwright-core",
    );
    const browsers: Array<{ name: string; browserVersion?: string }> = JSON.parse(
      readFileSync(join(dir, "browsers.json"), "utf8"),
    ).browsers;
    return browsers.find((b) => b.name === "chromium-headless-shell")?.browserVersion ?? "?";
  } catch {
    return "?";
  }
}
const environment = {
  date: new Date().toISOString(),
  machine:
    process.env.REPRO_MACHINE ??
    `${os.cpus()[0]?.model ?? "?"}, ${cpus} logical CPUs, ${Math.round(os.totalmem() / 2 ** 30)} GiB RAM`,
  os: `${os.type()} ${os.release()} (${os.arch()})`,
  /** Whether the toolchain came from flake.nix (`nix develop`). */
  pinned: process.env.REPRO_ENVIRONMENT === "nix",
  node: process.version,
  workers: WORKERS,
  rounds: Number(args.repeat),
  seed: Number(args.seed),
  sourceCommit:
    process.env.GITHUB_SHA ??
    execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  workflowRun: process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : null,
  fixtureSha256: fixtureHash(),
  nodeCompileCache: process.env.NODE_COMPILE_CACHE ?? null,
  nodeDisableCompileCache: process.env.NODE_DISABLE_COMPILE_CACHE ?? null,
  versions: {
    vitest: pkgVersion("vitest"),
    "@vitest/browser-playwright": pkgVersion("@vitest/browser-playwright"),
    vite: pkgVersion("vite"),
    "vite-plus": pkgVersion("vite-plus"),
    "vite-plus's vitest": pkgVersion("vitest", "vite-plus"),
    "vite-plus's browser provider": pkgVersion("@vitest/browser-playwright", "vite-plus"),
    "vite-plus's core": vitePlusCore(),
    "@rstest/core": pkgVersion("@rstest/core"),
    jest: pkgVersion("jest"),
    bun: binVersion(BUN, /(\d+\.\d+\.\d+)/),
    deno: binVersion(DENO, /deno (\S+)/),
    uf: process.env.REPRO_UF ? binVersion(process.env.REPRO_UF, /uf (\S+)/) : UF_VERSION,
    playwright: pkgVersion("playwright"),
    "chromium (headless shell)": chromiumVersion(),
    "happy-dom": pkgVersion("happy-dom"),
  },
  fixture: JSON.parse(readFileSync(join(ROOT, "fixture/summary.json"), "utf8")) as {
    sourceModules: number;
    testFilesPerSuite: number;
    testCasesPerSuite: number;
    mockCallsInMockSuite: number;
  },
  loadAvgAtStart: os.loadavg().map((x) => +x.toFixed(2)),
};

function fixtureHash(): string {
  const hash = createHash("sha256");
  for (const dir of ["src", "tests"]) {
    const base = join(ROOT, "fixture", dir);
    for (const entry of readdirSync(base, { recursive: true })
      .filter((name) => String(name).endsWith(".ts"))
      .map(String)
      .sort()) {
      hash.update(`${dir}/${entry}\0`);
      hash.update(readFileSync(join(base, entry)));
      hash.update("\0");
    }
  }
  return hash.digest("hex");
}

// ---------------------------------------------------------------------------
// CPU sampling: cumulative CPU time of the run's process tree, sampled once a second.
// ---------------------------------------------------------------------------
function parseCpuTime(s: string): number {
  // ps "time" format: [[dd-]hh:]mm:ss[.ss]
  let days = 0;
  if (s.includes("-")) {
    const [d, rest] = s.split("-");
    days = Number(d);
    s = rest;
  }
  return days * 86400 + s.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
}
type Sample = Map<number, { browser: boolean; cpu: number; exe?: string }>;
function sampleTree(root: number, seen: Sample): void {
  let out: string;
  try {
    out = execFileSync("ps", ["-axo", "pid=,ppid=,time=,args="], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return;
  }
  const children = new Map<number, number[]>();
  const procs = new Map<number, { cpu: number; cmd: string }>();
  for (const line of out.split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/);
    if (!m) continue;
    procs.set(Number(m[1]), { cpu: parseCpuTime(m[3]), cmd: m[4] });
    const siblings = children.get(Number(m[2])) ?? [];
    siblings.push(Number(m[1]));
    children.set(Number(m[2]), siblings);
  }
  const stack = [root];
  while (stack.length) {
    const pid = stack.pop()!;
    const p = procs.get(pid);
    if (p) {
      const browser = /chrom|headless_shell/i.test(p.cmd);
      // the browser's main process: the executable, without a `--type=` (renderer, gpu, …)
      const first = p.cmd.split(" ")[0];
      const exe =
        browser && !p.cmd.includes("--type=") && first.startsWith("/") ? first : undefined;
      seen.set(pid, { browser, cpu: Math.max(p.cpu, seen.get(pid)?.cpu ?? 0), exe });
    }
    stack.push(...(children.get(pid) ?? []));
  }
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------
function runOnce(
  c: Case,
  round: number,
  logFile: string,
  extra: { vars?: Record<string, string>; nodeOptions?: string } = {},
): Promise<Run> {
  const { argv, env: vars } = resolveCommand(c, extra.nodeOptions ?? "");
  if (c.experiment === "compile-cache-cold")
    rmSync(vars.NODE_COMPILE_CACHE, { recursive: true, force: true });
  const requested: Record<string, string> = { ...vars, ...extra.vars };
  const env = runEnvironment(requested);
  const start = performance.now();
  const child = spawn(TIME, ["-p", ...argv], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const seen: Sample = new Map();
  const sampler = setInterval(() => sampleTree(child.pid!, seen), 500);
  let timedOut = false;
  const timeout = setTimeout(
    () => {
      timedOut = true;
      // Kill the whole process group so a timed-out browser or worker cannot affect later cases.
      try {
        process.platform === "win32" ? child.kill("SIGKILL") : process.kill(-child.pid!, "SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    },
    Number(args["timeout-min"]) * 60_000,
  );
  return new Promise((resolve) => {
    child.on("close", (code) => {
      const wallSec = (performance.now() - start) / 1000;
      clearInterval(sampler);
      clearTimeout(timeout);
      writeFileSync(logFile, output);
      let browser = 0;
      let sampled = 0;
      for (const p of seen.values()) {
        sampled += p.cpu;
        if (p.browser) browser += p.cpu;
      }
      const last = (re: RegExp) => Number([...output.matchAll(re)].at(-1)?.[1] ?? NaN);
      const timed = last(/^user\s+([\d.]+)$/gm) + last(/^sys\s+([\d.]+)$/gm);
      const total = Math.max(Number.isFinite(timed) ? timed : 0, sampled);
      resolve({
        case: c.id,
        round,
        wallSec: +wallSec.toFixed(2),
        exitCode: code,
        timedOut,
        expectedTests: c.subset
          ? readdirSync(join(ROOT, "fixture/tests", c.suite, c.subset)).filter((name) =>
              name.endsWith(".test.ts"),
            ).length *
            (environment.fixture.testCasesPerSuite / environment.fixture.testFilesPerSuite)
          : environment.fixture.testCasesPerSuite,
        command: argv,
        variables: { ...vars, ...extra.vars },
        unsetVariables: requested.NODE_COMPILE_CACHE ? ["NODE_DISABLE_COMPILE_CACHE"] : [],
        ...parseTestCounts(output, c.runner),
        cpuSec: { total: +total.toFixed(1), browser: +Math.min(browser, total).toFixed(1) },
        mockMisses: countMockMisses(output),
        browserExecutables:
          c.env === "browser"
            ? [
                ...new Set([
                  ...[...output.matchAll(/<launching> (\S+)/g)].map((m) => m[1]),
                  ...[...seen.values()].flatMap((p) => (p.exe ? [p.exe] : [])),
                ]),
              ]
            : undefined,
      });
    });
  });
}

/**
 * Failed tests that got the real app context although it was mocked: the last test of every file
 * expects "Test User" (the mock) and sees "Guest" (the real module). Counted from the failure
 * report lines only; CI annotations repeat them on lines of their own.
 */
function countMockMisses(output: string): number {
  return Math.max(
    output.match(/^\s*AssertionError: expected 'Guest' to be 'Test User'/gm)?.length ?? 0,
    output.match(/^\s*Expected:\s*"Test User"\s*\n\s*Received:\s*"Guest"/gm)?.length ?? 0,
  );
}

let expectedTests = environment.fixture.testCasesPerSuite;
/** Every test passed. */
const ok = (r: Run) =>
  !r.timedOut && r.exitCode === 0 && r.passed === (r.expectedTests ?? expectedTests);
/** Every test ran (some may have failed): the time counts, the failures are reported. */
const completed = (r: Run) =>
  !r.timedOut &&
  r.exitCode !== null &&
  r.passed !== undefined &&
  r.passed + (r.failed ?? 0) === (r.expectedTests ?? expectedTests);

async function main(): Promise<void> {
  if (!existsSync(join(ROOT, "fixture/summary.json"))) {
    console.log("fixture/ is missing, generating it first");
    execFileSync(
      process.execPath,
      ["--disable-warning=ExperimentalWarning", join(ROOT, "scripts/generate.ts")],
      { stdio: "inherit" },
    );
  }
  if (cases.some((c) => c.env === "browser") && !existsSync(chromiumHeadlessShell())) {
    execFileSync(join(BIN, "playwright"), ["install", "chromium-headless-shell"], {
      stdio: "inherit",
    });
  }
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(join(OUT, "logs"), { recursive: true });

  console.log(
    `machine: ${environment.machine}; load average ${environment.loadAvgAtStart.join(" / ")}; ${WORKERS} workers per runner`,
  );
  if (!environment.pinned) {
    console.warn(
      "note: not running inside `nix develop`; the toolchain is whatever this machine has",
    );
  }
  if (environment.loadAvgAtStart[0] > cpus / 2) {
    console.warn("warning: the machine is busy; wall-clock numbers will be inflated");
  }
  console.log(
    `versions: ${Object.entries(environment.versions)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")}`,
  );

  // Warm-up (not measured). Without a browser every suite runs once, because Jest and Deno keep
  // compiled files on disk and the first measured suite would otherwise warm them for the next.
  // With a browser one feature folder is enough: the runners keep transforms in memory, and it
  // fills Vite's dependency optimizer cache (and downloads uf if needed).
  const warmups = new Map(cases.map((c) => [`${c.env}/${c.runner}`, c]));
  for (const [key, c] of warmups) {
    const isolate = SUPPORT[c.runner].isolate[0];
    const suites = [
      ...new Set(cases.filter((x) => x.runner === c.runner && x.env === c.env).map((x) => x.suite)),
    ];
    const plan: Suite[] =
      c.env === "browser" ? [suites.includes("mock") ? "mock" : "nomock"] : suites;
    for (const suite of plan) {
      process.stdout.write(`warm-up ${key} ${suite} … `);
      const warm: Case = {
        ...c,
        id: `${key}/${suite}/warm-up`,
        suite,
        isolate,
        experiment: undefined,
        vars: {},
        subset: c.env === "browser" ? "feature-00/" : undefined,
      };
      const log = join(OUT, "logs", `${key.replace("/", "_")}-${suite}-warmup.log`);
      const r = await runOnce(warm, 0, log);
      warmupRuns.push(r);
      writeFileSync(
        join(OUT, "warmups.json"),
        JSON.stringify({ environment, runs: warmupRuns }, null, 1) + "\n",
      );
      if (!ok(r)) throw new Error(`Warm-up failed: ${log}`);
      console.log(`${r.wallSec}s (exit ${r.exitCode})`);
    }
  }

  for (const c of cases.filter((c) => c.experiment === "compile-cache")) {
    process.stdout.write(`warm-up ${c.id} … `);
    const log = join(OUT, "logs", `${c.id.replace(/[/:=+]/g, "_")}-warmup.log`);
    const r = await runOnce(c, 0, log);
    warmupRuns.push(r);
    writeFileSync(
      join(OUT, "warmups.json"),
      JSON.stringify({ environment, runs: warmupRuns }, null, 1) + "\n",
    );
    if (!ok(r)) throw new Error(`Compile-cache warm-up failed: ${log}`);
    if (
      !existsSync(c.vars.NODE_COMPILE_CACHE) ||
      !readdirSync(c.vars.NODE_COMPILE_CACHE, { recursive: true, withFileTypes: true }).some(
        (entry) => entry.isFile(),
      )
    ) {
      throw new Error(`Compile-cache warm-up wrote no cache files: ${log}`);
    }
    console.log(`${r.wallSec}s (exit ${r.exitCode})`);
  }

  const runs: Run[] = [];
  const rounds = Number(args.repeat);
  for (let round = 1; round <= rounds; round++) {
    // Rotate the order each round so no case always runs first / last.
    const order = roundOrder(cases, round, rounds, Number(args.seed));
    for (const c of order) {
      const slug = c.id.replace(/[/:=+]/g, "_");
      const profDir = join(OUT, "profile", `${slug}-r${round}`);
      const profile =
        args.profile && c.env === "browser" && (c.runner === "vitest" || c.runner === "vp");
      // not Bun or Deno (not Node), not uf (only its launcher, scripts/uf.ts, would be profiled)
      const cpuProf = args["cpu-prof"] && !["bun", "deno", "uf"].includes(c.runner);
      if (profile || cpuProf) rmSync(profDir, { recursive: true, force: true });
      process.stdout.write(`[${round}/${rounds}] ${c.id.padEnd(58)} `);
      const run = await runOnce(c, round, join(OUT, "logs", `${slug}-r${round}.log`), {
        vars: profile ? { REPRO_PROF_DIR: profDir } : {},
        nodeOptions: cpuProf ? `--cpu-prof --cpu-prof-dir=${join(profDir, "cpu")}` : "",
      });
      if (profile) run.profile = summarizeProfileDir(profDir);
      if (cpuProf) run.cpuProfile = summarizeCpuProfile(join(profDir, "cpu"));
      runs.push(run);
      // Written after every run, so a run that is cut short (CI time limit) still leaves results.
      save(runs, false);
      const status = ok(run)
        ? ""
        : `  !! exit ${run.exitCode}, ${run.passed ?? "?"} passed, see results/${args.out}/logs/${slug}-r${round}.log`;
      console.log(
        `${run.wallSec.toFixed(1).padStart(7)}s  CPU ${run.cpuSec.total}s (Chromium ${run.cpuSec.browser}s)${status}`,
      );
    }
  }

  console.log("\n" + save(runs, true));
  // Failing tests are a result (reported in the tables); a run that did not finish is an error.
  if (!runs.every(completed)) process.exitCode = 1;
}

/** Writes runs.json and summary.md (and the README section with `--readme`); returns the summary. */
function save(runs: Run[], complete: boolean): string {
  const result = {
    environment,
    complete,
    loadAvgAtEnd: os.loadavg().map((x) => +x.toFixed(2)),
    cases,
    warmups: warmupRuns,
    runs,
  };
  writeFileSync(join(OUT, "runs.json"), JSON.stringify(result, null, 1) + "\n");
  const md = renderSummary(result);
  writeFileSync(join(OUT, "summary.md"), md);
  if (args.readme) updateReadme(args.readme, md);
  return md;
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const fmt = (x: number, digits = 1) => (Number.isFinite(x) ? x.toFixed(digits) : "–");

/** "Vitest, mock, with #11083 (unreleased)" */
function caseName(id: string, cases: Case[]): string {
  const c = cases.find((x) => x.id === id);
  if (!c) return id;
  const parts = [LABEL[c.runner], c.env, c.suite];
  if (!c.isolate) parts.push("isolate: false");
  if (c.experiment) parts.push(EXPERIMENTS[c.experiment].label);
  return parts.join(", ");
}

function renderSummary(result: {
  environment: typeof environment;
  complete: boolean;
  cases: Case[];
  runs: Run[];
}): string {
  const runsOf = (id: string) => result.runs.filter((r) => r.case === id);
  // Runs that ran every test count for the time; failing tests are flagged with ⚠ and listed.
  const good = (id: string) => runsOf(id).filter(completed);
  const wall = (id: string) => median(good(id).map((r) => r.wallSec));
  const cpu = (id: string, k: "total" | "browser") => median(good(id).map((r) => r.cpuSec[k]));
  const total = (id: string) => cpu(id, "total");
  const ratioOf = (a: string, b: string) =>
    median(
      good(b).flatMap((r) => {
        const baseline = good(a).find((x) => x.round === r.round);
        return baseline ? [r.wallSec / baseline.wallSec] : [];
      }),
    );
  const flagged = (id: string) => runsOf(id).some((r) => !ok(r));
  const cell = (id: string) => {
    if (runsOf(id).length === 0) return "–";
    if (good(id).length === 0) return "did not finish";
    return `${fmt(wall(id))} s${flagged(id) ? " ⚠" : ""}`;
  };
  const warnings = [...new Set(result.runs.map((r) => r.case))].filter(flagged).map((id) => {
    const rs = runsOf(id);
    const failing = rs.map((r) => (completed(r) ? String(r.failed ?? 0) : "did not finish"));
    const misses = rs.reduce((n, r) => n + (r.mockMisses ?? 0), 0);
    const failed = rs.reduce((n, r) => n + (completed(r) ? (r.failed ?? 0) : 0), 0);
    const why =
      misses && misses === failed
        ? ", every one of them a mock that was not applied"
        : misses
          ? `, ${misses} of them a mock that was not applied`
          : "";
    return `${caseName(id, result.cases)}: failing tests per round ${failing.join(" / ")}${why}`;
  });
  const env = result.environment;
  const fx = env.fixture;
  const rounds = Math.max(...result.runs.map((r) => r.round));

  const lines: string[] = result.complete
    ? []
    : ["_Partial results: the benchmark did not finish._"];
  // A profiling run (--profile / --cpu-prof) reports only what it profiled.
  const profileOnly = result.runs.some((r) => r.profile || r.cpuProfile);
  const meta = [
    `${fx.testCasesPerSuite.toLocaleString("en-US")} tests in ${fx.testFilesPerSuite} files per suite`,
    `${fx.mockCallsInMockSuite.toLocaleString("en-US")} mocks in the mock suite`,
    `${env.workers} workers per runner`,
    `median of ${rounds} round${rounds > 1 ? "s" : ""}`,
  ];
  const base = profileOnly ? [] : result.cases.filter((c) => !c.experiment);

  if (!profileOnly) {
    // At a glance: each runner with its default isolation, the fastest of every column in bold.
    const defaultIsolation = (runner: Runner) => SUPPORT[runner].isolate[0];
    const glanceRunners = [...new Set(base.map((c) => c.runner))];
    const columns = (profileOnly ? [] : (["browser", "happy-dom"] as const))
      .flatMap((e) => (["nomock", "mock"] as const).map((suite) => ({ e, suite })))
      .filter(({ e }) => base.some((c) => c.env === e));
    const glanceId = (runner: Runner, e: Env, suite: Suite) =>
      caseId({ runner, env: e, suite, isolate: defaultIsolation(runner) });
    const best = columns.map(({ e, suite }) =>
      Math.min(
        ...glanceRunners
          .map((r) => glanceId(r, e, suite))
          .filter((id) => !flagged(id))
          .map(wall)
          .filter(Number.isFinite),
      ),
    );
    lines.push(
      "",
      "Wall-clock time of the whole run, each runner with its default isolation.",
      "**Bold**: the fastest in its column among cases passing every round. **(×N)**: the median of the within-round mock / no-mock ratios.",
      "",
      `| Runner | ${columns.map(({ e, suite }) => `${e === "browser" ? "Browser" : "happy-dom"}, ${suite === "mock" ? "with mocks" : "no mocks"}`).join(" | ")} |`,
      `| --- | ${columns.map(() => "---:").join(" | ")} |`,
    );
    for (const runner of glanceRunners) {
      const cells = columns.map(({ e, suite }, i) => {
        if (!SUPPORT[runner].envs.includes(e)) return "–";
        const reason =
          suite === "mock" ? SUPPORT[runner].noMocks?.(defaultIsolation(runner), e) : undefined;
        if (reason) return `n/a`;
        const id = glanceId(runner, e, suite);
        if (runsOf(id).length === 0) return "–";
        if (good(id).length === 0) return "did not finish";
        const time = `${fmt(wall(id))} s${flagged(id) ? " ⚠" : ""}`;
        const shown = !flagged(id) && wall(id) === best[i] ? `**${time}**` : time;
        const ratio = ratioOf(glanceId(runner, e, "nomock"), id);
        return suite === "mock" && Number.isFinite(ratio)
          ? `${shown} (×${ratio.toFixed(2)})`
          : shown;
      });
      lines.push(`| ${LABEL[runner]} | ${cells.join(" | ")} |`);
    }
    const notes = glanceRunners.flatMap((runner) =>
      SUPPORT[runner].envs.flatMap((e) => {
        const reason = SUPPORT[runner].noMocks?.(defaultIsolation(runner), e);
        return reason ? [`${LABEL[runner]} (${e}): ${reason}`] : [];
      }),
    );
    lines.push(
      "",
      `<sub>${meta.join(" · ")}${notes.length ? `<br>n/a: ${notes.join("; ")}` : ""}</sub>`,
      ...(warnings.length
        ? ["", "⚠ Some tests failed:", "", ...warnings.map((w) => `- ${w}`)]
        : []),
    );

    lines.push("", "<details>", "<summary>Every run: isolation on and off, CPU time</summary>");
    for (const e of ["browser", "happy-dom"] as const) {
      const keys = [
        ...new Set(base.filter((c) => c.env === e).map((c) => `${c.runner}|${c.isolate}`)),
      ];
      if (!keys.length) continue;
      lines.push(
        "",
        e === "browser"
          ? "**In a real browser** (Playwright's headless Chromium):"
          : "**In happy-dom** (no browser; every runner uses the same happy-dom):",
        "",
        `| Runner | isolate | no mocks | with mocks | mocks cost | CPU, no mocks → mocks${e === "browser" ? " (of which Chromium)" : ""} |`,
        "| --- | --- | ---: | ---: | ---: | ---: |",
      );
      for (const key of keys) {
        const [runner, isolate] = key.split("|") as [Runner, string];
        const a = caseId({ runner, env: e, suite: "nomock", isolate: isolate === "true" });
        const b = caseId({ runner, env: e, suite: "mock", isolate: isolate === "true" });
        const ratio = ratioOf(a, b);
        const cpuCell =
          e === "browser"
            ? `${fmt(total(a))} → ${fmt(total(b))} s (${fmt(cpu(a, "browser"))} → ${fmt(cpu(b, "browser"))} s)`
            : `${fmt(total(a))} → ${fmt(total(b))} s`;
        const cost = Number.isFinite(ratio) ? `**×${ratio.toFixed(2)}**` : "–";
        const noMocks = SUPPORT[runner].noMocks?.(isolate === "true", e);
        lines.push(
          `| ${LABEL[runner]} | ${isolate} | ${cell(a)} | ${noMocks ? `n/a (${noMocks})` : cell(b)} | ${cost} | ${cpuCell} |`,
        );
      }
    }

    lines.push("", "</details>");
  }

  const extra = profileOnly
    ? []
    : result.cases.filter((c) => c.env === "browser" && (c.experiment || c.suite === "mixed"));
  if (extra.length) {
    const vitest = (suite: Suite, experiment?: string) =>
      caseId({ runner: "vitest", env: "browser", suite, isolate: true, experiment });
    lines.push(
      "",
      "<details>",
      "<summary>Vitest in a browser: default mocks and request interception</summary>",
      "",
      "Defaults use import maps in supported browsers with isolation on. Request interception is selected explicitly with `browser.importMapMocks: false` on the same Vitest release.",
      "",
      "| Suite | Variant | time | Reference | Change | CPU (of which Chromium) |",
      "| --- | --- | ---: | --- | ---: | ---: |",
    );
    const rows: Array<[Suite, string | undefined]> = [
      ["nomock", undefined],
      ["mixed", undefined],
      ...extra
        .filter((c) => c.suite === "mixed" && c.experiment)
        .map((c) => [c.suite, c.experiment] as [Suite, string]),
      ["mock", undefined],
      ...extra
        .filter((c) => c.suite === "mock")
        .map((c) => [c.suite, c.experiment] as [Suite, string]),
    ];
    for (const [suite, experiment] of rows) {
      const id = vitest(suite, experiment);
      const reference = experiment === "keep-cache" ? "route-mocks" : undefined;
      const delta = ratioOf(vitest(suite, reference), id) - 1;
      const vs =
        !experiment || !Number.isFinite(delta)
          ? "–"
          : `${delta > 0 ? "+" : ""}${(delta * 100).toFixed(0)}%`;
      const label = experiment ? EXPERIMENTS[experiment].label : "default";
      lines.push(
        `| ${suite} | ${label} | ${cell(id)} | ${experiment ? (reference ? "request interception" : "default") : "–"} | ${vs} | ${fmt(total(id))} s (${fmt(cpu(id, "browser"))} s) |`,
      );
    }
  }

  if (extra.length) lines.push("", "</details>");

  const cached = profileOnly
    ? []
    : result.cases.filter((c) => c.experiment?.startsWith("compile-cache"));
  if (cached.length) {
    lines.push(
      "",
      "<details>",
      "<summary>happy-dom: empty and warm Node compile caches</summary>",
      "",
      "Isolation is on. Baseline uses runner defaults. Empty caches are deleted before each timed run; warm caches are warmed once per suite before timing. Each runner and mode has a separate directory. The reset itself is outside the timed interval.",
      "Vitest 5.1.2 does not yet include the automatic Linux forks cache from [#12135](https://github.com/vitest-dev/vitest/pull/12135). This measures the explicit opt-in, not a backport of that PR.",
      "",
      "| Runner | Suite | Cache | Baseline | With cache | Change |",
      "| --- | --- | --- | ---: | ---: | ---: |",
    );
    for (const c of cached) {
      const baseline = caseId({ ...c, experiment: undefined });
      const delta = ratioOf(baseline, c.id) - 1;
      lines.push(
        `| ${LABEL[c.runner]} | ${c.suite} | ${c.experiment === "compile-cache" ? "warm" : "empty per run"} | ${cell(baseline)} | ${cell(c.id)} | ${Number.isFinite(delta) ? `${delta > 0 ? "+" : ""}${(delta * 100).toFixed(1)}%` : "–"} |`,
      );
    }
    lines.push("", "</details>");
  }

  if (!profileOnly) {
    lines.push(
      "",
      "<details>",
      "<summary>Every sample, spread and correctness</summary>",
      "",
      "These are observations from one machine and a small number of rounds; small differences are not evidence of a general speed advantage. Completed runs with failing tests remain visible with ⚠. Incomplete and timed-out runs are excluded from timing medians.",
      "",
      "| Case | Samples (s) | Min–max (s) | Passing rounds | Failed tests per round | Mock misses per round |",
      "| --- | --- | --- | ---: | --- | --- |",
    );
    for (const c of result.cases) {
      const rs = runsOf(c.id);
      if (!rs.length) continue;
      const times = good(c.id).map((r) => r.wallSec);
      lines.push(
        `| ${caseName(c.id, result.cases)} | ${rs.map((r) => `${fmt(r.wallSec)}${ok(r) ? "" : " ⚠"}`).join(" / ")} | ${times.length ? `${fmt(Math.min(...times))}–${fmt(Math.max(...times))}` : "–"} | ${rs.filter(ok).length}/${env.rounds ?? rounds} | ${rs.map((r) => (completed(r) ? String(r.failed ?? 0) : "incomplete")).join(" / ")} | ${rs.map((r) => r.mockMisses ?? "?").join(" / ")} |`,
      );
    }
    lines.push("", "</details>");
  }

  const profiled = result.runs.filter((r) => r.profile && r.round === 1);
  if (profiled.length) {
    lines.push(
      "",
      "Per test file, unless noted:",
      "",
      "| Run | test file import, p50 | requests per file | answered with 304 | mock registrations, import maps / provider routes | `context.route()` registrations | route predicate calls | Node event loop busy |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    );
    for (const r of profiled) {
      const p = r.profile!;
      lines.push(
        `| ${caseName(r.case, result.cases)} | ${fmt(p.importMsP50, 0)} ms | ${fmt(p.requestsPerFile, 0)} | ${fmt(p.http.share304 * 100, 0)}% | ${p.mocking ? `${p.mocking.importMaps.toLocaleString("en-US")} / ${p.mocking.providerRoutes.toLocaleString("en-US")}` : "–"} | ` +
          `${p.routes.registers.toLocaleString("en-US")} | ${p.routes.predicateCalls.toLocaleString("en-US")} | ${fmt(p.node.meanElu * 100, 0)}% |`,
      );
    }
  }
  const cpuProfiled = result.runs.filter(
    (r) => r.cpuProfile && r.round === 1 && !r.case.includes("/uf/"),
  );
  if (cpuProfiled.length) {
    lines.push(
      "",
      "Where the runner's busiest Node process spends its CPU time (self time, by package):",
      "",
    );
    for (const r of cpuProfiled) {
      const top = r
        .cpuProfile!.byPackage.slice(0, 8)
        .map((p) => `${p.name} ${fmt(p.share * 100, 0)}%`)
        .join(", ");
      lines.push(
        `- ${caseName(r.case, result.cases)} (${fmt(r.cpuProfile!.busySec)} s busy): ${top}`,
      );
    }
  }

  const executables = new Map<string, Set<string>>();
  for (const r of result.runs) {
    for (const exe of r.browserExecutables ?? []) {
      const runner = r.case.split("/")[1];
      executables.set(exe, (executables.get(exe) ?? new Set()).add(LABEL[runner as Runner]));
    }
  }
  const chromium =
    executables.size === 1
      ? `every browser run launched the same Chromium (\`${[...executables.keys()][0].replace(/^.*\/(chromium[^/]*)\/.*$/, "$1")}\`)`
      : undefined;
  if (executables.size > 1) {
    lines.push("", "**Warning: browser runs launched different Chromium executables:**", "");
    for (const [exe, runners] of executables)
      lines.push(`- \`${exe}\`: ${[...runners].join(", ")}`);
  }

  lines.push(
    "",
    "<details>",
    "<summary>Machine and versions</summary>",
    "",
    `- ${env.machine}, ${env.os}${env.pinned ? ", toolchain from flake.nix" : ""}, ${env.date.slice(0, 10)}`,
    ...(chromium ? [`- ${chromium}`] : []),
    ...(env.workflowRun
      ? [`- [Actions run](${env.workflowRun}), source commit \`${env.sourceCommit}\``]
      : []),
    ...(env.fixtureSha256 ? [`- Fixture SHA-256: \`${env.fixtureSha256}\``] : []),
    ...(env.seed !== undefined
      ? [
          `- Schedule seed: ${env.seed}; matched suites run adjacently, suite order alternates, and runner groups rotate across rounds`,
        ]
      : []),
    `- Baseline Node compile cache: NODE_COMPILE_CACHE=${env.nodeCompileCache ?? "unset"}, NODE_DISABLE_COMPILE_CACHE=${env.nodeDisableCompileCache ?? "unset"}`,
    `- Node ${env.node}, ${Object.entries(env.versions)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")}`,
    "",
    "</details>",
    "",
  );
  return lines.join("\n");
}

function updateReadme(section: string, md: string): void {
  const path = join(ROOT, args["readme-file"]);
  const readme = readFileSync(path, "utf8");
  const start = `<!-- ${section}:start -->`;
  const end = `<!-- ${section}:end -->`;
  const i = readme.indexOf(start);
  const j = readme.indexOf(end);
  if (i < 0 || j < 0) throw new Error(`${args["readme-file"]} has no ${section} markers`);
  writeFileSync(path, `${readme.slice(0, i + start.length)}\n\n${md.trim()}\n\n${readme.slice(j)}`);
}

if (args.render) {
  const result = JSON.parse(readFileSync(args.render, "utf8"));
  expectedTests = result.environment.fixture.testCasesPerSuite;
  // Older runs.json files have no mock-miss counts; take them from the logs next to it.
  for (const r of result.runs as Run[]) {
    const log = join(
      dirname(args.render),
      "logs",
      `${r.case.replace(/[/:=+]/g, "_")}-r${r.round}.log`,
    );
    if (r.mockMisses === undefined && existsSync(log)) {
      const output = readFileSync(log, "utf8");
      r.mockMisses = countMockMisses(output);
    }
  }
  const md = renderSummary(result);
  console.log(md);
  if (args.readme) updateReadme(args.readme, md);
} else {
  await main();
}
