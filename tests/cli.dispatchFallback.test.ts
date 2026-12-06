/**
 * Baseline fallback of the CLI dispatch layer. While a captured run is
 * active, the dispatch layer replaces stdout/stderr/console.error/
 * process.exit; calls from outside every capture context — the host
 * process path — must fall back to the baseline handler the layer replaced.
 * Each test holds a captured run open and calls the handler from the test's
 * own context; the spies below are the baseline, which makes each fallback
 * observable without spawning a subprocess.
 */
import {
  afterAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { runCapturedInvocation } from "../src/utils/cliCapture.js";

const stdoutSpy = spyOn(process.stdout, "write").mockImplementation(
  (() => true) as typeof process.stdout.write,
);
const stderrSpy = spyOn(process.stderr, "write").mockImplementation(
  (() => true) as typeof process.stderr.write,
);
const consoleErrorSpy = spyOn(console, "error").mockImplementation(() => {});
const exitSpy = spyOn(process, "exit").mockImplementation(
  (() => {}) as typeof process.exit,
);

beforeEach(() => {
  mock.clearAllMocks();
});

afterAll(() => {
  mock.restore();
});

/**
 * Run `call` from outside any capture context while a captured run holds
 * the dispatch layer installed, and return what that run captured.
 */
async function callOutsideActiveCapture(call: () => void) {
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  const run = runCapturedInvocation(() => held);
  try {
    call();
  } finally {
    release();
  }
  return run;
}

describe("cli dispatch baseline fallback", () => {
  test("stdout writes outside capture reach the baseline stream", async () => {
    let result: boolean | undefined;

    const captured = await callOutsideActiveCapture(() => {
      result = process.stdout.write("fallback-stdout\n");
    });

    expect(result).toBe(true);
    expect(stdoutSpy).toHaveBeenCalledWith("fallback-stdout\n");
    expect(captured.stdout).toBe("");
  });

  test("stdout forwards Uint8Array chunks to the baseline stream untouched", async () => {
    const chunk = new Uint8Array([0x66, 0x61, 0x6c, 0x6c]);

    await callOutsideActiveCapture(() => {
      process.stdout.write(chunk);
    });

    expect(stdoutSpy).toHaveBeenCalledWith(chunk);
  });

  test("stderr writes outside capture reach the baseline stream", async () => {
    const captured = await callOutsideActiveCapture(() => {
      process.stderr.write("fallback-stderr\n");
    });

    expect(stderrSpy).toHaveBeenCalledWith("fallback-stderr\n");
    expect(captured.stderr).toBe("");
  });

  test("console.error outside capture reaches the baseline console with all arguments", async () => {
    await callOutsideActiveCapture(() => {
      console.error("fallback-console", 42);
    });

    expect(consoleErrorSpy).toHaveBeenCalledWith("fallback-console", 42);
  });

  test("process.exit outside capture calls the baseline exit with the code", async () => {
    const captured = await callOutsideActiveCapture(() => {
      (process.exit as unknown as (code?: number) => void)(7);
    });

    expect(exitSpy).toHaveBeenCalledWith(7);
    expect(captured.exitCode).toBe(0);
  });

  test("process.exit without a code passes undefined to the baseline exit", async () => {
    await callOutsideActiveCapture(() => {
      (process.exit as unknown as () => void)();
    });

    // The dispatcher forwards its `code` parameter explicitly; a direct call
    // that bypassed the dispatch layer would record no argument at all.
    expect(exitSpy).toHaveBeenLastCalledWith(undefined);
    expect(exitSpy.mock.lastCall).toHaveLength(1);
  });
});
