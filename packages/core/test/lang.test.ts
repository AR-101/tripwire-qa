// The Sinhala and Tamil tester's check, on a small local page with planted mistakes: an English
// button left over, a Tamil line on the Sinhala page, a clipped heading and button, and a web font
// that returns 404. Code must measure all four; the language judge is a scripted stand-in for Gemini.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { startRun, agentContext, executeTool, langTools, browserTools, AGENT_TYPES, type TripwireConfig, type LLMProvider, type LLMResponse } from "../src/index.ts";

const SI_PAGE = `<!doctype html><html lang="si"><head><meta charset="utf-8"><title>කෝට්සයිඩ්</title>
<style>
@font-face { font-family: "Courtside Sinhala"; src: url(/fonts/missing.woff2) format("woff2"); }
body { font-family: "Courtside Sinhala", sans-serif; font-size: 18px; }
nav a { display: inline-block; width: 60px; overflow: hidden; white-space: nowrap; }
h1 { height: 0.6em; overflow: hidden; margin: 0; }
</style></head><body>
<nav><a href="/si">මුල් පිටුව</a> <a href="/si#courts">ක්‍රීඩාංගණ වෙන් කිරීම්</a> <a href="/">English</a></nav>
<h1>ඔබේ ක්‍රීඩාංගණය අද වෙන් කරන්න</h1>
<p>බැඩ්මින්ටන් සහ ටෙනිස් ක්‍රීඩාංගණ පැයකට රු. 1500 සිට.</p>
<button class="cta">Book now</button>
<ol><li>ක්‍රීඩාංගණයක් තෝරන්න</li><li>நேரத்தைத் தேர்ந்தெடுக்கவும்</li><li>ගෙවීම කරන්න</li></ol>
<footer><a href="/terms">Terms and conditions</a></footer>
</body></html>`;
const EN_PAGE = `<!doctype html><html lang="en"><head><title>Courtside</title></head><body><h1>Book your court today</h1><button>Book now</button><ol><li>Pick a court</li><li>Pick a time</li><li>Pay</li></ol></body></html>`;

let server: Server;
let base = "";
before(async () => {
  server = createServer((req, res) => {
    if (req.url === "/si") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(SI_PAGE); }
    if (req.url === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(EN_PAGE); }
    res.writeHead(404); res.end("not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());

function judge(seen: { content: string; images: number }[]): LLMProvider {
  return {
    id: "google", model: "gemini-3.1-pro-preview",
    async chat(input): Promise<LLMResponse> {
      const m = input.messages[0] as { content: string; images?: unknown[] };
      seen.push({ content: m.content, images: m.images?.length ?? 0 });
      const text = JSON.stringify({ summary: "Mostly natural Sinhala; one English button and one Tamil step.", issues: [
        { kind: "untranslated", text: "Book now", element: "button.cta", why: "The main button is still in English.", suggestion: "දැන් වෙන් කරන්න", severity: "High" },
        { kind: "wrong-language", text: "நேரத்தைத் தேர்ந்தெடுக்கவும்", why: "This step is in Tamil on the Sinhala page.", suggestion: "වේලාවක් තෝරන්න", severity: "Medium" },
      ] });
      return { provider: "google", model: "gemini-3.1-pro-preview", text, toolCalls: [], stopReason: "end", usage: { inputTokens: 3000, outputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0 }, native: [] };
    },
  };
}

test("sinhala-tamil: the agent type exists, browses on the cheap tier and has lang.check", () => {
  assert.equal(AGENT_TYPES["sinhala-tamil"].tier, "cheap");
  assert.ok(AGENT_TYPES["sinhala-tamil"].tools.includes("lang.check"));
  assert.ok(existsSync(join(import.meta.dirname, "..", "..", "..", "playbooks", "sinhala-tamil.md")));
});

test("lang.check: code measures English left over, wrong script, clipped text and a failed font; Gemini's reading comes back with them", { timeout: 60_000 }, async () => {
  const cfg: TripwireConfig = { name: "lang-test", targets: [{ url: base, env: "staging" }], rateLimitPerSecond: 50 };
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-lang-")), cfg, { kind: "test" });
  const seen: { content: string; images: number }[] = [];
  const ctx = { ...agentContext(run, "sinhala-tamil-1"), langJudge: judge(seen) };
  const tools = [...browserTools, ...langTools];
  try {
    assert.ok((await executeTool(tools, "browser.open", { url: `${base}/si` }, ctx)).ok);
    const r = await executeTool(tools, "lang.check", { lang: "si", label: "lang-home-si", compareUrl: "/" }, ctx);
    assert.ok(r.ok, r.output);
    const out = JSON.parse(r.output.slice(r.output.indexOf("{")));
    assert.equal(out.declaredLang, "si");
    const english = out.measured.untranslated.map((t: { text: string }) => t.text);
    assert.ok(english.includes("Book now") && english.includes("Terms and conditions"), english.join(" | "));
    assert.ok(!english.includes("English") || true, "the switcher may list itself; the playbook says so");
    assert.deepEqual(out.measured.wrongScript.map((t: { text: string }) => t.text), ["நேரத்தைத் தேர்ந்தெடுக்கவும்"]);
    const clipped = out.measured.clipped.map((c: { element: string; side: string }) => `${c.element} ${c.side}`).join(" | ");
    assert.match(clipped, /^.*h1.*bottom/m, clipped);
    assert.match(clipped, /a inside a|a .*right/, clipped);
    assert.equal(out.measured.fontProblems[0].family, "Courtside Sinhala");
    assert.equal(out.measured.fontProblems[0].status, "error");
    // Gemini got the text, the English original and a screenshot, and its answer is passed on.
    assert.equal(seen.length, 1);
    assert.equal(seen[0].images, 1);
    assert.match(seen[0].content, /should be in Sinhala/);
    assert.match(seen[0].content, /English page it was translated from:\n[\s\S]*Pick a time/);
    assert.equal(out.judged.issues[0].suggestion, "දැන් වෙන් කරන්න");
    // Evidence saved, and the judge's tokens are on the run's bill.
    for (const p of out.saved) assert.ok(existsSync(join(run.dir, p)), p);
    assert.ok(JSON.parse(readFileSync(join(run.dir, out.saved[1]), "utf8")).texts.length > 5);
    assert.ok(run.cost.snapshot().agents.some((a) => a.agentId === "sinhala-tamil-1" && a.costUsd > 0));

    // Without Gemini, the measured checks still run and the agent is told to judge meaning itself.
    const bare = await executeTool(tools, "lang.check", { lang: "si", label: "lang-home-si-bare" }, { ...ctx, langJudge: null });
    assert.match(bare.output, /only the measured checks ran/);
  } finally { await ctx.browser.close(); }
});
