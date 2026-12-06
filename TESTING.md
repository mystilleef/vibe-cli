# Testing

`Bun` ships a built-in test runner, `bun:test`, with `Jest`-compatible `APIs`,
native `TypeScript`, snapshots, mocks, and fake timers.

## Requirements

- `Bun` 1.4.3 or later. Check with `bun --version`.
  - Older releases accept `--check` but skip type checking without warning.
    Upgrade or run `tsc --noEmit` instead.
- `bun:test` exports `jest` and `vi` as built-in compatibility objects. Never
  install `jest`, `vitest`, or `@types/jest`.
  - `@testing-library/jest-dom` runs without them.

## Scope

- Prefer unit tests.
- Reserve integration tests for behavior crossing a system boundary.
- Reserve end-to-end tests for critical user flows.

## Commands

```bash
bun test                        # Run every discovered test file
bun test src/parser             # Run files whose paths match a filter
bun test -t "parses ports"      # Run tests whose names match a regex
bun test --check                # Type-check tests and imports, then run
bun test --isolate              # Give each file fresh globals and modules
bun test --parallel             # Run files across workers; implies --isolate
bun test --randomize            # Shuffle test order; prints the seed
bun test --randomize --seed=42  # Replay a shuffled order
bun test --rerun-each=20        # Rerun each file to expose flakiness
bun test --coverage             # Report coverage
bun test --update-snapshots     # Rewrite stored snapshots (-u)
```

- Discovery: `*.test.*`, `*_test.*`, `*.spec.*`, `*_spec.*`.
- A `-t` pattern matching zero tests fails the run.
- `--check` requires `@types/bun` and `"types": ["bun"]` in `tsconfig.json`.
  Type errors stop the run.
- `CI=true` fails runs containing `.only` or unrecorded snapshots.

## Configuration

```toml
# bunfig.toml
[test]
preload = ["./test/setup.ts"] # Runs before every test file
```

```ts
// test/setup.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Guard HOME: a plain file in place of the data root fails any test
// lacking its own temp home.
const guardHome = join(tmpdir(), "app-test-guard-home");
mkdirSync(guardHome, { recursive: true });
writeFileSync(join(guardHome, ".app"), "", { flag: "a" });
process.env.HOME = guardHome;
```

Restore timers after every test from the same file:

```ts
import { afterEach, jest, setSystemTime } from "bun:test";

afterEach(() => {
  jest.useRealTimers();
  setSystemTime(); // Restores real time
});
```

- The preload loads once per process, once per file under `--isolate` or
  `--parallel`, and its `afterAll` fires once per `--rerun-each` run: keep its
  setup idempotent, and never delete what it creates.

## Structure

- Name tests `verb + subject + condition + outcome`.
- Group related cases with `describe`.
- Extract repeated setup into helpers or hooks to keep bodies lean.
- Extend existing suites for established units. Reserve new files for new
  modules or distinct boundaries.
- Use `test.each` for input tables sharing one invariant. Never copy-paste test
  bodies.

```ts
import { describe, expect, test } from "bun:test";
import { parsePort } from "./config.ts";

describe("parsePort", () => {
  test.each([
    ["80", 80],
    ["65535", 65535],
  ])("parses %p as port %p", (input, port) => {
    expect(parsePort(input)).toBe(port);
  });

  test.each(["0", "65536", "-1"])("throws RangeError for %p", (input) => {
    expect(() => parsePort(input)).toThrow(RangeError);
  });
});
```

| Token  | Interpolates           |
| :----- | :--------------------- |
| `%p`   | Pretty-formatted value |
| `%s`   | String                 |
| `%d`   | Number                 |
| `%i`   | Integer                |
| `%f`   | Float                  |
| `%j`   | `JSON`                 |
| `%o`   | Object                 |
| `%#`   | Case index             |
| `%%`   | Literal `%`            |
| `$key` | Object row property    |

## Modifiers

| Modifier                     | Rule                                          |
| :--------------------------- | :-------------------------------------------- |
| `test.only`, `describe.only` | Local focus. Never commit                     |
| `test.skip`, `describe.skip` | Never commit                                  |
| `test.todo`                  | Planned test. `bun test --todo` fails on pass |
| `test.failing`               | Known bug. Fails once fixed, so remove it     |
| `test.if`, `test.skipIf`     | Environment guards (`describe` works too)     |
| `test.todoIf`                | Planned tests with environment guards         |

Guard tests needing optional environment. `skipIf` takes no reason, so name the
missing prerequisite in the title:

```ts
const databaseUrl = process.env["DATABASE_URL"];

describe.skipIf(!databaseUrl)("OrderRepository (requires DATABASE_URL)", () => {
  // Integration tests against a real database
});
```

## Isolation

