// A local HTTP server that speaks the four wire formats Tripwire uses (Anthropic
// Messages, Gemini generateContent, OpenAI-compatible Chat Completions for OpenAI and
// xAI, Ollama /api/chat). It plays a tiny scripted "model" and records every request,
// so tests can check both what the adapters send and how they parse replies.
import { createServer, type Server } from "node:http";

export interface Recorded { format: "anthropic" | "google" | "openai" | "ollama"; path: string; body: any }

const VERDICT = { verdict: "Not ready", confirmedBugs: 1, summary: "One confirmed Critical bug blocks release." };
const FINDING = { title: "Double Pay creates two bookings", severity: "High", page: "/pay" };

export async function startMock(opts: { badJsonOnce?: Set<string> } = {}) {
  const requests: Recorded[] = [];
  const badOnce = new Set(opts.badJsonOnce ?? []);
  const server: Server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const path = req.url ?? "";
    const send = (j: unknown) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };

    if (path.startsWith("/v1/messages")) {
      requests.push({ format: "anthropic", path, body });
      const last = body.messages.at(-1);
      const lastIsToolResult = Array.isArray(last.content) && last.content.some((b: any) => b.type === "tool_result");
      const usage = { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 40, cache_creation_input_tokens: 0 };
      if (body.output_config?.format) {
        const text = badOnce.delete("anthropic") ? '{"verdict":"Maybe"}' : JSON.stringify(VERDICT);
        return send({ id: "msg_1", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text }], stop_reason: "end_turn", usage });
      }
      if (body.tools?.length && !lastIsToolResult) {
        return send({ id: "msg_2", type: "message", role: "assistant", model: body.model, content: [{ type: "thinking", thinking: "", signature: "sig-abc" }, { type: "tool_use", id: "toolu_1", name: body.tools[0].name, input: FINDING }], stop_reason: "tool_use", usage });
      }
      return send({ id: "msg_3", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: "Filed." }], stop_reason: "end_turn", usage });
    }

    if (path.includes(":generateContent")) {
      requests.push({ format: "google", path, body });
      const last = body.contents.at(-1);
      const lastIsToolResult = last.parts.some((p: any) => p.functionResponse);
      const usageMetadata = { promptTokenCount: 150, candidatesTokenCount: 25, thoughtsTokenCount: 5, cachedContentTokenCount: 50 };
      const model = path.match(/models\/([^:]+)/)?.[1];
      const cfg = body.generationConfig ?? {};
      if (cfg.responseJsonSchema || cfg.responseSchema) {
        const text = badOnce.delete("google") ? "not json" : JSON.stringify(VERDICT);
        return send({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }], usageMetadata, modelVersion: model });
      }
      if (body.tools?.length && !lastIsToolResult) {
        const name = body.tools[0].functionDeclarations[0].name;
        return send({ candidates: [{ content: { role: "model", parts: [{ functionCall: { id: "fc_1", name, args: FINDING }, thoughtSignature: "c2lnLWdlbWluaQ==" }] }, finishReason: "STOP" }], usageMetadata, modelVersion: model });
      }
      return send({ candidates: [{ content: { role: "model", parts: [{ text: "Filed." }] }, finishReason: "STOP" }], usageMetadata, modelVersion: model });
    }

    if (path.endsWith("/chat/completions")) {
      requests.push({ format: "openai", path, body });
      const last = body.messages.at(-1);
      const usage = { prompt_tokens: 140, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 60 } };
      const base = { id: "chatcmpl-1", object: "chat.completion", created: 1, model: body.model, usage };
      if (body.response_format?.type === "json_schema") {
        const text = badOnce.delete(body.model) ? '{"verdict":"Ready"}' : JSON.stringify(VERDICT);
        return send({ ...base, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: text } }] });
      }
      if (body.tools?.length && last.role !== "tool") {
        return send({ ...base, choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: body.tools[0].function.name, arguments: JSON.stringify(FINDING) } }] } }] });
      }
      return send({ ...base, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "Filed." } }] });
    }

    if (path === "/api/chat") {
      requests.push({ format: "ollama", path, body });
      const last = body.messages.at(-1);
      const counts = { prompt_eval_count: 90, eval_count: 15, done: true, done_reason: "stop", model: body.model };
      if (body.format) {
        const text = badOnce.delete("ollama") ? "{}" : JSON.stringify(VERDICT);
        return send({ ...counts, message: { role: "assistant", content: text } });
      }
      if (body.tools?.length && last.role !== "tool") {
        return send({ ...counts, message: { role: "assistant", content: "", tool_calls: [{ function: { name: body.tools[0].function.name, arguments: FINDING } }] } });
      }
      // The plain reply is streamed the way Ollama does it: text in pieces, counts on the last line.
      if (body.stream) {
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        res.write(JSON.stringify({ model: body.model, message: { role: "assistant", content: "Fil" }, done: false }) + "\n");
        res.write(JSON.stringify({ model: body.model, message: { role: "assistant", content: "ed." }, done: false }) + "\n");
        return res.end(JSON.stringify({ ...counts, message: { role: "assistant", content: "" } }) + "\n");
      }
      return send({ ...counts, message: { role: "assistant", content: "Filed." } });
    }

    res.writeHead(404); res.end(`mock: no route for ${req.method} ${path}`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, requests, close: () => new Promise<void>((r) => server.close(() => r())) };
}
