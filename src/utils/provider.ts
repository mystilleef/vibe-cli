/**
 * Provider resolution and dispatch for LLM calls.
 *
 * Handles loading settings, resolving credentials, and dispatching to
 * provider-specific implementations (OpenAI, Anthropic, Gemini).
 */
import packageJson from "../../package.json" with { type: "json" };
import { callAnthropic } from "./anthropic.js";
import { resolveAutosession } from "./autosession.js";
import {
  isThinkingActive,
  loadProviderSettings,
  mapThinkingLevel,
  normalizeBaseUrl,
  type ProviderSettingsEntry,
  resolveProviderEntry,
  type ThinkingLevel,
} from "./settings.js";

/** Non-generic client identifier sent to providers that require coding-agent attribution. */
export const CLIENT_USER_AGENT = `vibe-cli/${packageJson.version}`;

/** True when `baseUrl` targets an HTTP(S) OpenCode (`opencode.ai`) endpoint. */
export function isOpenCodeBaseUrl(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === "opencode.ai" || host.endsWith(".opencode.ai");
  } catch {
    return false;
  }
}

/**
 * Build OpenCode-required headers for `sessionId`.
 *
 * OpenCode Go requires a stable per-session `x-opencode-session` header and a
 * non-generic `user-agent` identifying the calling agent.
 */
export function buildOpenCodeHeaders(
  sessionId: string,
): Record<string, string> {
  return {
    "user-agent": CLIENT_USER_AGENT,
    "x-opencode-session": sessionId,
  };
}

export interface ResolvedProviderCredentials {
  apiKey?: string;
  authToken?: string;
}

export interface ResolvedProviderAndModel {
  provider: ProviderSettingsEntry;
  model: string;
  credentials: ResolvedProviderCredentials;
}

export function resolveProviderAndModel(modelOverride?: {
  provider?: string;
  model?: string;
}): ResolvedProviderAndModel {
  const settings = loadProviderSettings();
  const provider = resolveProviderEntry(settings, modelOverride?.provider);
  const model =
    modelOverride?.model ?? settings.model ?? provider.defaultModel ?? "";

  if (!model) {
    throw new Error(`--model is required with provider ${provider.name}.`);
  }

  const apiKey = process.env[provider.envVar];
  if (provider.spec !== "anthropic") {
    if (!apiKey) {
      throw new Error(`${provider.envVar} is not set in the environment`);
    }
    return { provider, model, credentials: { apiKey } };
  }

  const authToken = provider.authTokenEnvVar
    ? process.env[provider.authTokenEnvVar]
    : undefined;
  if (!apiKey && !authToken) {
    const authMessage = provider.authTokenEnvVar
      ? `${provider.envVar} or ${provider.authTokenEnvVar}`
      : provider.envVar;
    throw new Error(`${authMessage} is not set in the environment`);
  }

  return {
    provider,
    model,
    credentials: {
      ...(apiKey !== undefined && { apiKey }),
      ...(authToken !== undefined && { authToken }),
    },
  };
}

interface GeminiCallOptions {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userContent: string;
  temperature?: number | undefined;
  baseUrl?: string | undefined;
  thinking?: ThinkingLevel | undefined;
  extraHeaders?: Record<string, string> | undefined;
}

/** Custom-endpoint calls require an explicit base URL. */
interface GeminiEndpointOptions extends GeminiCallOptions {
  baseUrl: string;
}

/** Text-part request payload shared by both Gemini transports. */
interface GeminiPromptPayload {
  contents: Array<{ role: "user"; parts: Array<{ text: string }> }>;
  systemInstruction: { parts: Array<{ text: string }> };
}

/** Build the request payload shared by both Gemini transports. */
function buildGeminiRequestPayload(
  systemPrompt: string,
  userContent: string,
): GeminiPromptPayload {
  return {
    contents: [{ role: "user", parts: [{ text: userContent }] }],
    systemInstruction: { parts: [{ text: systemPrompt }] },
  };
}

/** Build the sampling config shared by both Gemini transports. */
function buildGeminiSamplingConfig(
  temperature: number | undefined,
  thinking: ThinkingLevel | undefined,
): Record<string, unknown> {
  return {
    ...(temperature !== undefined && { temperature }),
    ...buildGeminiThinkingConfig(thinking),
  };
}