- Each test passes alone, in any order, under every runner mode. Verify with
  `--randomize`.
- `bun test` shares one process across files by default, so globals, the module
  cache, and patched built-ins leak between files.
  - The suite passes in that shared mode. `--isolate` and `--parallel` never
    excuse a leak: fix it at its source.
- `--rerun-each` re-evaluates the test file but keeps imported modules cached
  and globals intact.
  - Test module-load behavior through exported functions, never by re-importing
    a module.
  - Create spies at the test file's top level or in hooks, never at an imported
    module's top level.
- Reset shared registries and stores in `beforeEach`.
- Restore every global a test or the code under test replaces (`process.env`,
  `globalThis`, `process.stdout.write`, `console.*`, `process.exit`) in
  `afterEach`, or in `afterAll` for file-level replacements.
  - Restore `process.exitCode` with a number. Bun ignores
    `process.exitCode = undefined`.
  - Unwind nested save/restore pairs (`HOME`, `cwd`, `env`) newest first, and
    make each cleanup idempotent.
- Code under test that patches globals restores them once done. Assert the
  restoration.
- Give each test touching user data its own temp home. The `HOME` guard in the
  preload file fails any test that skips it.
- Seed or inject every random source (`Math.random`, `crypto.randomUUID`). Never
  let outcomes hinge on unseeded randomness.
- Never share files, ports, or sockets across tests. Bind servers with
  `Bun.serve({port: 0})` and give each test its own temp directory:

```ts
import { afterEach, beforeEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let workDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), "app-test-"));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});
```

## CI parity

| Hazard                  | Remedy                                             |
| :---------------------- | :------------------------------------------------- |
| Absolute paths          | `join(import.meta.dir, "fixtures", "input.json")`  |
| _Read-only_ directory   | Temp directories under `tmpdir()`                  |
| Environment variables   | Defaults or `skipIf` (`bun test`: `NODE_ENV=test`) |
| Running services        | Mock in unit tests. Skip-guard integration tests   |
| Live network            | Mock `fetch` and `node:dns`                        |
| Timezone                | Runs in `UTC` unless `TZ` overrides. Freeze time   |
| Locale                  | Pass explicit locales: `toLocaleString("en-US")`   |
| OS commands, separators | `node:path` helpers. Spawn `process.execPath`      |
| Case sensitivity        | Normalize paths and filenames explicitly           |

Never assume runner privilege because root and `CAP_DAC_OVERRIDE` bypass mode
bits in containers:

- Simulate `EACCES`/`EPERM` in unit tests with stubs, never via `chmod`.
- Never assert mode-bit denial in integration or end-to-end tests.
- Assert permission-setting behavior through `stat` mode values.

## Asynchronous

- Use `async`/`await` and avoid `done` callbacks.
- Always `await` `.resolves` and `.rejects` assertions.
- Await events through promises. Never poll or sleep:

```ts
test("emits drained after the last job completes", async () => {
  const queue = new JobQueue();
  const { promise: drained, resolve } = Promise.withResolvers<void>();
  queue.once("drained", resolve);

  queue.push(async () => {});
  await drained;

  expect(queue.size).toBe(0);
});
```

- Drive cancellation with `AbortController`. Never rely on real timeouts:

```ts
test("rejects with AbortError when the caller aborts", async () => {
  const controller = new AbortController();
  const pending = exportReport({ signal: controller.signal });

  controller.abort();

  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});
```

### Timeouts, retries, and repeats

- Set timeouts via the third argument (milliseconds) or `--timeout` (default
  `5000`).
- Never mask flakiness with `retry` (`{retry: n}`, `--retry`). Fix the root
  cause.
- Expose flakiness with `{repeats: n}` (runs `n + 1` times) or `--rerun-each=n`.
- `retry` and `repeats` conflict, so setting both fails the file.

```ts
test(
  "drains every job under concurrent pushes",
  async () => {
    const queue = new JobQueue();
    const { promise: drained, resolve } = Promise.withResolvers<void>();
    queue.once("drained", resolve);

    queue.push(async () => {});
    queue.push(async () => {});
    await drained;

    expect(queue.completed).toBe(2);
  },
  { repeats: 50 },
);
```

## Time and timers

Use fake timers for time-dependent logic. Never introduce real delays:

```ts
import { expect, jest, mock, test } from "bun:test";

test("retries the request after one second of backoff", () => {
  jest.useFakeTimers({ now: new Date("2026-01-01T00:00:00.000Z") });
  const send = mock();

  scheduleRetry(send, 1000);
  jest.advanceTimersByTime(999);
  expect(send).not.toHaveBeenCalled();

  jest.advanceTimersByTime(1);
  expect(send).toHaveBeenCalledTimes(1);
});
```

