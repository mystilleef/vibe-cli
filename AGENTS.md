# Agent

## Rules

- **MANDATORY:** Consult `ORIENT.md` before editing/writing code.
- When practical, only write testable, asynchronous, non-blocking code.
- After edits: run `bun check`.
- After task completion: run `bun verify`.

### Testing

- Read `TESTING.md` before writing tests.

### Commit

- **Never** stage or commit `*-proposal.md` files.
- **Never** stage or commit `code-review-report.yaml`.

## Gotchas

- Never commit or track `proposals/`.
- Tests run under a `HOME` guard (`tests/setup.ts` →
  `tests/helpers/homeGuard.ts`). Create a temp home
  (`createTempHome`, `createTempHarness` in `tests/helpers/tempHome.ts`)
  before touching `~/.vibe-cli`. Clean several with `cleanupTempHomes`.
- Spawn the CLI through `runChild` (`tests/helpers/childProcess.ts`).
  `testHygiene.test.ts` rejects blocking calls such as `spawnSync`.

## Commands

- `bun check`—type-check, auto-fix trivial lint
- `bun coverage`—full test suite
- `bun verify`—comprehensive verification

### Constraints

Run scripts exactly as named. **Never** expand internals or pipe `bun`
commands—redirect output to a file first, then inspect:

```sh
# Forbidden — causes freezes
bun test 2>&1 | head -n 10
bun test | tail -n 10

# Approved
bun test > tmp.txt && cat tmp.txt | head -n 10
bun verify
```

## Workflow

**CI:** `bun verify`
