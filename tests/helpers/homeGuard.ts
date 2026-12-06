/**
 * Run-wide guard against tests touching the real home directory. The test
 * preload points HOME at a fixed read-only guard home whose `.vibe-cli`
 * entry is a plain file, so any test resolving the data root without its
 * own temp HOME fails loudly instead of reading or writing the user's data.
 *
 * The path stays fixed and setup idempotent: the preload loads once per
 * process, once per file under `--isolate`/`--parallel`, and its `afterAll`
 * fires once per `--rerun-each` run, so a per-run directory would need a
 * cleanup that no hook placement makes safe.
 */
import {
  chmodSync,
  mkdirSync,
  type PathLike,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The ambient HOME every test runs under unless it creates a temp home. */
export const GUARD_HOME = join(tmpdir(), "vibe-cli-test-guard-home");

const GUARD_NOTE =
  "Test guard: create a temp HOME (tests/helpers/tempHome.ts) before touching ~/.vibe-cli.\n";

function isFile(path: PathLike): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

/** Create the guard home if needed, then point HOME at it. */
export function installHomeGuard(): void {
  const blocker = join(GUARD_HOME, ".vibe-cli");
  if (!isFile(blocker)) {
    mkdirSync(GUARD_HOME, { recursive: true });
    try {
      writeFileSync(blocker, GUARD_NOTE, { flag: "wx" });
      // Read-only also blocks other home-relative writes, e.g. ~/.agents.
      chmodSync(GUARD_HOME, 0o555);
    } catch (error) {
      // A concurrent worker finished the setup first.
      if (!isFile(blocker)) throw error;
    }
  }
  process.env["HOME"] = GUARD_HOME;
}
