/**
 * Direct-execution entry coverage for the parse-rejection branch of
 * `runDirectEntry`: an unknown command must route through the fatal JSON
 * error contract with exit code 1. The module-level guard that hands direct
 * runs to `runDirectEntry` is covered by the `isDirectCliEntry` unit tests
 * and the subprocess smoke test in `cliSurface.test.ts`.
 */
import { expect, test } from "bun:test";
import { installDirectEntryHarness } from "./helpers/directEntryHarness.js";

const harness = installDirectEntryHarness();

test("routes parse rejection through fatal at the entry boundary", async () => {
  await harness.runDirectEntry("unknown-command");

  expect(harness.exitSpy).toHaveBeenCalledWith(1);
  expect(harness.stdoutSpy).not.toHaveBeenCalled();

  const lines = harness.stderr().trim().split("\n");
  const payload = JSON.parse(lines.at(-1) ?? "") as { error: string };
  expect(payload.error).toBe("error: unknown command 'unknown-command'");
});
