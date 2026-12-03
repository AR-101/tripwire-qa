// Provider registry, structured output with one repair retry, and the model router
// with per-agent model selection and fallback after two provider errors.
import type { ZodType, z } from "zod";
import type { ChatInput, LLMProvider, LLMResponse, ProviderId, ProviderOptions } from "./types.ts";
import { ProviderError } from "./types.ts";
import { anthropicProvider } from "./anthropic.ts";
import { googleProvider, googleVia, vertexSettings } from "./google.ts";
export { vertexSettings, googleVia, googleIssues, adcFile } from "./google.ts";
import { openaiProvider, xaiProvider } from "./openai.ts";
import { ollamaProvider } from "./ollama.ts";
import { extractJson } from "./schema.ts";

export * from "./types.ts";
export * from "./pricing.ts";
export { jsonSchema, encodeToolName, decodeToolName, extractJson } from "./schema.ts";
export { checkProvider, type CheckResult } from "./check.ts";
export { preflightModels, ollamaModels, ollamaBase, type PreflightIssue, type ModelRef } from "./preflight.ts";

const FACTORIES: Record<ProviderId, (o: ProviderOptions) => LLMProvider> = {
  anthropic: anthropicProvider,
  google: googleProvider,
  xai: xaiProvider,
  openai: openaiProvider,
  ollama: ollamaProvider,
};

export interface ModelSpec extends ProviderOptions { provider: ProviderId }

export function createProvider(spec: ModelSpec): LLMProvider {
  const f = FACTORIES[spec.provider];
  if (!f) throw new Error(`Unknown provider "${spec.provider}". Use one of: ${Object.keys(FACTORIES).join(", ")}`);
  return f(spec);
}

/** Which providers have credentials in the environment (Ollama is always "available"; reachability is checked at call time). */
export function configuredProviders(env = process.env): ProviderId[] {
  const out: ProviderId[] = [];
  if (env.ANTHROPIC_API_KEY) out.push("anthropic");
  if (env.GOOGLE_API_KEY || env.GEMINI_API_KEY || vertexSettings(env)) out.push("google");
  if (env.XAI_API_KEY) out.push("xai");
  if (env.OPENAI_API_KEY) out.push("openai");
  out.push("ollama");
  return out;
}

const VIA: Record<ProviderId, string> = { anthropic: "Anthropic API", google: "Gemini API", xai: "xAI API", openai: "OpenAI API", ollama: "Ollama on this machine" };

/** Which service a provider's calls go through, named for the report ("Gemini API" or "Vertex AI" for Google). */
export function providerVia(provider: ProviderId, env = process.env): string {
  if (provider === "google") return googleVia(env);
  return VIA[provider];
}

export class StructuredOutputError extends Error {
  raw: string;
  constructor(message: string, raw: string) { super(message); this.raw = raw; }
}

/**
 * Chat that must return JSON matching `schema`. Uses the provider's native
 * structured-output mode, validates with zod, and on failure retries once with the
 * validation error. A second failure fails the step (spec section 7).
 */
export async function chatStructured<S extends ZodType>(
  provider: Pick<LLMProvider, "chat">,
  input: Omit<ChatInput, "responseSchema">,
  schema: S,
): Promise<{ data: z.infer<S>; responses: LLMResponse[] }> {
  const responses: LLMResponse[] = [];
  let messages = input.messages;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await provider.chat({ ...input, messages, responseSchema: schema });
    responses.push(res);
    let problem: string;
    try {
      const parsed = schema.safeParse(extractJson(res.text));
      if (parsed.success) return { data: parsed.data, responses };
      problem = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    } catch (e) {
      problem = (e as Error).message;
    }
    if (attempt === 1) throw new StructuredOutputError(`Response did not match the schema after one retry: ${problem}`, res.text);
    messages = [
      ...messages,
      { role: "assistant", text: res.text },
      { role: "user", content: `Your JSON did not match the required schema: ${problem}. Reply again with only the corrected JSON.` },
    ];
  }
  throw new Error("unreachable");
}

/**
 * Wraps a primary model with an optional fallback. After two provider errors on the
 * primary (SDK retries already included), every later call goes to the fallback.
 */
export class ModelRouter implements LLMProvider {
  private primary: LLMProvider;
  private fallback?: LLMProvider;
  private errors = 0;
  private retries = 0;
  usingFallback = false;
  /** Backoff for retryable errors when there is no fallback left (dropped connection, rate limit, 5xx). */
  retryDelaysMs = [5_000, 20_000, 60_000];
  onSwitch?: (from: LLMProvider, to: LLMProvider, error: unknown) => void;

  constructor(primary: LLMProvider | ModelSpec, fallback?: LLMProvider | ModelSpec) {
    this.primary = "chat" in primary ? primary : createProvider(primary);
    if (fallback) this.fallback = "chat" in fallback ? fallback : createProvider(fallback);
  }
  get id() { return this.current.id; }
  get model() { return this.current.model; }
  private get current() { return this.usingFallback && this.fallback ? this.fallback : this.primary; }

  async chat(input: ChatInput): Promise<LLMResponse> {
    for (;;) {
      try {
        const r = await this.current.chat(input);
        this.retries = 0;
        return r;
      } catch (e) {
        if (input.signal?.aborted) throw e;
        const providerError = e instanceof ProviderError;
        if (!providerError) throw e;
        if (this.usingFallback || !this.fallback) {
          // Nowhere to switch: ride out a dropped connection or rate limit with backoff, then give up.
          if (!e.retryable || this.retries >= this.retryDelaysMs.length) { this.retries = 0; throw e; }
          await waitFor(this.retryDelaysMs[this.retries++], input.signal);
          continue;
        }
        this.errors++;
        if (this.errors < 2) {
          if (!e.retryable) this.errors = 2; // a non-retryable error (bad key, unknown model) switches at once
          else continue;
        }
        this.usingFallback = true;
        this.onSwitch?.(this.primary, this.fallback, e);
      }
    }
  }
}

function waitFor(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
    const stop = () => { clearTimeout(t); reject(signal!.reason); };
    signal?.addEventListener("abort", stop, { once: true });
  });
}
