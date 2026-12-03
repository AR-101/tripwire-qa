// Phase 4 check, part 1: the same prompt works on all five providers with
// normalized tool calls and zod-validated structured JSON.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { createProvider, checkProvider, ModelRouter, ProviderError, CostTracker, type LLMProvider, type ProviderId } from "../src/index.ts";
import { startMock } from "./mock-providers.ts";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let mock: Awaited<ReturnType<typeof startMock>>;
before(async () => { mock = await startMock({ badJsonOnce: new Set(["google", "gpt-5-mini"]) }); });
after(() => mock.close());

const specs = (url: string): { provider: ProviderId; model: string; baseUrl: string; apiKey: string }[] => [
  { provider: "anthropic", model: "claude-haiku-5-5", baseUrl: url, apiKey: "test" },
  { provider: "google", model: "gemini-3.5-flash", baseUrl: url, apiKey: "test" },
  { provider: "xai", model: "grok-4.3", baseUrl: `${url}/v1`, apiKey: "test" },
  { provider: "openai", model: "gpt-5-mini", baseUrl: `${url}/v1`, apiKey: "test" },
  { provider: "ollama", model: "qwen3:4b", baseUrl: url, apiKey: "" },
];

test("same prompt on all five providers: tool call, tool result round trip, structured JSON", async () => {
  for (const s of specs(mock.url)) {
    const r = await checkProvider(createProvider(s));
    assert.ok(r.toolCall.ok, `${s.provider} tool call: ${r.toolCall.detail}`);
    assert.ok(r.toolResultRoundTrip.ok, `${s.provider} round trip: ${r.toolResultRoundTrip.detail}`);
    assert.ok(r.structured.ok, `${s.provider} structured: ${r.structured.detail}`);
    assert.ok(r.tokens > 0, `${s.provider} reported tokens`);
  }
  // Repair retry was exercised where the mock returned bad JSON once.
  assert.equal(mock.requests.filter((r) => r.format === "google" && (r.body.generationConfig?.responseJsonSchema)).length, 2);
});

test("adapters send the right wire format", () => {
  const a = mock.requests.find((r) => r.format === "anthropic" && r.body.tools)!.body;
  assert.equal(a.tools[0].name, "findings__post", "dotted tool names are encoded");
  assert.equal(a.tools[0].input_schema.type, "object");
  assert.equal(a.temperature, undefined, "no sampling params for current Claude models");
  assert.equal(a.tool_choice, undefined, "no forced tool choice");
  const aResult = mock.requests.find((r) => r.format === "anthropic" && JSON.stringify(r.body.messages).includes("tool_result"))!.body;
  const assistantTurn = aResult.messages.find((m: any) => m.role === "assistant");
  assert.ok(assistantTurn.content.some((b: any) => b.type === "thinking" && b.signature === "sig-abc"), "thinking blocks replayed unchanged");
  assert.ok(mock.requests.some((r) => r.format === "anthropic" && r.body.output_config?.format?.type === "json_schema"));

  const g = mock.requests.find((r) => r.format === "google" && r.body.tools)!.body;
  assert.ok(g.tools[0].functionDeclarations[0].parametersJsonSchema, "Gemini gets JSON schema parameters");
  assert.ok(g.systemInstruction, "system instruction set");
  const gResult = mock.requests.find((r) => r.format === "google" && JSON.stringify(r.body.contents).includes("functionResponse"))!.body;
  assert.ok(gResult.contents.some((c: any) => c.role === "model" && c.parts.some((p: any) => p.thoughtSignature)), "thought signature replayed");

  const xai = mock.requests.find((r) => r.format === "openai" && r.body.model === "grok-4.3" && r.body.tools)!.body;
  assert.equal(xai.messages[0].role, "system");
  assert.ok(xai.max_tokens, "xAI uses max_tokens");
  const oai = mock.requests.find((r) => r.format === "openai" && r.body.model === "gpt-5-mini" && r.body.tools)!.body;
  assert.ok(oai.max_completion_tokens, "OpenAI uses max_completion_tokens");
  assert.ok(mock.requests.some((r) => r.format === "openai" && r.body.messages.some((m: any) => m.role === "tool" && m.tool_call_id === "call_1")));

  const o = mock.requests.find((r) => r.format === "ollama" && r.body.format)!.body;
  assert.equal(o.stream, true, "streamed, so a slow local model never hits a wait limit");
  assert.equal(o.options.num_ctx, 16384, "asks for a window the playbooks fit in");
  assert.equal(o.format.type, "object", "Ollama gets the JSON schema as format");
});

test("Claude 5.x models opt into the server-side refusal fallback; Haiku does not", async () => {
  mock.requests.length = 0;
  const opus = createProvider({ provider: "anthropic", model: "claude-opus-5-5", baseUrl: mock.url, apiKey: "test" });
  await opus.chat({ system: "s", messages: [{ role: "user", content: "hi" }] });
  const req = mock.requests.at(-1)!;
  assert.equal(req.body.fallbacks, "default");
  const haiku = mock.requests.find((r) => r.body.model === "claude-haiku-5-5");
  assert.equal(haiku, undefined);
});

