// "#host" for `deno test`, selected by Deno's own "deno" condition in package.json "imports".
//
// Deno implements node:test's module mocks. Keep its native BDD runner and std assertions;
// the same loader hook as Node hoists mocks before importing the code under test.
import { mock } from "node:test";
import { expect } from "@std/expect";
import { afterEach, beforeEach, describe, it } from "@std/testing/bdd";
import { spy } from "@std/testing/mock";

export const host = {
  async mock(
    path: string,
    factoryOrOptions: (() => Record<string, unknown>) | { spy: true },
  ): Promise<void> {
    if (typeof factoryOrOptions === "function") {
      mock.module(path, { exports: factoryOrOptions() });
      return;
    }
    const actual = (await import(path)) as Record<string, unknown>;
    mock.module(path, {
      exports: Object.fromEntries(
        Object.entries(actual).map(([name, value]) => [
          name,
          typeof value === "function" ? spy(value as (...args: never[]) => unknown) : value,
        ]),
      ),
    });
  },
  fn: spy,
};

export { afterEach, beforeEach, describe, expect, it };
