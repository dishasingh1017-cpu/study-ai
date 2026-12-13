import { z } from 'zod';

export type AiRole = 'chat_intent' | 'notes' | 'practice';

export interface NexusMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface NexusToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface NexusToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface ModelScoreEntry {
  modelId: string;
  score: number;
  supportsTools: boolean;
  basicReplyOk: boolean;
  hinglishOk: boolean;
  jsonSuccessRate: number;
  practiceOk: boolean;
  longNotesOk: boolean;
  avgLatencyMs: number;
  passed: boolean;
}

export interface AiModelsReport {
  overallStatus: 'Healthy' | 'Slow' | 'Unavailable';
  activeModel: string;
  roleChains: Record<AiRole, string[]>;
  models: Record<string, ModelScoreEntry>;
  lastChecked: string;
  discoverySource: 'api' | 'env' | 'none';
  discoveryMessage?: string;
  authError?: boolean;
}

export class AiUnavailableError extends Error {
  constructor(message = 'Assistant is taking a short break, you can still add tasks manually') {
    super(message);
    this.name = 'AiUnavailableError';
  }
}

interface CircuitState {
  consecutiveFailures: number;
  unhealthyUntilMs: number;
}

const CIRCUIT_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 15 * 60 * 1000;
const circuitBreakers = new Map<string, CircuitState>();

let cachedReport: AiModelsReport | null = null;

export function setCachedAiReport(report: AiModelsReport): void {
  cachedReport = report;
}

export function getCachedAiReport(): AiModelsReport | null {
  return cachedReport;
}

if (!process.env.TZ || process.env.TZ !== 'Asia/Kolkata') {
  process.env.TZ = 'Asia/Kolkata';
}

let activeResolvedBaseUrl = '';

export function normalizeNexusBaseUrl(rawUrl: string): string {
  let clean = rawUrl.trim().replace(/\/+$/, '');
  clean = clean.replace(/\/chat\/completions$/i, '');
  clean = clean.replace(/\/models$/i, '');
  return clean.replace(/\/+$/, '');
}

export function getEffectiveNexusModelsEnv(rawModels = process.env.NEXUS_MODELS ?? ''): string[] {
  const trimmed = rawModels.trim();
  if (!trimmed || trimmed.toLowerCase() === 'auto') {
    return [];
  }
  return trimmed
    .split(',')
    .map((m) => m.trim())
    .filter((m) => Boolean(m) && m.toLowerCase() !== 'auto');
}

function getNexusConfig(): { baseUrl: string; apiKey: string; envModels: string[] } {
  const baseUrl = activeResolvedBaseUrl || normalizeNexusBaseUrl(process.env.NEXUS_API_BASE_URL ?? '');
  const apiKey = (process.env.NEXUS_API_KEY ?? '').trim();
  const envModels = getEffectiveNexusModelsEnv();
  return { baseUrl, apiKey, envModels };
}

export function isNexusConfigured(): boolean {
  const { baseUrl, apiKey } = getNexusConfig();
  return Boolean(baseUrl && apiKey);
}

export function getNexusBaseUrlVariants(normalizedBaseUrl: string): string[] {
  if (!normalizedBaseUrl) return [];
  const variants = [normalizedBaseUrl];
  if (/\/v1$/i.test(normalizedBaseUrl)) {
    variants.push(normalizedBaseUrl.replace(/\/v1$/i, ''));
  } else {
    variants.push(`${normalizedBaseUrl}/v1`);
  }
  return Array.from(new Set(variants.filter(Boolean)));
}

const NON_CHAT_MODEL_REGEX =
  /(embedding|embed|dall-e|imagen|image-gen|whisper|tts|audio|speech|moderation|rerank|flux|sdxl|midjourney|sora|veo|lyria|vision-only)/i;

export function filterChatModels(ids: string[]): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    if (NON_CHAT_MODEL_REGEX.test(id)) continue;
    seen.add(id);
    valid.push(id);
  }
  return valid;
}

export interface NexusDiscoveryResult {
  models: string[];
  source: 'api' | 'env' | 'none';
  reachable: boolean;
  authError: boolean;
  resolvedVariant?: string;
  message: string;
}

/**
 * Discovers available chat models from Nexus AI GET /models,
 * trying normalized base URL and with/without /v1 variants before checking NEXUS_MODELS fallback.
 * Never crashes or leaks API keys.
 */
