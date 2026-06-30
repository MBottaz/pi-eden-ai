/**
 * Eden AI Provider Extension for pi
 *
 * Dynamically discovers all 700+ models from Eden AI's API and registers them
 * as an OpenAI-compatible provider. Includes:
 * - Dynamic model discovery (async factory)
 * - Interactive API key setup via /eden-key command
 * - FastAPI error normalization for context overflow recovery
 * - Fallback to static model list when API is unreachable
 *
 * Eden AI (https://www.edenai.run) is an OpenAI SDK-compatible API gateway
 * providing access to 700+ models across ~25 providers.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

// =============================================================================
// Constants
// =============================================================================

const EDEN_AI_BASE_URL = "https://api.edenai.run/v3";
const AUTH_PATH = join(homedir(), ".pi", "agent", "auth.json");
const EDT = "eden-ai";

// Fallback models when API is unreachable (subset of popular models)
const FALLBACK_MODELS: Array<{
  id: string;
  name: string;
  reasoning: boolean;
  input: ("text" | "image")[];
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow: number;
  maxTokens: number;
}> = [
  {
    id: "openai/gpt-5.5",
    name: "GPT-5.5 (via Eden AI)",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 0 },
    contextWindow: 1050000,
    maxTokens: 65536,
  },
  {
    id: "openai/gpt-5.4-mini",
    name: "GPT-5.4 Mini (via Eden AI)",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 0.75, output: 4.5, cacheRead: 0.075, cacheWrite: 0 },
    contextWindow: 400000,
    maxTokens: 65536,
  },
  {
    id: "anthropic/claude-sonnet-4-6",
    name: "Claude Sonnet 4.6 (via Eden AI)",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
    contextWindow: 1000000,
    maxTokens: 65536,
  },
  {
    id: "google/gemini-3.5-flash",
    name: "Gemini 3.5 Flash (via Eden AI)",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite: 0.08 },
    contextWindow: 1048576,
    maxTokens: 65536,
  },
  {
    id: "together_ai/zai-org/GLM-5.2",
    name: "GLM-5.2 (via Eden AI)",
    reasoning: true,
    input: ["text"],
    cost: { input: 1.4, output: 4.4, cacheRead: 0.26, cacheWrite: 0 },
    contextWindow: 262144,
    maxTokens: 32768,
  },
  {
    id: "deepseek/deepseek-v4-pro",
    name: "DeepSeek V4 Pro (via Eden AI)",
    reasoning: true,
    input: ["text"],
    cost: { input: 0.435, output: 0.87, cacheRead: 0.0036, cacheWrite: 0 },
    contextWindow: 1048576,
    maxTokens: 65536,
  },
  {
    id: "deepseek/deepseek-v4-flash",
    name: "DeepSeek V4 Flash (via Eden AI)",
    reasoning: true,
    input: ["text"],
    cost: { input: 0.14, output: 0.28, cacheRead: 0.0028, cacheWrite: 0 },
    contextWindow: 1048576,
    maxTokens: 65536,
  },
];

// Eden AI FastAPI overflow error patterns (lowercase match)
const OVERFLOW_PATTERNS = [
  /maximum context length/i,
  /context length exceeded/i,
  /too many tokens/i,
  /token limit/i,
  /context_length_exceeded/i,
  /input too long/i,
  /exceed.*max.*token/i,
  /exceed.*context/i,
  /request too large/i,
];

// =============================================================================
// Types
// =============================================================================

interface EdenAIModel {
  id: string;
  object: string;
  created: number;
  owned_by: string;
  model_name: string;
  context_length: number | null;
  description: string;
  source: string | null;
  capabilities: {
    input_modalities: string[];
    output_modalities: string[];
    supports_reasoning: boolean;
    supports_web_search: boolean;
    supports_tool_choice: boolean;
    supports_computer_use: boolean;
    supports_prompt_caching: boolean;
    supports_response_schema: boolean;
    supports_system_messages: boolean;
    supports_function_calling: boolean;
    supports_native_streaming: boolean;
    supports_assistant_prefill: boolean;
    supports_embedding_image_input: boolean;
    supports_parallel_function_calling: boolean;
  };
  pricing: {
    input_cost_per_token: number | null;
    output_cost_per_token: number | null;
    cache_read_input_token_cost?: number | null;
    cache_creation_input_token_cost?: number | null;
  };
  list_pricing: Record<string, unknown>;
  discount: unknown;
  regions: Array<{ code: string; name: string }>;
  alias_of: string | null;
}

interface EdenAIResponse {
  data: EdenAIModel[];
}

// =============================================================================
// Helpers
// =============================================================================

/** Convert Eden AI pricing (per-token) to pi format (per-million-tokens). */
function perTokenToPerMillion(value: number | null | undefined): number {
  if (value == null) return 0;
  return value * 1_000_000;
}

/** Map Eden AI input modalities to pi's input types. */
function mapInputModalities(modalities: string[] | undefined): ("text" | "image")[] {
  if (!modalities || modalities.length === 0) return ["text"];
  const inputs: ("text" | "image")[] = ["text"];
  if (modalities.includes("image")) {
    inputs.push("image");
  }
  return inputs;
}

/** Determine a sensible maxTokens cap based on context length and reasoning support. */
function deriveMaxTokens(contextLength: number | null, reasoning: boolean): number {
  const ctx = contextLength ?? 128000;
  const tenPercent = Math.floor(ctx * 0.1);
  if (reasoning) {
    return Math.min(65536, Math.max(4096, tenPercent));
  }
  return Math.min(32768, Math.max(4096, tenPercent));
}

