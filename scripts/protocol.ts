export interface OrderedCase {
  id: string;
  runner: string;
  env: string;
  suite: string;
  isolate: boolean;
  experiment?: string;
}

/** Explicit cache experiments take precedence over an inherited disable variable. */
export function runEnvironment(
  variables: Record<string, string>,
  inherited: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env = { ...inherited, ...variables };
  // Node checks presence: even NODE_DISABLE_COMPILE_CACHE="" disables the compile cache.
  if (variables.NODE_COMPILE_CACHE) delete env.NODE_DISABLE_COMPILE_CACHE;
  return env;
}

/** Reporter summaries count assertions, except Deno's BDD summary, which also counts suites. */
export function parseTestCounts(text: string, runner: string): { passed?: number; failed: number } {
  const output = text.replace(/\x1b\[[0-9;]*m/g, "");
  const num = (...patterns: RegExp[]) => {
    for (const pattern of patterns) {
      const match = output.match(pattern);
      if (match) return Number(match[1]);
    }
    return undefined;
  };
  if (runner === "deno") {
    const passed = output.match(/(\d+) passed \((\d+) steps?\)/);
    const failed = output.match(/(\d+) failed \((\d+) steps?\)/);
    return {
      passed: passed ? Number(passed[2]) - Number(passed[1]) : undefined,
      failed: failed ? Number(failed[2]) - Number(failed[1]) : (num(/\| (\d+) failed/) ?? 0),
    };
  }
  return {
    passed: num(
      /Tests\s+(?:\d+ failed \| )?(\d+) passed/,
      /Tests:\s+(?:\d+ failed, )?(\d+) passed/,
      /^\s*(\d+) pass$/m,
      /^ℹ pass (\d+)$/m,
      /^\s*passed\s+(\d+)$/m,
    ),
    failed:
      num(
        /Tests\s+(\d+) failed/,
        /Tests:\s+(\d+) failed/,
        /^\s*(\d+) fail$/m,
        /^ℹ fail (\d+)$/m,
        /^\s*failed\s+(\d+)$/m,
        /\| (\d+) failed/,
      ) ?? 0,
  };
}

/** Keep matched suites adjacent, move groups across the job, and alternate suite order. */
export function roundOrder<T extends OrderedCase>(
  cases: T[],
  round: number,
  rounds: number,
  seed: number,
): T[] {
  const grouped = new Map<string, T[]>();
  for (const c of cases) {
    const key = JSON.stringify([c.runner, c.env, c.isolate, c.experiment]);
    const group = grouped.get(key) ?? [];
    group.push(c);
    grouped.set(key, group);
  }
  const groups = [...grouped.values()];
  let state = seed >>> 0;
  for (let i = groups.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((state / 2 ** 32) * (i + 1));
    [groups[i], groups[j]] = [groups[j], groups[i]];
  }
  const offset = Math.floor(((round - 1) * groups.length) / rounds);
  return [...groups.slice(offset), ...groups.slice(0, offset)].flatMap((group) =>
    round % 2 === 0 ? [...group].reverse() : group,
  );
}
