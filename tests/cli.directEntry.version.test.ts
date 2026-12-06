/**
 * Direct-execution entry coverage for the exit-code-0 branch of
 * `runDirectEntry`: a `--version` throw carries Commander's successful exit
 * code 0, so the entry boundary must drain the version to stdout, set exit
 * code 0, and never route through the fatal JSON error contract. Mirrors
 * `cli.directEntry.test.ts`, which pins the parse-rejection branch.
 */
import { expect, test } from "bun:test";
import { installDirectEntryHarness } from "./helpers/directEntryHarness.js";

const harness = installDirectEntryHarness();

test("drains version output to stdout and exits 0 at the entry boundary", async () => {
  // A nonzero seed proves the entry boundary itself writes exit code 0.
  process.exitCode = 1;

  await harness.runDirectEntry("--version");

  expect(process.exitCode).toBe(0);
  const stdout = harness.stdout();
  expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  expect(harness.stderrSpy).not.toHaveBeenCalled();
  expect(harness.exitSpy).not.toHaveBeenCalled();

  // The direct-entry page matches the captured in-process page.
  const captured = await harness.cli().runCliInProcess(["--version"]);
  expect(captured.exitCode).toBe(0);
  expect(stdout).toBe(captured.stdout);
});