export async function discoverNexusModels(timeoutMs = 12_000): Promise<NexusDiscoveryResult> {
  const normalized = normalizeNexusBaseUrl(process.env.NEXUS_API_BASE_URL ?? '');
  const { apiKey, envModels } = getNexusConfig();

  if (!normalized || !apiKey) {
    return {
      models: [],
      source: 'none',
      reachable: false,
      authError: false,
      message: 'NEXUS_API_BASE_URL or NEXUS_API_KEY is missing in environment variables.',
    };
  }

  const variants = getNexusBaseUrlVariants(normalized);
  let sawAuthError = false;
  let sawNotFoundOrInvalid = false;

  for (const variant of variants) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const resp = await fetch(`${variant}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (resp.status === 401 || resp.status === 403) {
        sawAuthError = true;
        console.error(`[NexusClient] Authentication rejected (${resp.status}) on GET /models.`);
        continue;
      }

      if (resp.ok) {
        const data = (await resp.json()) as {
          data?: Array<{ id?: string }>;
          models?: Array<{ id?: string } | string>;
        };
        const rawList: string[] = [];
        if (Array.isArray(data.data)) {
          for (const item of data.data) {
            if (item?.id) rawList.push(item.id);
          }
        } else if (Array.isArray(data.models)) {
          for (const item of data.models) {
            if (typeof item === 'string') rawList.push(item);
            else if (item?.id) rawList.push(item.id);
          }
        }
        const filtered = filterChatModels(rawList);
        if (filtered.length > 0) {
          activeResolvedBaseUrl = variant;
          const variantLabel = variant === normalized ? 'primary base URL' : 'with/without /v1 variant';
          return {
            models: filtered,
            source: 'api',
            reachable: true,
            authError: false,
            resolvedVariant: variantLabel,
            message: `Discovered ${filtered.length} chat model(s) from Nexus /models (${variantLabel}).`,
          };
        }
        sawNotFoundOrInvalid = true;
      } else {
        sawNotFoundOrInvalid = true;
        console.error(`[NexusClient] GET /models returned HTTP ${resp.status}.`);
      }
    } catch (err) {
      sawNotFoundOrInvalid = true;
      console.error('[NexusClient] GET /models request failed:', err instanceof Error ? err.message : err);
    } finally {
      clearTimeout(timer);
    }
  }

  if (sawAuthError) {
    const fallback = filterChatModels(envModels);
    if (fallback.length > 0) {
      return {
        models: fallback,
        source: 'env',
        reachable: false,
        authError: true,
        message: 'Nexus returned 401/403 (API key or base URL is probably wrong). Trying NEXUS_MODELS fallback list.',
      };
    }
    return {
      models: [],
      source: 'none',
      reachable: false,
      authError: true,
      message: 'Nexus returned 401/403: your NEXUS_API_KEY or NEXUS_API_BASE_URL is probably wrong.',
    };
  }

  const fallback = filterChatModels(envModels);
  if (fallback.length > 0) {
    return {
      models: fallback,
      source: 'env',
      reachable: false,
      authError: false,
      message: 'Nexus GET /models failed across base URL variants; using real model names from NEXUS_MODELS.',
    };
  }

  return {
    models: [],
    source: 'none',
    reachable: false,
    authError: false,
    message: sawNotFoundOrInvalid
      ? 'Nexus did not return a model list. Please add real model names to NEXUS_MODELS (comma separated).'
      : 'Nexus did not return a model list. Please add real model names to NEXUS_MODELS (comma separated).',
  };
}

function isCircuitOpen(modelId: string): boolean {
  const state = circuitBreakers.get(modelId);
  if (!state) return false;
  if (Date.now() < state.unhealthyUntilMs) {
    return true;
  }
  // Cooldown expired — allow automatic re-test
  circuitBreakers.delete(modelId);
  return false;
}

function recordModelSuccess(modelId: string): void {
  circuitBreakers.delete(modelId);
}

function recordModelFailure(modelId: string): void {
  const current = circuitBreakers.get(modelId) ?? {
    consecutiveFailures: 0,
    unhealthyUntilMs: 0,
  };
  current.consecutiveFailures += 1;
  if (current.consecutiveFailures >= CIRCUIT_THRESHOLD) {
    current.unhealthyUntilMs = Date.now() + CIRCUIT_COOLDOWN_MS;
    console.warn(`[NexusClient] Circuit breaker opened for ${modelId} for 15 minutes.`);
  }
  circuitBreakers.set(modelId, current);
}

export function extractJsonSubstring(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) return fenced[1].trim();

  const firstObj = trimmed.indexOf('{');
  const firstArr = trimmed.indexOf('[');
  const start =
    firstObj !== -1 && firstArr !== -1
      ? Math.min(firstObj, firstArr)
      : Math.max(firstObj, firstArr);
  if (start === -1) return trimmed;

  const isArray = trimmed[start] === '[';
  const end = trimmed.lastIndexOf(isArray ? ']' : '}');
  if (end > start) {
    return trimmed.slice(start, end + 1);
  }
  return trimmed;
}

class HttpStatusError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  maxAttempts = 2,
): Promise<Record<string, unknown>> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { ...init, signal: controller.signal });
      if (resp.status === 429 || resp.status >= 500) {
        const bodyText = await resp.text().catch(() => '');
        throw new HttpStatusError(resp.status, `HTTP ${resp.status}: ${bodyText.slice(0, 200)}`);
      }
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        throw new HttpStatusError(resp.status, `HTTP ${resp.status}: ${bodyText.slice(0, 200)}`);
      }
      return (await resp.json()) as Record<string, unknown>;
    } catch (err) {
      lastError = err;
      const isRetryable =
        (err instanceof HttpStatusError && (err.status === 429 || err.status >= 500)) ||
        (err instanceof Error && err.name === 'AbortError');
      if (isRetryable && attempt + 1 < maxAttempts) {
        const backoffMs = Math.min(2500, 400 * Math.pow(2, attempt));
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

interface RawCompletionResult {
  text: string;
  toolCalls: NexusToolCall[];
  latencyMs: number;
}

/**
 * Performs a single model call against Nexus AI /chat/completions.
 * Supports OpenAI tool calling or structured JSON prompt mode.
 */
export async function invokeSingleModel(params: {
  modelId: string;
  system: string;
  messages: NexusMessage[];
  tools?: NexusToolDefinition[];
  useTools?: boolean;
  jsonSchemaDescription?: string;
  temperature?: number;
  timeoutMs?: number;
}): Promise<RawCompletionResult> {
  const { baseUrl, apiKey } = getNexusConfig();
  if (!baseUrl || !apiKey) {
    throw new AiUnavailableError();
  }

  const startedAt = Date.now();
  const formattedMessages: Array<{ role: string; content: string }> = [];

  let effectiveSystem = params.system;
  if (params.jsonSchemaDescription && !params.useTools) {
    effectiveSystem = `${params.system}\n\nIMPORTANT OUTPUT FORMAT: Reply ONLY with valid raw JSON matching this schema (no markdown fences, no commentary):\n${params.jsonSchemaDescription}`;
  }

  if (effectiveSystem.trim()) {
    formattedMessages.push({ role: 'system', content: effectiveSystem });
  }
  for (const m of params.messages) {
    if (m.role !== 'system') {
      formattedMessages.push({ role: m.role, content: m.content });
    }
  }

  const payload: Record<string, unknown> = {
    model: params.modelId,
    messages: formattedMessages,
    temperature: params.temperature ?? 0.3,
  };

  if (params.useTools && params.tools && params.tools.length > 0) {
    payload.tools = params.tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
    payload.tool_choice = 'auto';
  } else if (params.jsonSchemaDescription) {
    payload.response_format = { type: 'json_object' };
  }

  let data: Record<string, unknown>;
  try {
    data = await fetchWithTimeoutAndRetry(
      `${baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
      params.timeoutMs ?? 25_000,
    );
  } catch (err) {
    // If provider rejected response_format json_object with 400, retry once without response_format
    if (
      err instanceof HttpStatusError &&
      err.status === 400 &&
      payload.response_format
    ) {
      delete payload.response_format;
      data = await fetchWithTimeoutAndRetry(
        `${baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        },
        params.timeoutMs ?? 25_000,
        1,
      );
    } else {
      throw err;
    }
  }

  const choices = Array.isArray(data.choices) ? data.choices : [];
  const first = (choices[0] ?? {}) as {
    message?: {
      content?: string | null;
      tool_calls?: Array<{
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
  };

  const text = typeof first.message?.content === 'string' ? first.message.content : '';
  const toolCalls: NexusToolCall[] = [];
  if (Array.isArray(first.message?.tool_calls)) {
    for (const tc of first.message.tool_calls) {
      if (tc.function?.name) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>;
        } catch {
          parsedArgs = {};
        }
        toolCalls.push({ name: tc.function.name, args: parsedArgs });
      }
    }
  }

  return {
    text,
    toolCalls,
    latencyMs: Date.now() - startedAt,
  };
}

export interface CallAIParams<TJson = unknown> {
  role: AiRole;
  system: string;
  messages: NexusMessage[];
  tools?: NexusToolDefinition[];
  jsonSchema?: string;
  zodSchema?: { parse: (data: unknown) => TJson };
  temperature?: number;
  timeoutMs?: number;
}

export interface CallAIResult<TJson = unknown> {
  text: string;
  toolCalls: NexusToolCall[];
  modelUsed: string;
  latencyMs: number;
  parsedJson?: TJson;
}

/**
 * Single entry point for all AI calls across StudyPilot.
 * Uses the role's fallback chain from config/aiModels, honors the circuit breaker,
 * uses tool calling if supported (or Zod-validated JSON mode with 1 retry),
 * and gracefully degrades with AiUnavailableError if no healthy model is available.
 */
export async function callAI<TJson = unknown>(
  params: CallAIParams<TJson>,
): Promise<CallAIResult<TJson>> {
  if (!isNexusConfigured()) {
    throw new AiUnavailableError();
  }

  const report = cachedReport;
  let candidates = report?.roleChains?.[params.role] ?? [];

  if (candidates.length === 0) {
    const discovered = await discoverNexusModels(10_000);
    candidates = discovered.models;
  }

  const healthyCandidates = candidates.filter((m) => !isCircuitOpen(m));
  const ordered = healthyCandidates.length > 0 ? healthyCandidates : candidates;

  if (ordered.length === 0) {
    throw new AiUnavailableError();
  }

  for (const modelId of ordered) {
    const meta = report?.models?.[modelId];
    const shouldUseTools = Boolean(params.tools?.length && meta?.supportsTools);

    try {
      const firstTry = await invokeSingleModel({
        modelId,
        system: params.system,
        messages: params.messages,
        tools: params.tools,
        useTools: shouldUseTools,
        jsonSchemaDescription: params.jsonSchema,
        temperature: params.temperature,
        timeoutMs: params.timeoutMs,
      });

      if (params.zodSchema) {
        if (shouldUseTools && firstTry.toolCalls.length > 0) {
          try {
            const parsedTool = params.zodSchema.parse(firstTry.toolCalls[0].args);
            recordModelSuccess(modelId);
            return {
              ...firstTry,
              modelUsed: modelId,
              parsedJson: parsedTool,
            };
          } catch (toolParseErr) {
            // Fall back to a single JSON-mode retry without tools if tool args fail schema validation
            const retryMessages: NexusMessage[] = [
              ...params.messages,
              {
                role: 'user',
                content: `Your previous tool call arguments failed validation (${toolParseErr instanceof Error ? toolParseErr.message : 'schema error'}). Return ONLY valid raw JSON matching the requested schema.`,
              },
            ];
            const secondTry = await invokeSingleModel({
              modelId,
              system: params.system,
              messages: retryMessages,
              useTools: false,
              jsonSchemaDescription: params.jsonSchema,
              temperature: 0.1,
              timeoutMs: params.timeoutMs,
            });
            const retryJson = extractJsonSubstring(secondTry.text);
            const parsedRetry = params.zodSchema.parse(JSON.parse(retryJson));
            recordModelSuccess(modelId);
            return {
              ...secondTry,
              modelUsed: modelId,
              parsedJson: parsedRetry,
            };
          }
        }

        try {
          const jsonText = extractJsonSubstring(firstTry.text);
          const parsed = params.zodSchema.parse(JSON.parse(jsonText));
          recordModelSuccess(modelId);
          return {
            ...firstTry,
            modelUsed: modelId,
            parsedJson: parsed,
          };
        } catch (firstParseErr) {
          // Retry once on invalid JSON with explicit correction prompt
          const retryMessages: NexusMessage[] = [
            ...params.messages,
            { role: 'assistant', content: firstTry.text || '{}' },
            {
              role: 'user',
              content: `Your previous response was invalid JSON (${firstParseErr instanceof Error ? firstParseErr.message : 'parse error'}). Return ONLY valid raw JSON matching the requested schema.`,
            },
          ];
          const secondTry = await invokeSingleModel({
            modelId,
            system: params.system,
            messages: retryMessages,
            useTools: false,
            jsonSchemaDescription: params.jsonSchema,
            temperature: 0.1,
            timeoutMs: params.timeoutMs,
          });
          const retryJson = extractJsonSubstring(secondTry.text);
          const parsedRetry = params.zodSchema.parse(JSON.parse(retryJson));
          recordModelSuccess(modelId);
          return {
            ...secondTry,
            modelUsed: modelId,
            parsedJson: parsedRetry,
          };
        }
      }

      if (!firstTry.text.trim() && firstTry.toolCalls.length === 0) {
        throw new Error('Model returned empty response.');
      }

      recordModelSuccess(modelId);
      return {
        ...firstTry,
        modelUsed: modelId,
      };
    } catch (err) {
      console.error(`[NexusClient] Model ${modelId} failed for role ${params.role}:`, err);
      recordModelFailure(modelId);
    }
  }

  throw new AiUnavailableError();
}
