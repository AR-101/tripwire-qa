// Google adapter (official @google/genai SDK, Gemini Developer API key).
// Model turns are replayed with their original parts so thought signatures survive.
import { REQUEST_TIMEOUT_MS } from "./types.ts";
import { GoogleGenAI, type Content, type Part } from "@google/genai";
import type { ChatInput, LLMProvider, LLMResponse, Message, ProviderOptions, StopReason } from "./types.ts";
import { ProviderError } from "./types.ts";
import { decodeToolName, encodeToolName, jsonSchema } from "./schema.ts";

function toWire(messages: Message[]): Content[] {
  const out: Content[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const parts: Part[] = (m.images ?? []).map((i) => ({ inlineData: { mimeType: i.mediaType, data: i.base64 } }));
      parts.push({ text: m.content });
      out.push({ role: "user", parts });
    } else if (m.role === "assistant") {
      if (m.native?.provider === "google") { out.push({ role: "model", parts: m.native.data as Part[] }); continue; }
      const parts: Part[] = [];
      if (m.text) parts.push({ text: m.text });
      for (const c of m.toolCalls ?? []) parts.push({ functionCall: { id: c.id, name: encodeToolName(c.name), args: c.input } });
      out.push({ role: "model", parts: parts.length ? parts : [{ text: "(no reply)" }] });
    } else {
      out.push({ role: "user", parts: m.results.map((r) => ({ functionResponse: { id: r.callId, name: encodeToolName(r.name), response: r.isError ? { error: r.content } : { output: r.content } } })) });
    }
  }
  return out;
}

/** The service Google calls go through. */
export function googleVia(_env: Record<string, string | undefined> = process.env): string {
  return "Gemini API";
}

const STOP: Record<string, StopReason> = { STOP: "end", MAX_TOKENS: "max_tokens", SAFETY: "refusal", PROHIBITED_CONTENT: "refusal", BLOCKLIST: "refusal" };

export function googleProvider(opts: ProviderOptions): LLMProvider {
  const ai = new GoogleGenAI({ apiKey: opts.apiKey ?? process.env.GOOGLE_API_KEY ?? process.env.GEMINI_API_KEY, httpOptions: { timeout: REQUEST_TIMEOUT_MS, ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) } });
  return {
    id: "google",
    model: opts.model,
    async chat(input: ChatInput): Promise<LLMResponse> {
      let res;
      try {
        res = await ai.models.generateContent({
          model: opts.model,
          contents: toWire(input.messages),
          config: {
            systemInstruction: input.system,
            maxOutputTokens: input.maxTokens ?? 16000,
            ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
            ...(input.tools?.length ? { tools: [{ functionDeclarations: input.tools.map((t) => ({ name: encodeToolName(t.name), description: t.description, parametersJsonSchema: jsonSchema(t.schema) })) }] } : {}),
            ...(input.responseSchema ? { responseMimeType: "application/json", responseJsonSchema: jsonSchema(input.responseSchema) } : {}),
            abortSignal: input.signal,
          },
        });
      } catch (e) {
        const status = (e as { status?: number }).status;
        throw new ProviderError("google", (e as Error).message, !status || status === 429 || status >= 500, status);
      }
      const cand = res.candidates?.[0];
      const parts = cand?.content?.parts ?? [];
      const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("");
      const toolCalls = parts.filter((p) => p.functionCall).map((p, i) => ({
        id: p.functionCall!.id ?? `call_${Date.now()}_${i}`,
        name: decodeToolName(p.functionCall!.name ?? ""),
        input: (p.functionCall!.args ?? {}) as Record<string, unknown>,
      }));
      const u = res.usageMetadata ?? {};
      const cached = u.cachedContentTokenCount ?? 0;
      return {
        provider: "google",
        model: res.modelVersion ?? opts.model,
        text,
        toolCalls,
        stopReason: toolCalls.length ? "tool_use" : STOP[cand?.finishReason ?? ""] ?? "other",
        usage: { inputTokens: (u.promptTokenCount ?? 0) - cached, outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0), cacheReadTokens: cached, cacheWriteTokens: 0 },
        native: parts,
      };
    },
  };
}