async function callGeminiCustomEndpoint({
  apiKey,
  model,
  systemPrompt,
  userContent,
  temperature,
  baseUrl,
  thinking,
  extraHeaders,
}: GeminiEndpointOptions): Promise<string> {
  const url = `${normalizeBaseUrl(baseUrl)}/models/${model}:generateContent`;
  const genConfig = buildGeminiSamplingConfig(temperature, thinking);
  const body = {
    ...buildGeminiRequestPayload(systemPrompt, userContent),
    ...(Object.keys(genConfig).length > 0 && { generationConfig: genConfig }),
  };
  const response = await fetch(url, {
    method: "POST",
    headers: {
      ...extraHeaders,
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Gemini error ${response.status}: ${raw.trim()}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Gemini returned non-JSON response: ${raw.trim()}`);
  }
  const parts =
    (
      parsed as {
        candidates?: {
          content?: { parts?: { text?: string; thought?: boolean }[] };
        }[];
      }
    )?.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((part) => !part.thought && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
  return text;
}

async function callGemini(options: GeminiCallOptions): Promise<string> {
  const {
    apiKey,
    model,
    systemPrompt,
    userContent,
    temperature,
    baseUrl,
    thinking,
  } = options;
  // Custom endpoints (e.g. opencode.ai) append /models/{model}:generateContent
  // directly to baseUrl instead of relying on the path hardcoded in @google/genai.
  if (baseUrl !== undefined) {
    return callGeminiCustomEndpoint({ ...options, baseUrl });
  }
  const { GoogleGenAI } = await import("@google/genai");
  const client = new GoogleGenAI({ apiKey });
  const { contents, systemInstruction } = buildGeminiRequestPayload(
    systemPrompt,
    userContent,
  );
  const config: Record<string, unknown> = {
    systemInstruction,
    ...buildGeminiSamplingConfig(temperature, thinking),
  };
  const response = await client.models.generateContent({
    model,
    contents,
    config,
  });
  return response.text ?? "";
}

function resolveProviderTemperature(
  providerTemperature: number | null | undefined,
  defaultTemperature: number,
): number | undefined {
  return providerTemperature === null
    ? undefined
    : (providerTemperature ?? defaultTemperature);
}

function requireApiKey(credentials: ResolvedProviderCredentials): string {
  if (!credentials.apiKey) {
    throw new Error("Resolved provider API key is unavailable.");
  }
  return credentials.apiKey;
}

/** Build Gemini thinking config when thinking is active. */
function buildGeminiThinkingConfig(
  thinking: ThinkingLevel | undefined,
):
  | { thinkingConfig: { thinkingLevel: "low" | "medium" | "high" } }
  | undefined {
  if (!isThinkingActive(thinking)) return undefined;
  return { thinkingConfig: { thinkingLevel: mapThinkingLevel(thinking) } };
}

/** Detect o-series models (`^o\\d`) that reject `temperature` and `max_tokens`. */
function isOModel(model: string): boolean {
  return /^o\d/.test(model);
}

interface OpenAICompatOptions {
  baseURL: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userContent: string;
  temperature?: number;
  thinking?: ThinkingLevel;
  maxTokens?: number;
  extraHeaders?: Record<string, string>;
}

async function callOpenAICompat({
  baseURL,
  apiKey,
  model,
  systemPrompt,
  userContent,
  temperature,
  thinking,
  maxTokens,
  extraHeaders,
}: OpenAICompatOptions): Promise<string> {
  const { OpenAI } = await import("openai");
  const client = new OpenAI({
    apiKey,
    baseURL: normalizeBaseUrl(baseURL),
    ...(extraHeaders !== undefined && { defaultHeaders: extraHeaders }),
  });
  const oModel = isOModel(model);
  const tokenParam = oModel ? "max_completion_tokens" : "max_tokens";
  const response = await client.chat.completions.create({
    model,
    messages: [
      { role: "system" as const, content: systemPrompt },
      { role: "user" as const, content: userContent },
    ],
    ...(!oModel && temperature !== undefined && { temperature }),
    ...(maxTokens !== undefined && { [tokenParam]: maxTokens }),
    ...(isThinkingActive(thinking) && {
      reasoning_effort: mapThinkingLevel(thinking),
    }),
  });
  return response.choices[0]?.message.content || "";
}

/**
 * Dispatch an LLM call to the resolved provider.
 *
 * Passes system and user prompts as distinct arguments to every provider.
 * OpenCode endpoints also receive the current directory's autosession id, so
 * those calls refresh (or create) that autosession. Vendor headers never reach
 * other providers. Throws on unknown protocol specs.
 */
export async function callProvider(
  provider: ProviderSettingsEntry,
  credentials: ResolvedProviderCredentials,
  model: string,
  systemPrompt: string,
  userContent: string,
  temperature = 0.1,
  maxTokens?: number,
): Promise<string> {
  const resolvedTemp = resolveProviderTemperature(
    provider.temperature,
    temperature,
  );
  const extraHeaders = isOpenCodeBaseUrl(provider.baseUrl)
    ? buildOpenCodeHeaders(resolveAutosession().id)
    : undefined;

  const spec = provider.spec;

  if (spec === "openai") {
    return callOpenAICompat({
      baseURL: provider.baseUrl ?? "",
      apiKey: requireApiKey(credentials),
      model,
      systemPrompt,
      userContent,
      ...(resolvedTemp !== undefined && { temperature: resolvedTemp }),
      ...(provider.thinking !== undefined && { thinking: provider.thinking }),
      ...(maxTokens !== undefined && { maxTokens }),
      ...(extraHeaders !== undefined && { extraHeaders }),
    });
  }

  if (spec === "anthropic") {
    return callAnthropic({
      model,
      systemPrompt,
      compiledPrompt: userContent,
      ...(resolvedTemp !== undefined && { temperature: resolvedTemp }),
      ...(provider.baseUrl !== undefined && { baseUrl: provider.baseUrl }),
      ...(provider.apiVersion !== undefined && {
        version: provider.apiVersion,
      }),
      ...(credentials.apiKey !== undefined && { apiKey: credentials.apiKey }),
      ...(credentials.authToken !== undefined && {
        authToken: credentials.authToken,
      }),
      ...(provider.thinking !== undefined && { thinking: provider.thinking }),
      ...(extraHeaders !== undefined && { extraHeaders }),
    });
  }

  if (spec === "gemini") {
    return callGemini({
      apiKey: requireApiKey(credentials),
      model,
      systemPrompt,
      userContent,
      temperature: resolvedTemp,
      baseUrl: provider.baseUrl,
      thinking: provider.thinking,
      extraHeaders,
    });
  }

  throw new Error(
    `Unknown spec '${spec}'. Valid values: openai, anthropic, gemini`,
  );
}
