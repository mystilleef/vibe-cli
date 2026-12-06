---
name: vibe-learn
description: >-
  Records observed mistakes, successes, and user preferences with `vibe learn`
  after task outcomes. Use after errors, user corrections, explicit praise,
  reusable wins, or preference discoveries persisting across sessions.
user-invocable: true
argument-hint: "<observed outcome>"
---

# Vibe learn

## When to use

- Task concludes with an error, failed assumption, broken command, or user
  correction.
- Task produces a reusable success, explicit praise, or validated technique.
- User states a durable preference, constraint, or workflow expectation.

Skip speculative, temporary, or context-bound observations.

## Goal

- Record observed, durable lessons in the local vibe log.
- Append one concise, structured entry via `vibe learn` enabling future session
  reuse.

## Input

- Observed outcome, correction, preference, or success.
- Optional category label, user-supplied or domain-inferred.
- Solution, fix, prevention, or success factor (optional for preferences).

## Workflow

1. **GATE**—Guard preconditions, skipping runs lacking a concrete outcome or
   explicit feedback:
   - Skip generic, speculative, temporary, or context-bound observations.
   - Run `vibe schema` once per session, treating its output as authoritative
     for commands, options, outputs, and exit codes.

2. **ORIENT**—Anchor goal before execution:
   - Goal: append one durable lesson to the vibe log.
   - Immutable state: existing log entries.

3. **PLAN**—Construct structured learning payload:
   - Classify outcome type (`mistake`, `success`, or `preference`).
   - Select short category label (`testing`, `release`, `tooling`,
     `preferences`, or project name).
   - Draft single-sentence `--observation` and, unless `preference`,
     `--solution`.
   - Screen both drafts against the `Constraints` exclusions.

4. **ACT**—Run
   `vibe learn --observation <text> --category <name> --type <type> [--solution <text>]`.

5. **VERIFY**—Inspect CLI output JSON, confirming `added: true` or
   `alreadyKnown: true`.

6. **PERSIST**—Confirm local database record insertion.

7. **REPORT**—Emit confirmation of added entry or existing duplicate state.

## Directives

- Optimize all operations for agent, token, and context efficiency.
- Prefer one high-signal lesson over noisy entries.
- Preserve exact user wording when recording preferences.
- **IMPORTANT:** Return the result to the caller.

## Constraints

- Never invoke `vibe learn` before task completion.
- Exclude speculation, guesses, private chain-of-thought, credentials, secrets,
  or sensitive data.
- Limit each call to one lesson.
- Never duplicate live `vibe schema` output in this skill.
- Never invoke `vibe constitution` or `vibe check` inside this skill.

## Verification

- `vibe schema` ran once before executing `vibe` commands.
- Entry reflects an observed mistake, success, or preference.
- Entry contains one concise observation and, except for a preference, one
  solution.
- Output confirms entry addition or known duplicate status.
- Zero sensitive data entered the vibe store.
- No `vibe constitution` or `vibe check` invocation ran.
