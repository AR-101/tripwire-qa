// OpenAI and xAI (Grok) adapter. xAI's API is OpenAI-compatible, so both use the
// official openai SDK's Chat Completions endpoint; xAI only changes the base URL.
import { REQUEST_TIMEOUT_MS } from "./types.ts";
import OpenAI from "openai";
import type { ChatInput, LLMProvider, LLMResponse, Message, ProviderId, ProviderOptions, StopReason } from "./types.ts";
import { ProviderError } from "./types.ts";
import { decodeToolName, encodeToolName, jsonSchema } from "./schema.ts";

type Msg = OpenAI.Chat.ChatCompletionMessageParam;

function toWire(system: string, messages: Message[]): Msg[] {
  const out: Msg[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user") {
      if (m.images?.length) {
        out.push({ role: "user", content: [...m.images.map((i) => ({ type: "image_url" as const, image_url: { url: `data:${i.mediaType};base64,${i.base64}` } })), { type: "text" as const, text: m.content }] });
      } else out.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      out.push({
        role: "assistant",
        content: m.text ?? "",
        ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: encodeToolName(c.name), arguments: JSON.stringify(c.input) } })) } : {}),
      });
    } else {
      for (const r of m.results) out.push({ role: "tool", tool_call_id: r.callId, content: r.isError ? `ERROR: ${r.content}` : r.content });
    }
  }
  return out;
}

const STOP: Record<string, StopReason> = { stop: "end", tool_calls: "tool_use", length: "max_tokens", content_filter: "refusal" };

function make(id: ProviderId, opts: ProviderOptions, defaults: { apiKey?: string; baseURL?: string }): LLMProvider {
  const client = new OpenAI({ apiKey: opts.apiKey ?? defaults.apiKey ?? "missing-key", baseURL: opts.baseUrl ?? defaults.baseURL, maxRetries: 2, timeout: REQUEST_TIMEOUT_MS });
  // OpenAI reasoning models take max_completion_tokens and reject custom temperature.
  const isOpenAI = id === "openai";
  return {
    id,
    model: opts.model,
    async chat(input: ChatInput): Promise<LLMResponse> {
      let res: OpenAI.Chat.ChatCompletion;
      try {
        res = await client.chat.completions.create({
          model: opts.model,
          messages: toWire(input.system, input.messages),
          ...(isOpenAI ? { max_completion_tokens: input.maxTokens ?? 16000 } : { max_tokens: input.maxTokens ?? 16000 }),
          ...(!isOpenAI && input.temperature !== undefined ? { temperature: input.temperature } : {}),
          ...(input.tools?.length ? { tools: input.tools.map((t) => ({ type: "function" as const, function: { name: encodeToolName(t.name), description: t.description, parameters: jsonSchema(t.schema) } })) } : {}),
          ...(input.responseSchema ? { response_format: { type: "json_schema" as const, json_schema: { name: "result", schema: jsonSchema(input.responseSchema) } } } : {}),
        }, { signal: input.signal });
      } catch (e) {
        if (e instanceof OpenAI.APIError) {
          const s = e.status ?? 0;
          throw new ProviderError(id, e.message, !s || s === 429 || s >= 500, e.status);
        }
        throw e;
      }
      const choice = res.choices[0];
      const msg = choice?.message;
      const toolCalls = (msg?.tool_calls ?? []).filter((c) => c.type === "function").map((c) => {
        const fn = (c as OpenAI.Chat.ChatCompletionMessageFunctionToolCall).function;
        let args: Record<string, unknown> = {};
        try { args = JSON.parse(fn.arguments || "{}"); } catch { args = { _unparsed: fn.arguments }; }
        return { id: c.id, name: decodeToolName(fn.name), input: args };
      });
      const u = res.usage;
      const cached = u?.prompt_tokens_details?.cached_tokens ?? 0;
      return {
        provider: id,
        model: res.model ?? opts.model,
        text: msg?.content ?? "",
        toolCalls,
        stopReason: msg?.refusal ? "refusal" : STOP[choice?.finish_reason ?? ""] ?? "other",
        usage: { inputTokens: (u?.prompt_tokens ?? 0) - cached, outputTokens: u?.completion_tokens ?? 0, cacheReadTokens: cached, cacheWriteTokens: 0 },
        native: msg,
      };
    },
  };
}

export const openaiProvider = (opts: ProviderOptions) => make("openai", opts, { apiKey: process.env.OPENAI_API_KEY });
export const xaiProvider = (opts: ProviderOptions) => make("xai", opts, { apiKey: process.env.XAI_API_KEY, baseURL: "https://api.x.ai/v1" });
