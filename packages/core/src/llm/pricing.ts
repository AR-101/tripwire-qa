// Default models per tier and their prices (USD per 1M tokens).
// Prices change; every entry says where it came from and when it was checked.
// A model with no known price is still usable: its cost shows as "not priced"
// instead of a made-up number, and the dollar budget cannot count it (step and agent caps still apply).
import type { ProviderId, Usage } from "./types.ts";

export type Tier = "strong" | "cheap";

export interface Price { input: number; output: number; cacheRead?: number; cacheWrite?: number; source: string; checked: string }

export const DEFAULT_MODELS: Record<ProviderId, Record<Tier, string>> = {
  anthropic: { strong: "claude-opus-5-5", cheap: "claude-haiku-5-5" },
  google: { strong: "gemini-3.1-pro-preview", cheap: "gemini-3.5-flash" },
  xai: { strong: "grok-4.6", cheap: "grok-4.3" },
  openai: { strong: "gpt-5.5", cheap: "gpt-5-mini" },
  ollama: { strong: "qwen3:8b", cheap: "qwen3:4b" },
};

const A = "Anthropic model table (claude-api reference)";
export const PRICES: Record<string, Price> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10, source: A, checked: "2026-11-20" },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, source: A, checked: "2026-11-20" },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, source: A, checked: "2026-11-20" },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheWrite: 0.125, source: A, checked: "2026-11-20" },
  "gemini-3.1-pro-preview": { input: 2, output: 12, cacheRead: 0.2, source: "Google Cloud pricing page, prompts up to 200K", checked: "2026-12-03" },
  "gemini-3.5-flash": { input: 1.5, output: 9, cacheRead: 0.15, source: "Google Cloud generative AI pricing page, standard tier", checked: "2026-12-03" },
  "grok-4.6": { input: 2, output: 6, cacheRead: 0.5, source: "xAI pricing as reported by third-party trackers", checked: "2026-11-20" },
  "grok-4.3": { input: 1.25, output: 2.5, source: "xAI pricing as reported by third-party trackers", checked: "2026-11-20" },
  "gpt-5-mini": { input: 0.25, output: 2, cacheRead: 0.025, source: "OpenAI pricing as reported by several trackers", checked: "2026-11-20" },
};

/** Cost of one call, or null when the model has no price (local models cost 0). */
export function costOf(provider: ProviderId, model: string, u: Usage, overrides: Record<string, Price> = {}): number | null {
  if (provider === "ollama") return 0;
  const p = overrides[model] ?? PRICES[model] ?? PRICES[model.replace(/-\d{8}$/, "")];
  if (!p) return null;
  const m = 1_000_000;
  return (u.inputTokens * p.input + u.outputTokens * p.output + u.cacheReadTokens * (p.cacheRead ?? p.input) + u.cacheWriteTokens * (p.cacheWrite ?? p.input)) / m;
}
