/**
 * Shared harness for direct-entry coverage: installs the stdout/stderr/exit
 * spies every entry-boundary test needs, isolates HOME, imports the CLI
 * module, and owns process-state restoration. Tests await `runDirectEntry`
 * instead of re-evaluating the module, so every rerun exercises the entry
 * point even though the module registry caches the CLI.
 */
import { afterAll, beforeAll, beforeEach, mock, spyOn } from "bun:test";
import { resolve } from "node:path";
import { createTempHome, type TempHomeContext } from "./tempHome.js";

type CliModule = typeof import("../../src/cli.js");

export interface DirectEntryHarnessOptions {
  /** Extra setup run after the temp HOME exists, before any test. */
  onHome?: (home: TempHomeContext) => Promise<void>;
}

export function installDirectEntryHarness(
  options: DirectEntryHarnessOptions = {},
) {
  const stdoutSpy = spyOn(process.stdout, "write").mockImplementation(
    (() => true) as typeof process.stdout.write,
  );
  const stderrSpy = spyOn(process.stderr, "write").mockImplementation(
    (() => true) as typeof process.stderr.write,
  );
  const exitSpy = spyOn(process, "exit").mockImplementation(
    (() => {}) as typeof process.exit,
  );
  const cliPath = resolve(import.meta.dir, "../../src/cli.ts");
  const joined = (calls: readonly unknown[][]): string =>
    calls.map((call) => String(call[0])).join("");

  let home: TempHomeContext | undefined;
  let cliModule: CliModule | undefined;

  const cli = (): CliModule => {
    if (cliModule === undefined) {
      throw new Error("CLI module is imported in beforeAll");
    }
    return cliModule;
  };

  beforeAll(async () => {
    // Isolate HOME before the CLI import: a plain import runs the legacy
    // dotenv warning against the active HOME.
    home = await createTempHome();
    await options.onHome?.(home);
    cliModule = await import("../../src/cli.js");
  });

  beforeEach(() => {
    // Clear module-load and earlier-test output so each test observes only
    // its own run.
    stdoutSpy.mockClear();
    stderrSpy.mockClear();
    exitSpy.mockClear();
  });

  afterAll(async () => {
    mock.restore();
    await home?.cleanup();
  });

  return {
    stdoutSpy,
    stderrSpy,
    exitSpy,
    cli,
    /** Run the entry point as `bun src/cli.ts ...args` would. */
    runDirectEntry: (...args: string[]): Promise<void> =>
      cli().runDirectEntry([process.execPath, cliPath, ...args]),
    /** Every payload written to stdout, concatenated. */
    stdout: () => joined(stdoutSpy.mock.calls),
    /** Every payload written to stderr, concatenated. */
    stderr: () => joined(stderrSpy.mock.calls),
  };
}
