/**
 * Direct-execution entry coverage for the legacy dotenv exemption: when the
 * entry point runs a root `tldr` command, it must stay silent about a legacy
 * ~/.vibe-cli/.env — only the cheat sheet page reaches stdout, and nothing
 * reaches stderr. The legacy .env guarantees the warning would fire without
 * the exemption.
 */
import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { installDirectEntryHarness } from "./helpers/directEntryHarness.js";

const harness = installDirectEntryHarness({
  async onHome(home) {
    await mkdir(home.dataRoot, { recursive: true });
    await writeFile(join(home.dataRoot, ".env"), "DEFAULT_MODEL=file-model\n");
  },
});

const TLDR_PAGE_MARKER = "Task-first mentor review cheat sheet";

test("warns about the legacy dotenv for a direct non-tldr entry", async () => {
  await harness.runDirectEntry("--version");

  expect(harness.stderr()).toContain("Deprecated ~/.vibe-cli/.env ignored.");
});

test("skips the legacy dotenv warning for a direct tldr entry", async () => {
  await harness.runDirectEntry("tldr");

  const stdout = harness.stdout();
  expect(stdout).toContain(TLDR_PAGE_MARKER);
  expect(harness.stderrSpy).not.toHaveBeenCalled();
  expect(harness.exitSpy).not.toHaveBeenCalled();

  // The direct-entry page matches the captured in-process page.
  const captured = await harness.cli().runCliInProcess(["tldr"]);
  expect(captured.exitCode).toBe(0);
  expect(captured.stderr).toBe("");
  expect(stdout).toBe(captured.stdout);
});
