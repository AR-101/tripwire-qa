// Provider conformance check: the same prompt on every provider must return
// (1) a normalized tool call and (2) structured JSON that passes the zod schema.
// Used by `tripwire providers check` (live) and by the test suite (mock servers).
import { z } from "zod";
import type { LLMProvider, Message } from "./types.ts";
import { chatStructured } from "./index.ts";

export const CHECK_SYSTEM = "You are a QA agent in a test of the Tripwire provider layer. Follow instructions exactly.";

export const CheckTool = {
  name: "findings.post",
  description: "Post a QA finding to the board.",
  schema: z.object({ title: z.string(), severity: z.enum(["Critical", "High", "Medium", "Low"]), page: z.string() }),
};

export const CheckVerdict = z.object({
  verdict: z.enum(["Ready", "Ready with risks", "Not ready"]),
  confirmedBugs: z.number().int(),
  summary: z.string(),
});

export const CHECK_TOOL_PROMPT =
  'On the page /pay, pressing "Pay" twice created two bookings. Report it now by calling the findings.post tool with severity High. Do not answer in text.';
export const CHECK_JSON_PROMPT =
  "A QA run found 1 confirmed Critical bug and nothing else. Give the release verdict as JSON: verdict (Ready, Ready with risks or Not ready), confirmedBugs (number) and a one-sentence summary.";

export interface CheckResult {
  provider: string;
  model: string;
  toolCall: { ok: boolean; detail: string };
  structured: { ok: boolean; detail: string };
  toolResultRoundTrip: { ok: boolean; detail: string };
  tokens: number;
}

export async function checkProvider(p: LLMProvider): Promise<CheckResult> {
  const out: CheckResult = { provider: p.id, model: p.model, toolCall: { ok: false, detail: "" }, structured: { ok: false, detail: "" }, toolResultRoundTrip: { ok: false, detail: "not reached" }, tokens: 0 };
  // 1) tool calling, normalized to { id, name: "findings.post", input }
  try {
    const messages: Message[] = [{ role: "user", content: CHECK_TOOL_PROMPT }];
    const r = await p.chat({ system: CHECK_SYSTEM, messages, tools: [CheckTool], maxTokens: 2000 });
    out.tokens += r.usage.inputTokens + r.usage.outputTokens + r.usage.cacheReadTokens;
    const call = r.toolCalls.find((c) => c.name === "findings.post");
    const parsed = call ? CheckTool.schema.safeParse(call.input) : undefined;
    out.toolCall = parsed?.success
      ? { ok: true, detail: `findings.post(${JSON.stringify(parsed.data)})` }
      : { ok: false, detail: call ? `bad input ${JSON.stringify(call.input)}` : `no tool call (stop=${r.stopReason}, text="${r.text.slice(0, 120)}")` };
    // 2) send the tool result back and let the model finish (proves the result format is accepted)
    if (call) {
      messages.push({ role: "assistant", text: r.text || undefined, toolCalls: r.toolCalls, native: { provider: r.provider, model: r.model, data: r.native } });
      messages.push({ role: "tool", results: r.toolCalls.map((c) => ({ callId: c.id, name: c.name, content: c === call ? '{"id":"F-001","type":"bug"}' : "ignored" })) });
      const r2 = await p.chat({ system: CHECK_SYSTEM, messages, tools: [CheckTool], maxTokens: 1000 });
      out.tokens += r2.usage.inputTokens + r2.usage.outputTokens + r2.usage.cacheReadTokens;
      out.toolResultRoundTrip = { ok: true, detail: `accepted (stop=${r2.stopReason})` };
    }
  } catch (e) {
    out.toolCall.detail ||= (e as Error).message;
  }
  // 3) structured JSON validated with zod (one repair retry inside chatStructured)
  try {
    const { data, responses } = await chatStructured(p, { system: CHECK_SYSTEM, messages: [{ role: "user", content: CHECK_JSON_PROMPT }], maxTokens: 2000 }, CheckVerdict);
    for (const r of responses) out.tokens += r.usage.inputTokens + r.usage.outputTokens + r.usage.cacheReadTokens;
    out.structured = { ok: true, detail: `${JSON.stringify(data)}${responses.length > 1 ? " (after one repair retry)" : ""}` };
  } catch (e) {
    out.structured = { ok: false, detail: (e as Error).message };
  }
  return out;
}
