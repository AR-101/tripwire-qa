// Google adapter (official @google/genai SDK). Two ways in: the Gemini API with a key from
// AI Studio (GEMINI_API_KEY / GOOGLE_API_KEY), or Vertex AI on a Google Cloud project, signed in
// with gcloud application-default credentials, so Google Cloud credits pay for the run.
// Model turns are replayed with their original parts so thought signatures survive.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { REQUEST_TIMEOUT_MS } from "./types.ts";
import { GoogleGenAI, type Content, type Part } from "@google/genai";
import type { ChatInput, LLMProvider, LLMResponse, Message, ProviderOptions, StopReason } from "./types.ts";
import { ProviderError } from "./types.ts";
import { decodeToolName, encodeToolName, jsonSchema } from "./schema.ts";

function toWire(messages: Message[]): Content[] {
  const out: Content[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const parts: Part[] = [...(m.videos ?? []), ...(m.images ?? [])].map((i) => ({ inlineData: { mimeType: i.mediaType, data: i.base64 } }));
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

type Env = Record<string, string | undefined>;

/**
 * Vertex AI settings, when Vertex is switched on with the SDK's own variables:
 * GOOGLE_GENAI_USE_VERTEXAI=true, GOOGLE_CLOUD_PROJECT=<project id>, GOOGLE_CLOUD_LOCATION (default "global").
 */
export function vertexSettings(env: Env = process.env): { project?: string; location: string } | null {
  if (!/^(1|true|yes)$/i.test(env.GOOGLE_GENAI_USE_VERTEXAI ?? "")) return null;
  return { project: env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT || undefined, location: env.GOOGLE_CLOUD_LOCATION || "global" };
}

/** Where gcloud keeps application-default credentials, if they exist. */
export function adcFile(env: Env = process.env): string | null {
  const candidates = [
    env.GOOGLE_APPLICATION_CREDENTIALS,
    env.APPDATA && join(env.APPDATA, "gcloud", "application_default_credentials.json"),
    join(env.CLOUDSDK_CONFIG ?? join(homedir(), ".config", "gcloud"), "application_default_credentials.json"),
  ].filter(Boolean) as string[];
  return candidates.find((f) => existsSync(f)) ?? null;
}

/** Problems that stop Google calls before they start, with the fix. Empty means ready. */
export function googleIssues(env: Env = process.env): { problem: string; fix: string }[] {
  const v = vertexSettings(env);
  if (!v) return env.GEMINI_API_KEY || env.GOOGLE_API_KEY ? [] : [{ problem: "GEMINI_API_KEY is not set", fix: "Put GEMINI_API_KEY (from aistudio.google.com) in .env, or switch on Vertex AI with GOOGLE_GENAI_USE_VERTEXAI=true and GOOGLE_CLOUD_PROJECT." }];
  const out: { problem: string; fix: string }[] = [];
  if (!v.project) out.push({ problem: "Vertex AI is on but GOOGLE_CLOUD_PROJECT is not set", fix: "Put your Google Cloud project id in .env as GOOGLE_CLOUD_PROJECT." });
  if (!adcFile(env)) out.push({ problem: "Vertex AI is on but this machine is not signed in to Google Cloud", fix: "Run `gcloud auth application-default login` once (it opens a browser to sign in)." });
  return out;
}

/** The service Google calls go through, named for the report and doctor. */
export function googleVia(env: Env = process.env): string {
  const v = vertexSettings(env);
  return v ? `Vertex AI${v.project ? ` (project ${v.project}, ${v.location})` : ""}` : "Gemini API";
}

/** The SDK client for whichever way in is switched on. */
export function googleClient(opts: Pick<ProviderOptions, "apiKey" | "baseUrl">, env: Env = process.env): GoogleGenAI {
  const httpOptions = { timeout: REQUEST_TIMEOUT_MS, ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) };
  const v = vertexSettings(env);
  if (v && !opts.apiKey) return new GoogleGenAI({ vertexai: true, project: v.project, location: v.location, httpOptions });
  return new GoogleGenAI({ apiKey: opts.apiKey ?? env.GOOGLE_API_KEY ?? env.GEMINI_API_KEY, httpOptions });
}

const STOP: Record<string, StopReason> = { STOP: "end", MAX_TOKENS: "max_tokens", SAFETY: "refusal", PROHIBITED_CONTENT: "refusal", BLOCKLIST: "refusal" };

export function googleProvider(opts: ProviderOptions): LLMProvider {
  const ai = googleClient(opts);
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
