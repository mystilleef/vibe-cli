/**
 * In-process CLI capture runtime. While any captured run is active, dispatch
 * handlers replace stdout/stderr/console.error/process.exit: calls inside a
 * capture context route into it, and all others fall back to the baseline
 * handlers the dispatch layer replaced. Once the last active run settles,
 * the baseline handlers return, so a captured run leaves no process-global
 * side effect behind.
 */

import { AsyncLocalStorage } from "node:async_hooks";

/** Invocation-local capture context for one captured CLI run. */
interface CaptureContext {
  readonly stdoutChunks: string[];
  readonly stderrChunks: string[];
  exitCode: number;
}

/** AsyncLocalStorage that scopes capture to a single captured run. */
const captureStore = new AsyncLocalStorage<CaptureContext>();

/** Captured result of one in-process CLI run. */
export interface CliResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/** Capture API handed to the body of `runCapturedInvocation`. */
export interface InvocationCapture {
  /** Append raw text to the captured stderr stream. */
  appendStderr(data: string): void;
}

/** Process handlers the dispatch layer replaces and falls back to. */
interface ProcessHandlers {
  readonly stdoutWrite: typeof process.stdout.write;
  readonly stderrWrite: typeof process.stderr.write;
  readonly consoleError: typeof console.error;
  readonly exit: typeof process.exit;
}

function readProcessHandlers(): ProcessHandlers {
  return {
    stdoutWrite: process.stdout.write,
    stderrWrite: process.stderr.write,
    consoleError: console.error,
    exit: process.exit,
  };
}

function writeProcessHandlers(handlers: ProcessHandlers): void {
  process.stdout.write = handlers.stdoutWrite;
  process.stderr.write = handlers.stderrWrite;
  console.error = handlers.consoleError;
  process.exit = handlers.exit;
}

/**
 * Baseline handlers: re-read at each install, so the fallback always targets
 * the handlers the dispatch layer replaced, never ones stale from an earlier
 * install. The module-load seed only keeps the binding defined.
 */
let baseline: ProcessHandlers = readProcessHandlers();

/** Dispatch stdout to active capture context or baseline. */
function dispatchStdout(chunk: string | Uint8Array): boolean {
  const ctx = captureStore.getStore();
  if (ctx) {
    ctx.stdoutChunks.push(
      typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk),
    );
    return true;
  }
  return baseline.stdoutWrite.call(process.stdout, chunk);
}

/** Dispatch stderr to active capture context or baseline. */
function dispatchStderr(chunk: string | Uint8Array): boolean {
  const ctx = captureStore.getStore();
  if (ctx) {
    ctx.stderrChunks.push(
      typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk),
    );
    return true;
  }
  return baseline.stderrWrite.call(process.stderr, chunk);
}

/** Dispatch console.error to active capture context or baseline. */
function dispatchConsoleError(...args: unknown[]): void {
  const ctx = captureStore.getStore();
  if (ctx) {
    const msg = args
      .map((a) => (typeof a === "string" ? a : String(a)))
      .join(" ");
    ctx.stderrChunks.push(`${msg}\n`);
    return;
  }
  baseline.consoleError.apply(console, args);
}

/** Dispatch process.exit to active capture context or baseline. */
function dispatchExit(code?: number): never {
  const ctx = captureStore.getStore();
  if (ctx) {
    ctx.exitCode = typeof code === "number" ? code : 0;
    return undefined as never;
  }
  return baseline.exit.call(process, code);
}

/**
 * Set the exit code without terminating: large payloads must drain through
 * the event loop, which process.exit would truncate. In-process runs capture
 * the code instead of leaking it into the host process.
 */
export function setExitCode(code: number): void {
  const ctx = captureStore.getStore();
  if (ctx) ctx.exitCode = code;
  else process.exitCode = code;
}

const dispatchHandlers: ProcessHandlers = {
  stdoutWrite: dispatchStdout as typeof process.stdout.write,
  stderrWrite: dispatchStderr as typeof process.stderr.write,
  consoleError: dispatchConsoleError,
  exit: dispatchExit as typeof process.exit,
};

/** Captured runs in flight; the dispatch layer is installed while nonzero. */
let activeCaptures = 0;

/** Install the dispatch layer over the current handlers for the first run. */
function acquireDispatch(): void {
  if (activeCaptures === 0) {
    baseline = readProcessHandlers();
    writeProcessHandlers(dispatchHandlers);
  }
  activeCaptures++;
}

/** Restore the baseline handlers once the last active run settles. */
function releaseDispatch(): void {
  activeCaptures--;
  if (activeCaptures === 0) {
    writeProcessHandlers(baseline);
  }
}

/**
 * Test seam: emit a marker via console.error when VIBE_TEST_ERROR_MARKER is set.
 * Only used in tests to verify console.error isolation across concurrent captures.
 */
export function emitTestErrorMarker(): void {
  const marker = process.env["VIBE_TEST_ERROR_MARKER"];
  if (marker !== undefined) {
    console.error(marker);
  }
}

/**
 * Run `body` inside a fresh capture context with the dispatch layer
 * installed, and resolve with the assembled stdout, stderr, and exit code.
 * Concurrent invocations stay isolated through the capture context and share
 * one installation, released when the last of them settles, even on a throw.
 */
export async function runCapturedInvocation(
  body: (capture: InvocationCapture) => Promise<void>,
): Promise<CliResult> {
  const ctx: CaptureContext = {
    stdoutChunks: [],
    stderrChunks: [],
    exitCode: 0,
  };

  acquireDispatch();
  try {
    return await captureStore.run(ctx, async () => {
      await body({
        appendStderr: (data: string) => {
          ctx.stderrChunks.push(data);
        },
      });

      return {
        stdout: ctx.stdoutChunks.join(""),
        stderr: ctx.stderrChunks.join("").trim(),
        exitCode: ctx.exitCode,
      };
    });
  } finally {
    releaseDispatch();
  }
}