test("usage is normalized and costed", async () => {
  const cost = new CostTracker({ budgetUsd: 1 });
  const p = createProvider({ provider: "anthropic", model: "claude-haiku-5-5", baseUrl: mock.url, apiKey: "test" });
  const r = await p.chat({ system: "s", messages: [{ role: "user", content: "hi" }], cacheSystem: true });
  assert.deepEqual(r.usage, { inputTokens: 120, outputTokens: 30, cacheReadTokens: 40, cacheWriteTokens: 0 });
  cost.add("smoke-1", r.provider, r.model, r.usage);
  const g = createProvider({ provider: "google", model: "unpriced-model", baseUrl: mock.url, apiKey: "test" });
  const rg = await g.chat({ system: "s", messages: [{ role: "user", content: "hi" }] });
  assert.equal(rg.usage.cacheReadTokens, 50);
  assert.equal(rg.usage.inputTokens, 100, "cached tokens are not double counted");
  cost.add("smoke-1", rg.provider, rg.model, rg.usage);
  const snap = cost.snapshot();
  // Haiku 5.5: 120 in x $0.10 + 30 out x $0.50 + 40 cache-read (priced as input) = $0.000031
  assert.ok(Math.abs(cost.totalUsd - 0.000031) < 1e-9, `cost ${cost.totalUsd}`);
  assert.deepEqual(snap.agents[0].unpriced, ["unpriced-model"], "unknown prices are flagged, not guessed");
});

test("router falls back after two provider errors", async () => {
  let calls = 0;
  const flaky: LLMProvider = { id: "google", model: "flaky", chat: async () => { calls++; throw new ProviderError("google", "503 overloaded", true, 503); } };
  const backup = createProvider({ provider: "ollama", model: "qwen3:4b", baseUrl: mock.url });
  const router = new ModelRouter(flaky, backup);
  let switched = "";
  router.onSwitch = (from, to) => { switched = `${from.id}->${to.id}`; };
  const r = await router.chat({ system: "s", messages: [{ role: "user", content: "hi" }] });
  assert.equal(calls, 2);
  assert.equal(switched, "google->ollama");
  assert.equal(r.provider, "ollama");
  assert.equal(router.id, "ollama");
});

test("router: with no fallback, retries a dropped connection with backoff, then gives up", async () => {
  let calls = 0;
  const flaky: LLMProvider = { id: "anthropic", model: "m", async chat() {
    if (++calls < 3) throw new ProviderError("anthropic", "Connection error.", true);
    return { provider: "anthropic", model: "m", text: "ok", toolCalls: [], stopReason: "end", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, native: [] };
  } };
  const router = new ModelRouter(flaky);
  router.retryDelaysMs = [1, 1, 1];
  assert.equal((await router.chat({ system: "s", messages: [{ role: "user", content: "hi" }] })).text, "ok");
  assert.equal(calls, 3);
  const dead: LLMProvider = { id: "anthropic", model: "m", async chat() { calls++; throw new ProviderError("anthropic", "Connection error.", true); } };
  const r2 = new ModelRouter(dead); r2.retryDelaysMs = [1, 1];
  calls = 0;
  await assert.rejects(r2.chat({ system: "s", messages: [{ role: "user", content: "hi" }] }), /Connection error/);
  assert.equal(calls, 3);
  const bad: LLMProvider = { id: "anthropic", model: "m", async chat() { calls++; throw new ProviderError("anthropic", "404 model", false, 404); } };
  calls = 0;
  await assert.rejects(new ModelRouter(bad).chat({ system: "s", messages: [{ role: "user", content: "hi" }] }), /404/);
  assert.equal(calls, 1);
});

test("google: Gemini API by key, or Vertex AI on a Google Cloud project, named in doctor and the report", async () => {
  const { vertexSettings, googleVia, googleIssues, configuredProviders, preflightModels } = await import("../src/index.ts");
  const none = mkdtempSync(join(tmpdir(), "tw-adc-none-"));
  const signedIn = mkdtempSync(join(tmpdir(), "tw-adc-"));
  writeFileSync(join(signedIn, "application_default_credentials.json"), "{}");
  const noAdc = { APPDATA: none, CLOUDSDK_CONFIG: none };

  assert.equal(vertexSettings({ GEMINI_API_KEY: "k" }), null);
  assert.equal(googleVia({ GEMINI_API_KEY: "k" }), "Gemini API");
  assert.deepEqual(googleIssues({ GEMINI_API_KEY: "k" }), []);
  assert.match(googleIssues({})[0].problem, /GEMINI_API_KEY is not set/);

  const vertex = { GOOGLE_GENAI_USE_VERTEXAI: "true", GOOGLE_CLOUD_PROJECT: "tripwire-demo", ...noAdc };
  assert.deepEqual(vertexSettings(vertex), { project: "tripwire-demo", location: "global" });
  assert.equal(googleVia(vertex), "Vertex AI (project tripwire-demo, global)");
  assert.ok(configuredProviders(vertex).includes("google"));
  assert.match(googleIssues(vertex)[0].fix, /gcloud auth application-default login/);
  assert.match(googleIssues({ GOOGLE_GENAI_USE_VERTEXAI: "1", ...noAdc }).map((i) => i.problem).join(" "), /GOOGLE_CLOUD_PROJECT is not set/);
  assert.deepEqual(googleIssues({ ...vertex, CLOUDSDK_CONFIG: signedIn }), []);
  assert.deepEqual(await preflightModels([{ provider: "google", model: "gemini-3.5-flash" }], { ...vertex, CLOUDSDK_CONFIG: signedIn, GOOGLE_CLOUD_LOCATION: "us-central1" }), []);
  assert.equal(googleVia({ ...vertex, GOOGLE_CLOUD_LOCATION: "us-central1" }), "Vertex AI (project tripwire-demo, us-central1)");
});