- `jest.useFakeTimers()` controls `setTimeout`, `setInterval`, and `Date`, and
  `{now}` sets the starting clock.
- Advance with `advanceTimersByTime`, `runOnlyPendingTimers`, or `runAllTimers`.
- `setSystemTime(date)` moves `Date` and `Intl` clocks without faking timers.
  `setSystemTime()` restores real time.
- Bun lacks `advanceTimersByTimeAsync` and `vi.setSystemTime`. Use
  `jest.setSystemTime` or `setSystemTime`.
- Zone-specific cases set `process.env.TZ` at runtime and restore it in
  `afterEach`.
- Pin the clock with `setSystemTime` before asserting order between timestamps.
  Two real clock reads can share a millisecond.

## Mocking

- Unit tests: mock every external process, I/O call, network request, and event
  source.
- Integration and end-to-end tests: use real dependencies and never mix in
  mocks.
- Prefer fakes over spies, spies over stubs.
- Restore every mock in the file that created it: `mock.restore()` in
  `afterEach`, or in `afterAll` for file-level spies.

### Fakes

Inject collaborators and pass working in-memory implementations:

```ts
class MemoryStore implements Store {
  readonly #items = new Map<string, string>();

  async get(key: string) {
    return this.#items.get(key);
  }

  async set(key: string, value: string) {
    this.#items.set(key, value);
  }
}

test("returns the stored value on lookup", async () => {
  const cache = new Cache(new MemoryStore());

  await cache.set("user:1", "Ada");

  expect(await cache.get("user:1")).toBe("Ada");
});
```

### Spies

`spyOn` records calls on an existing method. Chain a stub to block side effects:

```ts
test("fetches each profile once across repeated lookups", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ id: 1, name: "Ada" }),
  );
  const profiles = createProfileClient();

  await profiles.get(1);
  await profiles.get(1);

  expect(fetchSpy).toHaveBeenCalledTimes(1);
});
```

### Stubs

`mock(impl)` creates a tracked function. Program results with `mockReturnValue`,
`mockResolvedValue`, `mockRejectedValue`, `mockImplementation`, and their `Once`
variants:

```ts
test("reports unreadable config when the read fails with EACCES", async () => {
  const denied = Object.assign(new Error("permission denied"), {
    code: "EACCES",
  });
  const readFile = mock().mockRejectedValue(denied);

  await expect(loadConfig("app.json", { readFile })).rejects.toThrow(
    "unreadable config",
  );
  expect(readFile).toHaveBeenCalledWith("app.json", "utf8");
});
```

`jest.fn`, `vi.fn`, and `vi.spyOn` alias the native `APIs` for migrations.
Prefer `mock` and `spyOn`.

### Module mocks

Never use `mock.module()`: its replacement survives `mock.restore()` and leaks
into every later file sharing the process. Spy on the module namespace instead:

```ts
import * as fsPromises from "node:fs/promises";

afterEach(() => {
  mock.restore();
});

test("reports a listing fault as an inventory failure", async () => {
  spyOn(fsPromises, "readdir").mockRejectedValue(
    Object.assign(new Error("denied"), { code: "EACCES" }),
  );

  expect(await listBackups("/data")).toEqual({
    ok: false,
    error: "denied",
  });
});
```

- Bun updates live `ESM` bindings: static named imports and later dynamic
  imports both see the spy, and `mock.restore()` reverts it.
- Works for built-ins (`node:fs`), packages, and project modules.
- A spied class constructor runs its implementation as a plain call, so pass a
  factory: `.mockImplementation((options) => new FakeClient(options))`.

## Assertions

- Assert observable behavior—return values, output, state—never internals.
- Cover the happy path plus every distinct failure and cancellation path.
- Never duplicate existing coverage or assertions.
- Surface bad state as a failure:
  - `expect.assertions(n)` or `expect.hasAssertions()` in tests with callbacks
    or branches.
  - `expect.unreachable(message)` on paths that must never run.
  - Throw on missing fixtures. Never return before the assertions.

### Matcher selection

| Intent           | Matcher                                                   |
| :--------------- | :-------------------------------------------------------- |
| Identity, scalar | `toBe`                                                    |
| Deep equality    | `toEqual`. `toStrictEqual` also checks `undefined`, class |
| Partial objects  | `toMatchObject`, `expect.objectContaining`                |
| Dynamic values   | `expect.any(Type)`, `expect.stringMatching(pattern)`      |
| Errors           | `toThrow(ErrorClass)` or `toThrow("message")`             |
| Promises         | `await expect(promise).resolves` or `.rejects`            |
| Mock calls       | `toHaveBeenCalledWith(...)` over `toHaveBeenCalled()`     |
| Floats           | `toBeCloseTo(value, digits)`                              |
| Keys and values  | `toContainAllKeys`, `toContainValue`, `toContainValues`   |
| Unordered arrays | `toHaveLength(n)`, `toEqual(expect.arrayContaining(...))` |

