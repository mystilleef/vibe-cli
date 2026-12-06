import {
  type ActiveThinkingLevel,
  isThinkingActive,
  normalizeBaseUrl,
  type ThinkingLevel,
} from "./settings.js";

const ANTHROPIC_THINKING_BUDGETS: Record<
  ActiveThinkingLevel,
  2048 | 4096 | 8192 | 16384
> = {
  low: 2048,
  medium: 4096,
  high: 8192,
  xhigh: 16384,
};

export function mapAnthropicThinkingBudget(
  level: ActiveThinkingLevel,
): 2048 | 4096 | 8192 | 16384 {
  return ANTHROPIC_THINKING_BUDGETS[level];
}

/** Resolved Anthropic API connection parameters sourced from environment variables. */
export interface AnthropicConfig {
  /** Base URL with trailing slashes stripped; defaults to `https://api.anthropic.com`. */
  baseUrl: string;
  /** API key from `ANTHROPIC_API_KEY`; mutually exclusive with `authToken`. */
  apiKey?: string;
  /** OAuth bearer token from `ANTHROPIC_AUTH_TOKEN`; mutually exclusive with `apiKey`. */
  authToken?: string;
  /** Anthropic API version header; defaults to `2023-06-01`. */
  version: string;
}

/** Subset of config consumed by `buildAnthropicHeaders`. */
export interface AnthropicHeaderInput {
  apiKey?: string;
  authToken?: string;
  version: string;
  /** Optional beta feature flags; emitted as comma-joined `anthropic-beta`. */
  betas?: string[];
  /** Optional provider-specific headers (e.g. OpenCode session/user-agent); protocol headers take precedence. */
  extraHeaders?: Record<string, string>;
}

/** Options for calling the Anthropic Messages API. */
export interface AnthropicCallOptions {
  model: string;
  compiledPrompt: string;
  systemPrompt?: string;
  maxTokens?: number;
  temperature?: number;
  baseUrl?: string;
  apiKey?: string;
  authToken?: string;
  version?: string;
  /** Unified reasoning depth; active levels add `thinking` block, beta header, and enforce token/temperature rules. */
  thinking?: ThinkingLevel;
  /** Optional provider-specific headers forwarded on the HTTP request. */
  extraHeaders?: Record<string, string>;
}

/**
 * Build an `AnthropicConfig` from overrides and auth environment variables.
 *
 * Resolution order:
 * - Base URL: override → `https://api.anthropic.com` (trailing slashes stripped).
 * - Auth: `ANTHROPIC_API_KEY` preferred; falls back to `ANTHROPIC_AUTH_TOKEN`.
 * - Version: override → `2023-06-01`.
 *
 * Throws when neither `ANTHROPIC_API_KEY` nor `ANTHROPIC_AUTH_TOKEN` is set.
 */
export function resolveAnthropicConfig(
  overrides: Partial<AnthropicConfig> = {},
): AnthropicConfig {
  const baseUrl = normalizeBaseUrl(
    overrides.baseUrl ?? "https://api.anthropic.com",
  );
  const apiKey = overrides.apiKey ?? process.env["ANTHROPIC_API_KEY"];
  const authToken = overrides.authToken ?? process.env["ANTHROPIC_AUTH_TOKEN"];
  const version = overrides.version ?? "2023-06-01";

  if (!apiKey && !authToken) {
    throw new Error(
      'Anthropic configuration error: set ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN when using provider "anthropic".',
    );
  }

  return {
    baseUrl,
    version,
    ...(apiKey !== undefined && { apiKey }),
    ...(authToken !== undefined && { authToken }),
  };
}

/**
 * Construct HTTP headers for an Anthropic API request.
 *
 * Sets `content-type`, `anthropic-version`, and authentication.
 * When `apiKey` is present, uses `x-api-key`; otherwise falls back to
 * `Authorization: Bearer` with `authToken`.
 */
