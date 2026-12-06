import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { buildSchema } from "../src/utils/schema.js";
import { SETTINGS_FILE_MISSING_ERROR } from "../src/utils/settings.js";
import { writeSettings as writeSettingsShared } from "./helpers/mockSettings.js";
import { createTempHome, type TempHomeContext } from "./helpers/tempHome.js";

let tempHome: TempHomeContext;

async function writeSettings(value: unknown): Promise<void> {
  await writeSettingsShared(tempHome, value);
}

function validSettings(overrides: Record<string, unknown> = {}) {
  return {
    provider: "gemini",
    providers: [
      { name: "gemini", spec: "gemini", envVar: "GEMINI_API_KEY" },
      {
        name: "openai",
        spec: "openai",
        envVar: "OPENAI_API_KEY",
        baseUrl: "https://api.openai.com/v1",
        defaultModel: "gpt-4o-mini",
      },
    ],
    ...overrides,
  };
}

beforeEach(async () => {
  tempHome = await createTempHome();
});

afterEach(async () => {
  await tempHome.cleanup();
});

describe("buildSchema", () => {
  test("returns settings provider name and model on success", async () => {
    await writeSettings(validSettings({ model: "global-model" }));

    const schema = buildSchema();

    expect(schema.config.provider).toBe("gemini");
    expect(schema.config.model).toBe("global-model");
    expect(schema.v).toBe("1.0.0");
    expect(schema.data).toBe("~/.vibe-cli/");
    expect(schema.commands.check).toBeDefined();
    expect(schema.commands).not.toHaveProperty("tldr");
  });

  test("uses provider defaultModel when settings model absent", async () => {
    await writeSettings(validSettings());

    const schema = buildSchema();

    expect(schema.config.provider).toBe("gemini");
    expect(schema.config.model).toBe("(required via --model)");
  });

  test("uses settings model over provider defaultModel", async () => {
    await writeSettings(
      validSettings({ provider: "openai", model: "override-model" }),
    );

    const schema = buildSchema();

    expect(schema.config.provider).toBe("openai");
    expect(schema.config.model).toBe("override-model");
  });

  test("uses provider defaultModel when settings model absent for named provider", async () => {
    await writeSettings(validSettings({ provider: "openai" }));

    const schema = buildSchema();

    expect(schema.config.provider).toBe("openai");
    expect(schema.config.model).toBe("gpt-4o-mini");
  });

  test("reports error message when settings file missing", async () => {
    const schema = buildSchema();

    expect(schema.config.provider).toBe("unresolved");
    expect(schema.config.model).toBe(SETTINGS_FILE_MISSING_ERROR);
  });

  test("reports error message when settings malformed", async () => {
    await writeSettings("{not-json");

    const schema = buildSchema();

    expect(schema.config.provider).toBe("unresolved");
    expect(schema.config.model).toContain("Malformed JSON");
  });

  test("reports error when active provider not in settings", async () => {
    await writeSettings(validSettings({ provider: "missing" }));

    const schema = buildSchema();

    expect(schema.config.provider).toBe("unresolved");
    expect(schema.config.model).toContain("Provider 'missing' not found");
  });

  test("returns caller-owned command definitions on every call", () => {
    const first = buildSchema();
    first.commands.check.when = "mutated";

    expect(buildSchema().commands.check.when).not.toBe("mutated");
  });

  test("schema contains all expected command definitions", async () => {
    await writeSettings(validSettings());

    const schema = buildSchema();
    const commands = Object.keys(schema.commands);

    expect(commands).toContain("check");
    expect(commands).toContain("learn");
    expect(commands).toContain("constitution set");
    expect(commands).toContain("constitution get");
    expect(commands).toContain("constitution reset");
    expect(commands).toContain("session");
    expect(commands).toContain("verify");
    expect(commands).toContain("prune");
    expect(commands).toContain("doctor");
    expect(commands).toContain("migrate");
    expect(commands).toContain("skills list");
    expect(commands).toContain("skills install");
    expect(commands).toContain("settings install");
    expect(commands).not.toContain("list");
  });

  test("skills commands define flags, payloads, and exit codes", async () => {
    await writeSettings(validSettings());

    const schema = buildSchema();
    const list = schema.commands["skills list"];
    const install = schema.commands["skills install"];

    expect(list).toMatchObject({
      when: expect.any(String),
      req: {},
      opt: {
        "--target": "path (default: ~/.agents/skills)",
        "--json": "Emit machine-readable JSON instead of pretty text",
      },
      out: {
        target: "absolute path str",
        skills: "[{name:str,status:missing|up-to-date|modified}]",
      },
      exit: {
        "0": "success",
        "1": "error",
      },
    });
    expect(install).toMatchObject({
      when: expect.any(String),
      req: {},
      opt: {
        "--target": "path (default: ~/.agents/skills)",
        "--dry-run": "plan without writing staging or target files",
        "--force":
          "replace every existing bundled target, including hash matches",
        "--json": "Emit machine-readable JSON instead of pretty text",
      },
      out: {
        target: "absolute path str",
        dryRun: "bool",
        force: "bool",
        ok: "bool",
        skills:
          "[{name:str,status:missing|up-to-date|modified,action:would-install|would-replace|installed|replaced|unchanged|blocked|failed,error?:str}]",
      },
      exit: {
        "0": "success",
        "2": "blocked (modified targets without --force) or failed (partial copy error)",
        "1": "error",
      },
    });
  });

  test("guide commands define flags, payloads, and exit codes", async () => {
    await writeSettings(validSettings());

    const schema = buildSchema();
    const list = schema.commands["guide list"];
    const install = schema.commands["guide install"];

    expect(list).toMatchObject({
      when: expect.any(String),
      req: {},
      opt: {
        "--target": "path (default: cwd)",
        "--json": "Emit machine-readable JSON instead of pretty text",
      },
      out: {
        target: "absolute path str",
        status: "missing|identical|outdated",
      },
      exit: {
        "0": "success",
        "1": "error",
      },
    });
    expect(install).toMatchObject({
      when: expect.any(String),
      req: {},
      opt: {
        "--target": "path (default: cwd)",
        "--dry-run": "plan without writing target files",
        "--json": "Emit machine-readable JSON instead of pretty text",
      },
      out: {
        target: "absolute path str",
        dryRun: "bool",
        ok: "bool",
        status: "missing|identical|outdated",
        action:
          "would-install|would-replace|would-skip|installed|replaced|skipped",
      },
      exit: {
        "0": "success",
        "1": "error",
      },
    });
  });

  test("settings install command defines flags, payloads, and exit codes", async () => {
    await writeSettings(validSettings());

    const schema = buildSchema();
    const install = schema.commands["settings install"];

    expect(install).toMatchObject({
      when: expect.any(String),
      req: {},
      opt: {
        "--dry-run": "plan without writing target files",
        "--force": "replace existing settings.json",
        "--json": "Emit machine-readable JSON instead of pretty text",
      },
      out: {
        destination: "absolute path str",
        dryRun: "bool",
        force: "bool",
        ok: "bool",
        status: "missing|present",
        action:
          "would-install|would-replace|would-skip|installed|replaced|skipped",
      },
      exit: {
        "0": "success",
        "1": "error",
      },
    });
  });

  test("doctor command defines flags, payloads, and exit codes", async () => {
    await writeSettings(validSettings());

    const schema = buildSchema();
    const doctor = schema.commands.doctor;

    expect(doctor).toMatchObject({
      when: "diagnose and reclaim unreachable local state; provider-free and offline; apply only with --yes; bare --yes applies every target",
      req: {},
      opt: {
        "--vacuum": "reclaim free pages after the safety backup",
        "--purge-backups": "delete retired managed backups beyond retention",
        "--purge-legacy": "delete recorded legacy .bak copies",
        "--keep-backups":
          "int=5 newest managed backups retained (default: five)",
        "-y, --yes":
          "apply selected targets (all without target flags) after one safety backup",
        "--json": "Emit machine-readable JSON instead of pretty text",
      },
      out: {
        dryRun: "bool",
        targets:
          "[str] selected targets in canonical order, all under bare --yes",
        findings:
          "{integrityCheck,foreignKeyCheck,freelistCount,excessBackups,latestBackupPath,legacyBackups,strandedOriginals} pre-application values; excessBackups counts the pending safety backup when targets include purgeBackups",
        backupPath: "str|null one safety backup path created before apply",
        appliedCounts:
          "{vacuum:int reclaimed pages,purgeBackups:int files,purgeLegacy:int files}",
        skippedTargets: "[str]",
        failedTargets: "[{target:str,message:str}]",
      },
      exit: {
        "0": "healthy report or apply, including harmless no-ops",
        "1": "unhealthy diagnostics, backup/target failure, or operational error",
      },
    });
    expect(Object.keys(doctor.opt).sort()).toEqual(
      [
        "--vacuum",
        "--purge-backups",
        "--purge-legacy",
        "--keep-backups",
        "-y, --yes",
        "--json",
      ].sort(),
    );
    expect(doctor.out.failedTargets).toContain("message");
    expect(doctor.out.findings).toContain("pre-application");
    expect(doctor.out.backupPath).toContain("safety backup");
  });

  test("prune command documents bare confirmation and report-first guidance", async () => {
    await writeSettings(validSettings());

    const prune = buildSchema().commands.prune;

    expect(prune.when).toBe(
      "clean up stale or duplicate local data; always report candidates before deleting",
    );
    expect(prune.opt["-y, --yes"]).toBe(
      "confirm deletion; without target flags, delete every target",
    );
    expect(prune.opt["--json"]).toBe(
      "Emit machine-readable JSON instead of pretty text",
    );
    expect(Object.keys(prune.opt).sort()).toEqual(
      [
        "--learnings",
        "--duplicates",
        "--demos",
        "--sessions",
        "--age",
        "--category",
        "--overlap",
        "--dry-run",
        "-y, --yes",
        "--json",
      ].sort(),
    );
  });

  test("prune command describes failedTargets with the emitted message field", async () => {
    await writeSettings(validSettings());

    const prune = buildSchema().commands.prune;

    expect(prune.out.failedTargets).toBe("[{target:str,message:str}]");
  });

  test("check command schema documents complete feedback-fault output fields", async () => {
    await writeSettings(validSettings());

    const schema = buildSchema();
    const check = schema.commands.check;

    expect(check.when).toBeDefined();
    expect(check.req["--goal"]).toBe("str");
    expect(check.req["--plan"]).toBe("str");
    expect(check.opt["--provider"]).toBe("settings provider entry name");
    expect(check.out).toEqual({
      proceed: "bool",
      confidence: "float",
      reason: "str",
      feedback: "str",
      plan: "str (final approved or last plan)",
      attempts: "int",
      exhausted: "bool?",
      feedbackFault:
        "bool? (mentor feedback generation faulted; exhausted also true)",
      diagnostic: "str? (provider error on feedback fault)",
    });
    expect(check.exit).toEqual({
      "0": "proceed=true",
      "2": "proceed=false or exhausted",
      "1": "error",
    });
  });
});