Avoid `toBeTruthy` and `toBeDefined` when a precise expected value exists.

Bun's `toMatchObject` writes asymmetric matchers into the received object. Never
assert on shared values: code under test returns copies of module-level objects.

### Static types

`expectTypeOf` does nothing at runtime. `bun test --check` enforces it:

```ts
test("infers the normalized config shape", () => {
  expectTypeOf(normalizeConfig({ port: 80 })).toMatchObjectType<{
    port: number;
  }>();
});
```

## Snapshots

- Snapshot large, stable serialized output. Assert small values explicitly.
- Mask dynamic fields with asymmetric matchers:

```ts
test("serializes a new session with masked dynamic fields", () => {
  expect(createSession("ada")).toMatchSnapshot({
    id: expect.any(String),
    createdAt: expect.any(Date),
  });
});
```

- Review every diff before `bun test -u`, and commit `__snapshots__/` alongside
  tests.
- `CI=true` rejects new file and inline snapshots. Record them locally.

## Lifecycle hooks

| Placement        | Scope                  |
| :--------------- | :--------------------- |
| Preload file     | Every test in the run  |
| File top level   | Every test in the file |
| `describe` block | Tests in that block    |

Order: outer `beforeAll` → inner `beforeAll` → outer `beforeEach` → inner
`beforeEach` → test → inner `afterEach` → outer `afterEach` → `onTestFinished` →
inner `afterAll` → outer `afterAll`.

- A throwing `beforeAll` skips every test in its scope.
- A throwing `beforeEach` fails each test in its scope.
- `onTestFinished(fn)` registers cleanup for the current test. Concurrent tests
  reject it—use `test.serial`.

## Concurrency

- `test.concurrent`, `describe.concurrent`, or `--concurrent` run tests
  concurrently within a file, and `--max-concurrency` caps them (default `20`).
- Concurrent tests never share mutable state.
- `test.serial` opts a test out of concurrency.

## Output hygiene

- Never commit `console.*` calls or `debugger` statements in tests. Assert
  instead of printing.
- Capture intended output and assert on it:

```ts
test("warns when the config omits the port", () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});

  normalizeConfig({});

  expect(warn).toHaveBeenCalledWith(expect.stringContaining("port"));
});
```

- Spawn CLIs without blocking, then assert on `stdout` and `exitCode`:

```ts
const child = Bun.spawn([process.execPath, "src/cli.ts", "--version"], {
  stdout: "pipe",
});
const [stdout, exitCode] = await Promise.all([
  new Response(child.stdout).text(),
  child.exited,
]);
```

- Silence expected logs from code under test. A clean run prints the test report
  and nothing else.

## `DOM` testing

```bash
bun add -d @happy-dom/global-registrator @testing-library/dom @testing-library/react @testing-library/jest-dom
```

```toml
# bunfig.toml
[test]
preload = ["./test/happydom.ts", "./test/setup.ts"]
```

```ts
// test/happydom.ts
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register();
```

Register `jest-dom` matchers in `test/setup.ts`:

```ts
import { expect } from "bun:test";
import * as matchers from "@testing-library/jest-dom/matchers";

expect.extend(matchers);
```

Type the matchers:

```ts
// test/matchers.d.ts
import type { TestingLibraryMatchers } from "@testing-library/jest-dom/matchers";
import type { expect } from "bun:test";

declare module "bun:test" {
  interface Matchers<T>
    extends TestingLibraryMatchers<
      ReturnType<typeof expect.stringContaining>,
      T
    > {}
}
```

Scope `DOM` types per file with a triple-slash directive:

```tsx
/// <reference lib="dom" />

import { expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { Welcome } from "./welcome.tsx";

test("renders the greeting heading with the user name", () => {
  render(<Welcome name="Ada" />);

  expect(screen.getByRole("heading")).toHaveTextContent("Hello Ada");
});
```

Testing Library registers `cleanup` in `afterEach` automatically.

## Verification

Before writing tests, confirm their dependencies appear in `devDependencies`.
Before declaring a task done:

1. `bun test <file> --randomize --rerun-each=3` passes every run.
2. `bun test <file> -t "<name>"` runs each new or updated test.
3. `bun test --check` reports zero type errors.
4. `CI=true bun test --randomize` reports zero new failures. Its shared process
   surfaces cross-file leaks.
   - Replay a failure with the printed `--seed`. Fix the shared state, never pin
     the order.
5. Changed test files contain no `console.*`, `debugger`, `.only`, or `.skip`.
