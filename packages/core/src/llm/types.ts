// Provider-neutral chat types (spec section 7). Every provider adapter maps these
// to its own wire format and back, so agents never see provider differences.
import type { ZodType } from "zod";

export type ProviderId = "anthropic" | "google" | "xai" | "openai" | "ollama";
export const PROVIDERS: ProviderId[] = ["anthropic", "google", "xai", "openai", "ollama"];

export interface ToolCall { id: string; name: string; input: Record<string, unknown> }
export interface ToolResult { callId: string; name: string; content: string; isError?: boolean }
export interface ImagePart { mediaType: "image/png" | "image/jpeg"; base64: string }
/** A short video. Only the Google adapter sends video; Tripwire never gives one to another provider. */
export interface VideoPart { mediaType: "video/webm" | "video/mp4"; base64: string }

export type Message =
  | { role: "user"; content: string; images?: ImagePart[]; videos?: VideoPart[] }
  /** `native` keeps the provider's own content (thinking blocks, thought signatures) so it can be replayed unchanged. */
  | { role: "assistant"; text?: string; toolCalls?: ToolCall[]; native?: { provider: ProviderId; model: string; data: unknown } }
  | { role: "tool"; results: ToolResult[] };

export interface ToolDefinition {
  name: string;          // dotted names like "browser.open" are allowed; adapters encode them
  description: string;
  schema: ZodType;
}

export interface ChatInput {
  system: string;          // shared rules + playbook
  messages: Message[];
  tools?: ToolDefinition[];
  responseSchema?: ZodType;
  maxTokens?: number;
  temperature?: number;    // ignored by models that do not accept it
  cacheSystem?: boolean;
  signal?: AbortSignal;
}

export interface Usage {
  inputTokens: number;      // uncached input
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export type StopReason = "end" | "tool_use" | "max_tokens" | "refusal" | "other";

export interface LLMResponse {
  provider: ProviderId;
  model: string;            // the model that actually served the turn
  text: string;
  toolCalls: ToolCall[];
  stopReason: StopReason;
  usage: Usage;
  native: unknown;          // assistant content in the provider's own shape
}

export interface LLMProvider {
  id: ProviderId;
  model: string;
  chat(input: ChatInput): Promise<LLMResponse>;
}

export interface ProviderOptions {
  model: string;
  apiKey?: string;
  baseUrl?: string;         // tests point this at a local mock; Ollama uses it for the host
}

/** Thrown for errors that a retry or fallback could fix (rate limits, 5xx, network). */
export class ProviderError extends Error {
  provider: ProviderId;
  retryable: boolean;
  status?: number;
  constructor(provider: ProviderId, message: string, retryable: boolean, status?: number) {
    super(`[${provider}] ${message}`);
    this.provider = provider;
    this.retryable = retryable;
    this.status = status;
  }
}

export const emptyUsage = (): Usage => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });

/** A request with no answer in this long is treated as a dropped connection (retryable). */
export const REQUEST_TIMEOUT_MS = 180_000;
/** Local models on modest hardware are slow; they get longer. */
export const OLLAMA_TIMEOUT_MS = 600_000;