export function buildAnthropicHeaders({
  apiKey,
  authToken,
  version,
  betas,
  extraHeaders,
}: AnthropicHeaderInput): Record<string, string> {
  const headers: Record<string, string> = {
    ...extraHeaders,
    "content-type": "application/json",
    "anthropic-version": version,
  };
  if (apiKey) {
    headers["x-api-key"] = apiKey;
  } else if (authToken) {
    headers["authorization"] = `Bearer ${authToken}`;
  }
  if (betas !== undefined && betas.length > 0) {
    headers["anthropic-beta"] = betas.join(",");
  }
  return headers;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getStringProperty(
  value: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const property = value?.[key];
  return typeof property === "string" ? property : undefined;
}

function isAnthropicTextBlock(
  value: unknown,
): value is { type: "text"; text: string } {
  return (
    isRecord(value) &&
    value["type"] === "text" &&
    typeof value["text"] === "string"
  );
}

/**
 * Throw a descriptive error for a failed Anthropic API response.
 *
 * Includes the Anthropic request ID when available and maps common status codes
 * (401/403 → auth error, 429 → rate limit with retry-after) to specific messages.
 */
function throwAnthropicError(
  response: Response,
  parsedObject: Record<string, unknown> | undefined,
  rawText: string,
): never {
  const requestId =
    response.headers.get("anthropic-request-id") ||
    response.headers.get("x-request-id");
  const suffix = requestId ? ` (request id: ${requestId})` : "";
  const errorObject = isRecord(parsedObject?.["error"])
    ? parsedObject["error"]
    : undefined;
  const msg =
    getStringProperty(errorObject, "message") ??
    getStringProperty(parsedObject, "message") ??
    rawText.trim();

  if (response.status === 401 || response.status === 403) {
    throw new Error(
      `Anthropic auth failed (${response.status})${suffix}. Check ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN.`,
    );
  }
  if (response.status === 429) {
    const retry = response.headers.get("retry-after");
    throw new Error(
      `Anthropic rate limited (429)${suffix}.${retry ? ` Retry after ${retry}s.` : ""}`,
    );
  }
  throw new Error(
    `Anthropic error ${response.status}${suffix}. ${msg ?? ""}`.trim(),
  );
}

function extractAnthropicText(
  parsedObject: Record<string, unknown> | undefined,
): string {
  const content = Array.isArray(parsedObject?.["content"])
    ? parsedObject["content"]
    : [];
  const text = content.find(isAnthropicTextBlock)?.text;
  return (
    text ??
    getStringProperty(isRecord(content[0]) ? content[0] : undefined, "text") ??
    ""
  );
}

/**
 * Call the Anthropic Messages API directly via fetch.
 *
 * Uses `resolveAnthropicConfig` for base URL and auth, and `buildAnthropicHeaders`
 * for the required headers. System prompt is passed as a top-level field, not
 * embedded in the user message. Throws on non-2xx responses.
 */
export async function callAnthropic({
  model,
  compiledPrompt,
  systemPrompt,
  maxTokens = 1024,
  temperature,
  baseUrl,
  apiKey,
  authToken,
  version,
  thinking,
  extraHeaders,
}: AnthropicCallOptions): Promise<string> {
  const config = resolveAnthropicConfig({
    ...(baseUrl !== undefined && { baseUrl }),
    ...(apiKey !== undefined && { apiKey }),
    ...(authToken !== undefined && { authToken }),
    ...(version !== undefined && { version }),
  });

  const thinkingActive = isThinkingActive(thinking);
  const budgetTokens = thinkingActive
    ? mapAnthropicThinkingBudget(thinking)
    : undefined;

  const betas = thinkingActive ? ["thinking-1.0"] : undefined;
  const headers = buildAnthropicHeaders({
    ...config,
    ...(betas !== undefined && { betas }),
    ...(extraHeaders !== undefined && { extraHeaders }),
  });

  const effectiveTemperature = thinkingActive ? 1.0 : temperature;
  const effectiveMaxTokens = budgetTokens
    ? Math.max(maxTokens, budgetTokens + 1024)
    : maxTokens;

  const body: Record<string, unknown> = {
    model,
    max_tokens: effectiveMaxTokens,
    messages: [{ role: "user", content: compiledPrompt }],
    ...(effectiveTemperature !== undefined && {
      temperature: effectiveTemperature,
    }),
    ...(budgetTokens !== undefined && {
      thinking: { type: "enabled", budget_tokens: budgetTokens },
    }),
  };
  if (systemPrompt) body["system"] = systemPrompt;

  const response = await fetch(`${config.baseUrl}/v1/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  const rawText = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = undefined;
  }
  const parsedObject = isRecord(parsed) ? parsed : undefined;

  if (!response.ok) {
    throwAnthropicError(response, parsedObject, rawText);
  }
  return extractAnthropicText(parsedObject);
}
