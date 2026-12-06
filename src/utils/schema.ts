import {
  CWD_TARGET_DESCRIPTION,
  DRY_RUN_DESCRIPTION,
  JSON_OPTION_DESCRIPTION,
  PROVIDER_OPTION_DESCRIPTION,
  SETTINGS_FORCE_DESCRIPTION,
  SKILLS_FORCE_DESCRIPTION,
  SKILLS_TARGET_DESCRIPTION,
} from "./cliConstants.js";
import { extractErrorMessage } from "./errors.js";
import { loadProviderSettings, resolveProviderEntry } from "./settings.js";

/**
 * Resolve the settings-reported provider and model for the schema config block.
 *
 * Falls back to diagnostic text when settings cannot be loaded so the schema
 * stays printable without a configured provider.
 */
function resolveSchemaConfig(): { provider: string; model: string } {
  let provider = "unresolved";
  let model = "(settings.json required)";
  try {
    const settings = loadProviderSettings();
    const providerEntry = resolveProviderEntry(settings);
    provider = providerEntry.name;
    model =
      settings.model ?? providerEntry.defaultModel ?? "(required via --model)";
  } catch (error) {
    model = extractErrorMessage(error);
  }
  return { provider, model };
}

/** Declarative command surface: per-command usage, options, and outputs. */
const COMMANDS = {
  check: {
    when: "before any action — especially risky or irreversible ones; treat the verdict as a second opinion, never a halt",
    req: { "--goal": "str", "--plan": "str" },
    opt: {
      "--progress": "str",
      "--uncertainty": "str (repeatable)",
      "--context": "str",
      "--prompt": "str",
      "--provider": PROVIDER_OPTION_DESCRIPTION,
      "--model": "str",
      "--max-attempts":
        "int (refinement loop limit; fallback: settings.maxAttempts → 10)",
    },
    out: {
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
    },
    exit: {
      "0": "proceed=true",
      "2": "proceed=false or exhausted",
      "1": "error",
    },
  },
  learn: {
    when: "after completing a task; when a mistake, preference, or success is observed",
    req: { "--observation": "str (one sentence)", "--category": "str" },
    opt: {
      "--solution": "str (required unless --type preference)",
      "--type": "mistake|preference|success (default: mistake)",
    },
    out: {
      added: "bool",
      alreadyKnown: "bool",
      categoryCount: "int",
      topCategories: "[{category,count,recentExample}]",
    },
  },
  "constitution set": {
    when: "establish behavioral rules for the current session before work begins",
    req: { "--rule": "str (repeatable)" },
    out: { session: "str", rules: "[str]" },
  },
  "constitution reset": {
    when: "replace or clear all rules for the current session",
    req: {},
    opt: { "--rule": "str (repeatable, omit to clear all)" },
    out: { session: "str", rules: "[str]" },
  },
  session: {
    when: "inspect the active autosession ID for the current working directory",
    req: {},
    out: { session: "str" },
  },
  verify: {
    when: "preflight check before using vibe check in a new environment",
    req: {},
    opt: { "--provider": "str", "--model": "str" },
    out: {
      ok: "bool",
      provider: "str",
      model: "str",
      latency_ms: "int?",
      response: "str?",
      error: "str?",
    },
  },
  migrate: {
    when: "run database migrations and report schema migration state",
    req: {},
    opt: {},
    out: {
      applied: "[str]",
      pending: "[str]",
      ranAt: "ISO datetime str",
      status: "migrated|up-to-date",
    },
    exit: { "0": "success", "1": "error" },
  },
  "constitution get": {
    when: "inspect active rules before acting",
    req: {},
    out: { session: "str", rules: "[str]" },
  },
  prune: {
    when: "clean up stale or duplicate local data; always report candidates before deleting",
    req: {},
    opt: {
      "--learnings": "target stale learning entries",
      "--duplicates": "target duplicate learning entries",
      "--demos": "target demo-linked learning entries",
      "--sessions": "target stale sessions",
      "--age": "int=90 (days cutoff)",
      "--category": "str (filter by learning category)",
      "--overlap": "float=0.6 (0..1 duplicate threshold)",
      "--dry-run": "report candidates without deleting",
      "-y, --yes":
        "confirm deletion; without target flags, delete every target",
      "--json": JSON_OPTION_DESCRIPTION,
    },
    out: {
      dryRun: "bool",
      targets: "[str]",
      candidateCounts: "{learnings:int,duplicates:int,demos:int,sessions:int}",
      representativeDetails:
        "{learnings:[],duplicates:[],demos:[],sessions:[]}",
      backupPath: "str|null",
      deletedCounts: "{learnings:int,duplicates:int,demos:int,sessions:int}",
      skippedTargets: "[str]",
      failedTargets: "[{target:str,message:str}]",
    },
    exit: { "0": "success", "1": "error" },
  },
  doctor: {
    when: "diagnose and reclaim unreachable local state; provider-free and offline; apply only with --yes; bare --yes applies every target",
    req: {},
    opt: {
      "--vacuum": "reclaim free pages after the safety backup",
      "--purge-backups": "delete retired managed backups beyond retention",
      "--purge-legacy": "delete recorded legacy .bak copies",
      "--keep-backups": "int=5 newest managed backups retained (default: five)",
      "-y, --yes":
        "apply selected targets (all without target flags) after one safety backup",
      "--json": JSON_OPTION_DESCRIPTION,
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
  },
  "skills list": {
    when: "inspect bundled-skill drift against a harness skills directory without mutation",
    req: {},
    opt: {
      "--target": SKILLS_TARGET_DESCRIPTION,
      "--json": JSON_OPTION_DESCRIPTION,
    },
    out: {
      target: "absolute path str",
      skills: "[{name:str,status:missing|up-to-date|modified}]",
    },
    exit: { "0": "success", "1": "error" },
  },
  "skills install": {
    when: "opt-in copy of bundled skills into a harness skills directory",
    req: {},
    opt: {
      "--target": SKILLS_TARGET_DESCRIPTION,
      "--dry-run": "plan without writing staging or target files",
      "--force": SKILLS_FORCE_DESCRIPTION,
      "--json": JSON_OPTION_DESCRIPTION,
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
  },
  "guide list": {
    when: "inspect guide drift against a target directory without mutation",
    req: {},
    opt: {
      "--target": CWD_TARGET_DESCRIPTION,
      "--json": JSON_OPTION_DESCRIPTION,
    },
    out: {
      target: "absolute path str",
      status: "missing|identical|outdated",
    },
    exit: { "0": "success", "1": "error" },
  },
  "guide install": {
    when: "install or update the bundled guide into a target directory",
    req: {},
    opt: {
      "--target": CWD_TARGET_DESCRIPTION,
      "--dry-run": DRY_RUN_DESCRIPTION,
      "--json": JSON_OPTION_DESCRIPTION,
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
  },
  "settings install": {
    when: "install the bundled settings.example.json into the data root",
    req: {},
    opt: {
      "--dry-run": DRY_RUN_DESCRIPTION,
      "--force": SETTINGS_FORCE_DESCRIPTION,
      "--json": JSON_OPTION_DESCRIPTION,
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
  },
};

/**
 * Build the compact agent-facing schema for commands, outputs, and exits.
 *
 * The schema reports the settings-resolved provider and model so agents can
 * inspect runtime configuration without invoking an LLM request. Each call
 * returns caller-owned command definitions, so mutating one result never
 * corrupts later calls.
 */
export function buildSchema() {
  return {
    v: "1.0.0",
    data: "~/.vibe-cli/",
    errors: 'stderr {"error":"msg"} exit 1',
    config: resolveSchemaConfig(),
    commands: structuredClone(COMMANDS),
  };
}
