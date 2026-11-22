// Anthropic adapter (official @anthropic-ai/sdk).
// - Playbook system prompt is cached with cache_control when cacheSystem is set.
// - Structured output uses output_config.format (JSON schema).
// - Newer models run adaptive thinking by default, reject sampling params and forced
//   tool choice, so we never send temperature or tool_choice.
// - Opus/Sonnet/Fable 5.x requests opt into the server-side refusal fallback.
import { REQUEST_TIMEOUT_MS } from "./types.ts";
import Anthropic from "@anthropic-ai/sdk";
import type { ChatInput, LLMProvider, LLMResponse, Message, ProviderOptions, StopReason } from "./types.ts";
import { ProviderError } from "./types.ts";
import { decodeToolName, encodeToolName, jsonSchema } from "./schema.ts";

type Block = Anthropic.Beta.BetaContentBlockParam;
const FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;

function toWire(messages: Message[], model: string): Anthropic.Beta.BetaMessageParam[] {
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const content: Block[] = [];
      for (const img of m.images ?? []) content.push({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.base64 } });
      content.push({ type: "text", text: m.content });
      out.push({ role: "user", content });
    } else if (m.role === "assistant") {
      // Replay the provider's own blocks unchanged (thinking blocks must not be edited).
      if (m.native?.provider === "anthropic") { out.push({ role: "assistant", content: m.native.data as Block[] }); continue; }
      const content: Block[] = [];
      if (m.text) content.push({ type: "text", text: m.text });
      for (const c of m.toolCalls ?? []) content.push({ type: "tool_use", id: c.id, name: encodeToolName(c.name), input: c.input });
      out.push({ role: "assistant", content: content.length ? content : [{ type: "text", text: "(no reply)" }] });
    } else {
      // All tool results of one turn go back in a single user message.
      out.push({ role: "user", content: m.results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.callId, content: r.content, is_error: r.isError })) });
    }
  }
  void model;
  return out;
}

const STOP: Record<string, StopReason> = { end_turn: "end", stop_sequence: "end", tool_use: "tool_use", max_tokens: "max_tokens", refusal: "refusal" };

export function anthropicProvider(opts: ProviderOptions): LLMProvider {
  const client = new Anthropic({ apiKey: opts.apiKey ?? process.env.ANTHROPIC_API_KEY, baseURL: opts.baseUrl, maxRetries: 2, timeout: REQUEST_TIMEOUT_MS });
  return {
    id: "anthropic",
    model: opts.model,
    async chat(input: ChatInput): Promise<LLMResponse> {
      const useFallback = FALLBACK_MODELS.test(opts.model);
      const params: Anthropic.Beta.MessageCreateParamsNonStreaming = {
        model: opts.model,
        max_tokens: input.maxTokens ?? 16000,
        system: [{ type: "text", text: input.system, ...(input.cacheSystem ? { cache_control: { type: "ephemeral" as const } } : {}) }],
        messages: toWire(input.messages, opts.model),
        ...(input.cacheSystem ? { cache_control: { type: "ephemeral" as const } } : {}),
        ...(input.tools?.length ? { tools: input.tools.map((t) => ({ name: encodeToolName(t.name), description: t.description, input_schema: jsonSchema(t.schema) as Anthropic.Beta.BetaTool.InputSchema })) } : {}),
        ...(input.responseSchema ? { output_config: { format: { type: "json_schema" as const, schema: jsonSchema(input.responseSchema) } } } : {}),
        ...(useFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      };
      let res: Anthropic.Beta.BetaMessage;
      try {
        res = await client.beta.messages.create(params, { signal: input.signal });
      } catch (e) {
        if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError || e instanceof Anthropic.APIConnectionError) throw new ProviderError("anthropic", e.message, true, (e as { status?: number }).status);
        if (e instanceof Anthropic.APIError) throw new ProviderError("anthropic", e.message, (e.status ?? 0) >= 500, e.status);
        throw e;
      }
      const text = res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
      const toolCalls = res.content.filter((b) => b.type === "tool_use").map((b) => {
        const t = b as Anthropic.Beta.BetaToolUseBlock;
        return { id: t.id, name: decodeToolName(t.name), input: (t.input ?? {}) as Record<string, unknown> };
      });
      const u = res.usage;
      return {
        provider: "anthropic",
        model: res.model,
        text,
        toolCalls,
        stopReason: STOP[res.stop_reason ?? ""] ?? "other",
        usage: { inputTokens: u.input_tokens, outputTokens: u.output_tokens, cacheReadTokens: u.cache_read_input_tokens ?? 0, cacheWriteTokens: u.cache_creation_input_tokens ?? 0 },
        native: res.content,
      };
    },
  };
}