/** Read auth.json, return parsed object (or empty). */
async function readAuth(): Promise<Record<string, unknown>> {
  try {
    const content = await readFile(AUTH_PATH, "utf-8");
    return JSON.parse(content);
  } catch {
    return {};
  }
}

/** Write an API key for eden-ai into auth.json. */
async function writeApiKey(key: string): Promise<void> {
  const auth = await readAuth();
  auth[EDT] = { type: "api_key", key };
  await writeFile(AUTH_PATH, JSON.stringify(auth, null, 2) + "\n");
}

/** Check if error message looks like a context overflow. */
function isOverflowError(errorMessage: string): boolean {
  const lower = errorMessage.toLowerCase();
  return OVERFLOW_PATTERNS.some((pattern) => pattern.test(lower));
}

// =============================================================================
// Model Fetching
// =============================================================================

async function fetchEdenAIModels(): Promise<EdenAIResponse["data"]> {
  const response = await fetch(`${EDEN_AI_BASE_URL}/models`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`Eden AI models endpoint returned ${response.status}`);
  }
  const data = (await response.json()) as EdenAIResponse;
  return data.data;
}

function convertEdenAIModel(model: EdenAIModel) {
  return {
    id: model.id,
    name: model.model_name ?? model.id,
    reasoning: model.capabilities?.supports_reasoning ?? false,
    input: mapInputModalities(model.capabilities?.input_modalities),
    cost: {
      input: perTokenToPerMillion(model.pricing?.input_cost_per_token),
      output: perTokenToPerMillion(model.pricing?.output_cost_per_token),
      cacheRead: perTokenToPerMillion(model.pricing?.cache_read_input_token_cost),
      cacheWrite: perTokenToPerMillion(model.pricing?.cache_creation_input_token_cost),
    },
    contextWindow: model.context_length ?? 128000,
    maxTokens: deriveMaxTokens(
      model.context_length,
      model.capabilities?.supports_reasoning ?? false,
    ),
  };
}

// =============================================================================
// Extension Entry Point
// =============================================================================

export default async function (pi: ExtensionAPI) {
  // ---------------------------------------------------------------------------
  // Step 1: Register /eden-key command for interactive API key entry
  // ---------------------------------------------------------------------------

  pi.registerCommand("eden-key", {
    description: "Set or view your Eden AI API key. Usage: /eden-key [your-api-key]",
    handler: async (args, ctx) => {
      const trimmed = args?.trim();

      if (trimmed && trimmed.length > 10) {
        // Key provided inline
        await writeApiKey(trimmed);
        ctx.ui.notify("Eden AI API key saved to auth.json", "success");
      } else if (ctx.hasUI) {
        // Interactive prompt
        const key = await ctx.ui.input({
          title: "Eden AI API Key",
          prompt: "Paste your Eden AI API key:",
        });
        if (key) {
          await writeApiKey(key.trim());
          ctx.ui.notify("Eden AI API key saved to auth.json", "success");
        } else {
          ctx.ui.notify("No key entered; cancelled.", "warning");
        }
      } else {
        // Print-mode: show instructions
        ctx.ui.notify(
          "Set EDEN_AI_API_KEY env var, or run /eden-key <your-key> in interactive mode",
          "info",
        );
      }
    },
  });

  // ---------------------------------------------------------------------------
  // Step 2: Fetch models from Eden AI (with fallback)
  // ---------------------------------------------------------------------------

  let models: ReturnType<typeof convertEdenAIModel>[];

  try {
    const rawModels = await fetchEdenAIModels();

    // Filter: only models with positive input cost (valid chat models)
    // and text output modality (not embedding-only)
    const validModels = rawModels.filter(
      (m) =>
        m.pricing?.input_cost_per_token != null &&
        m.pricing.input_cost_per_token > 0 &&
        m.capabilities?.output_modalities?.includes("text"),
    );

    models = validModels.map(convertEdenAIModel);
    console.log(
      `[eden-ai] Discovered ${validModels.length} models from ${rawModels.length} total entries`,
    );
  } catch (err) {
    console.warn(
      `[eden-ai] Failed to fetch models (${err instanceof Error ? err.message : String(err)}); using fallback list`,
    );
    models = FALLBACK_MODELS;
  }

  // ---------------------------------------------------------------------------
  // Step 3: Register provider
  // ---------------------------------------------------------------------------

  pi.registerProvider(EDT, {
    name: "Eden AI",
    baseUrl: EDEN_AI_BASE_URL,
    api: "openai-completions",
    models,
    compat: {
      supportsDeveloperRole: false,
      supportsStore: false,
      supportsReasoningEffort: true,
      maxTokensField: "max_tokens",
    },
    // No apiKey: pi reads from auth.json when apiKey is not set.
    // User sets it via /eden-key or exports EDEN_AI_API_KEY.
  });

  // ---------------------------------------------------------------------------
  // Step 4: Normalize Eden AI FastAPI errors for context overflow recovery
  // ---------------------------------------------------------------------------

  pi.on("message_end", (event, ctx) => {
    const message = event.message;
    if (message.role !== "assistant") return;
    if (message.stopReason !== "error") return;
    if (message.provider !== EDT && ctx.model?.provider !== EDT) return;

    const errorMessage = message.errorMessage ?? "";

    // Skip if already normalized
    if (errorMessage.includes("context_length_exceeded")) return;

    // Eden AI returns FastAPI-style errors with "detail" key
    // e.g. {"detail":"maximum context length exceeded"}
    // Check if the error looks like a context overflow
    if (isOverflowError(errorMessage)) {
      return {
        message: {
          ...message,
          errorMessage: `context_length_exceeded: ${errorMessage}`,
        },
      };
    }
  });
}
