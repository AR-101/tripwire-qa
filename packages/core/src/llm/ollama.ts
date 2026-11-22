// Ollama adapter: talks to the local Ollama server's native /api/chat endpoint.
// Nothing leaves the machine. No key needed.
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { OLLAMA_TIMEOUT_MS } from "./types.ts";
import type { ChatInput, LLMProvider, LLMResponse, Message, ProviderOptions, StopReason } from "./types.ts";
import { ProviderError } from "./types.ts";
import { decodeToolName, encodeToolName, jsonSchema } from "./schema.ts";

interface OMsg { role: string; content: string; images?: string[]; tool_calls?: { function: { name: string; arguments: Record<string, unknown> } }[]; tool_name?: string }

function toWire(system: string, messages: Message[]): OMsg[] {
  const out: OMsg[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.content, ...(m.images?.length ? { images: m.images.map((i) => i.base64) } : {}) });
    else if (m.role === "assistant") out.push({ role: "assistant", content: m.text ?? "", ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: encodeToolName(c.name), arguments: c.input } })) } : {}) });
    else for (const r of m.results) out.push({ role: "tool", tool_name: encodeToolName(r.name), content: r.isError ? `ERROR: ${r.content}` : r.content });
  }
  return out;
}

const STOP: Record<string, StopReason> = { stop: "end", length: "max_tokens" };

/**
 * Ollama loads models with a 4,096-token window unless told otherwise, which cuts off a playbook
 * and the tool list before the model reads the task. Tripwire asks for 16,384 by default;
 * OLLAMA_NUM_CTX changes it (more needs more memory).
 */
export function contextWindow(env = process.env): number {
  const n = Number(env.OLLAMA_NUM_CTX);
  return Number.isInteger(n) && n >= 2048 ? n : 16384;
}

const QUIET = "ollama went quiet";

/**
 * POSTs JSON and hands back each line of the reply as it arrives. Uses node:http, which has no
 * built-in wait limit, with our own: the call fails only when nothing at all arrives for
 * OLLAMA_TIMEOUT_MS (a slow model that keeps producing tokens is fine).
 */
function postLines(url: string, body: string, onLine: (line: string) => void, signal?: AbortSignal): Promise<{ status: number; raw: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = (u.protocol === "https:" ? httpsRequest : httpRequest)(u, { method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) }, signal }, (res) => {
      let buf = "", raw = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        timer.refresh();
        if (raw.length < 4000) raw += chunk;
        buf += chunk;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (line) onLine(line); }
      });
      res.on("end", () => { clearTimeout(timer); if (buf.trim()) onLine(buf.trim()); resolve({ status: res.statusCode ?? 0, raw }); });
      res.on("error", (e) => { clearTimeout(timer); reject(e); });
    });
    const timer = setTimeout(() => req.destroy(new Error(QUIET)), OLLAMA_TIMEOUT_MS);
    req.on("error", (e) => { clearTimeout(timer); reject(e); });
    req.end(body);
  });
}

export function ollamaProvider(opts: ProviderOptions): LLMProvider {
  const base = (opts.baseUrl ?? process.env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/$/, "");
  return {
    id: "ollama",
    model: opts.model,
    async chat(input: ChatInput): Promise<LLMResponse> {
      const body = JSON.stringify({
        model: opts.model,
        // Streamed, so a slow local model keeps the connection alive token by token. A single
        // blocking reply dies at Node's 5 minute wait for response headers.
        stream: true,
        messages: toWire(input.system, input.messages),
        ...(input.tools?.length ? { tools: input.tools.map((t) => ({ type: "function", function: { name: encodeToolName(t.name), description: t.description, parameters: jsonSchema(t.schema) } })) } : {}),
        ...(input.responseSchema ? { format: jsonSchema(input.responseSchema) } : {}),
        options: { num_ctx: contextWindow(), num_predict: input.maxTokens ?? 8000, ...(input.temperature !== undefined ? { temperature: input.temperature } : {}) },
      });
      const message: OMsg = { role: "assistant", content: "" };
      let model = opts.model, doneReason = "", inTok = 0, outTok = 0, failure = "";
      const onLine = (line: string) => {
        let j: { model?: string; message?: Partial<OMsg>; done?: boolean; done_reason?: string; prompt_eval_count?: number; eval_count?: number; error?: string };
        try { j = JSON.parse(line); } catch { return; }
        if (j.error) { failure = String(j.error); return; }
        if (j.model) model = j.model;
        if (j.message?.content) message.content += j.message.content;
        if (j.message?.tool_calls?.length) message.tool_calls = [...(message.tool_calls ?? []), ...j.message.tool_calls];
        if (j.done) { doneReason = j.done_reason ?? ""; inTok = j.prompt_eval_count ?? 0; outTok = j.eval_count ?? 0; }
      };
      let status: number, raw: string;
      try { ({ status, raw } = await postLines(`${base}/api/chat`, body, onLine, input.signal)); }
      catch (e) {
        const err = e as Error & { code?: string };
        if (input.signal?.aborted) throw e;
        if (err.message === QUIET) throw new ProviderError("ollama", `Ollama at ${base} went quiet for ${Math.round(OLLAMA_TIMEOUT_MS / 60000)} minutes on ${opts.model}. The model may be too big for this machine: try a smaller one.`, true);
        throw new ProviderError("ollama", `cannot reach Ollama at ${base} (${err.code ?? err.message}). Is it running?`, true);
      }
      if (status < 200 || status >= 300) throw new ProviderError("ollama", `${status} ${raw.slice(0, 500)}`, status >= 500, status);
      if (failure) throw new ProviderError("ollama", failure, true);
      const toolCalls = (message.tool_calls ?? []).map((c, i) => ({ id: `call_${Date.now()}_${i}`, name: decodeToolName(c.function.name), input: c.function.arguments ?? {} }));
      return {
        provider: "ollama",
        model,
        text: message.content ?? "",
        toolCalls,
        stopReason: toolCalls.length ? "tool_use" : STOP[doneReason] ?? "other",
        usage: { inputTokens: inTok, outputTokens: outTok, cacheReadTokens: 0, cacheWriteTokens: 0 },
        native: message,
      };
    },
  };
}
