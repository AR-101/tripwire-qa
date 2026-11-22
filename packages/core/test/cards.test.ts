// Tester cards with no keys: a persona changes the real browser (not just the prompt), and a
// crowd dealt by the Lead shares one scope word for word while every agent gets a different card.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { Team, startRun, agentContext, executeTool, allTools, deal, loadCatalogue, cardLabel, type LLMProvider, type LLMResponse, type TripwireConfig } from "../src/index.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
let server: Server;
let base = "";
before(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><title>page</title><button onclick="document.title='clicked'">Go</button><a href="/next">Next</a>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());

const cfgFor = (): TripwireConfig => ({ name: "cards-test", targets: [{ url: base, env: "staging" }], rateLimitPerSecond: 50, budgetUsd: 2, challenge: "off" });
const call = (ctx: ReturnType<typeof agentContext>, name: string, input: unknown) => executeTool(allTools, name, input, ctx);

test("persona: every field changes the real browser, and a keyboard-only persona is refused the mouse", { timeout: 90_000 }, async () => {
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-cards-")), cfgFor(), { kind: "test" });
  const plain = agentContext(run, "plain"), persona = agentContext(run, "persona");
  persona.browser.profile = { viewport: "390x844", touch: true, locale: "fr-FR", reducedMotion: true, colorScheme: "light", network: "high-latency", keyboardOnly: true };
  const read = (ctx: ReturnType<typeof agentContext>) => ctx.browser.page!.evaluate(() => ({
    width: window.innerWidth, height: window.innerHeight, touch: navigator.maxTouchPoints > 0, lang: navigator.language,
    reduced: matchMedia("(prefers-reduced-motion: reduce)").matches, light: matchMedia("(prefers-color-scheme: light)").matches,
  }));
  try {
    assert.ok((await call(plain, "browser.open", { url: base })).ok);
    const a = await read(plain);
    assert.deepEqual({ width: a.width, touch: a.touch, reduced: a.reduced }, { width: 1440, touch: false, reduced: false });

    // The agent asks for a desktop screen; the persona's phone wins.
    const opened = await call(persona, "browser.open", { url: base, viewport: "1440x900" });
    assert.ok(opened.ok, opened.output);
    assert.deepEqual(await read(persona), { width: 390, height: 844, touch: true, lang: "fr-FR", reduced: true, light: true });
    assert.equal(persona.browser.viewport, "390x844");

    // high-latency adds 1.5 s to every request; the plain session has none.
    const time = async (ctx: ReturnType<typeof agentContext>) => { const t = Date.now(); await ctx.browser.page!.goto(`${base}/next`); return Date.now() - t; };
    const fast = await time(plain), slow = await time(persona);
    assert.ok(slow > 1200, `the persona's network is slow (${slow} ms)`);
    assert.ok(fast < 1000, `the plain session is not (${fast} ms)`);

    const click = await call(persona, "browser.click", { target: { role: "button", name: "Go" } });
    assert.equal(click.ok, false);
    assert.match(click.output, /keyboard only/);
    assert.equal(await persona.browser.page!.title(), "page", "nothing was clicked");
    const press = await call(persona, "browser.press", { key: "Tab" });
    assert.ok(press.ok, press.output);
    const mouse = await call(plain, "browser.click", { target: { role: "button", name: "Go" } });
    assert.ok(mouse.ok, mouse.output);
  } finally { await plain.browser.close(); await persona.browser.close(); }
});

type Call = { name: string; input: Record<string, unknown> };
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), "tw-team-cards-"));
  cpSync(join(ROOT, "playbooks"), join(root, "playbooks"), { recursive: true });
  return root;
}

test("crowd: three explorers share one scope word for word, each with a different card, and the deal repeats with its seed", { timeout: 90_000 }, async () => {
  const seen: { system: string; task: string }[] = [];
  const events: { type: string; [k: string]: unknown }[] = [];
  const turn = (calls: Call[], n: number): LLMResponse => ({ provider: "anthropic", model: "scripted", text: "", toolCalls: calls.map((c, i) => ({ id: `c${n}_${i}`, ...c })), stopReason: "tool_use", usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }, native: [] });
  const explorer = (): LLMProvider => {
    let n = 0;
    return { id: "anthropic", model: "scripted", async chat(input) {
      if (n === 0) seen.push({ system: input.system, task: input.messages[0].role === "user" ? input.messages[0].content : "" });
      return n++ === 0 ? turn([{ name: "browser.open", input: { url: base } }], n) : turn([{ name: "submit_result", input: { status: "PASS", summary: "explored", findingIds: [] } }], n);
    } };
  };
  let leadOut = "";
  let l = 0;
  const leadTurns: Call[][] = [
    [{ name: "agent.spawnCrowd", input: { type: "reviewer", count: 2, scope: ["/"], successCriteria: ["x"] } }],
    [{ name: "agent.spawnCrowd", input: { type: "exploratory", count: 3, seed: 7, scope: ["the booking flow"], successCriteria: ["card followed"] } }],
    [{ name: "agent.wait", input: { timeoutSec: 60 } }],
    [{ name: "agent.wait", input: { timeoutSec: 60 } }],
    [{ name: "agent.wait", input: { timeoutSec: 60 } }],
    [{ name: "run.compile", input: { verdict: "Ready", executiveSummary: "Nothing found.", confirmedFindingIds: [], uncovered: [] } }],
  ];
  const lead: LLMProvider = { id: "anthropic", model: "scripted", async chat(input) {
    const last = input.messages.at(-1);
    if (last?.role === "tool") leadOut += last.results.map((r) => r.content).join("\n");
    return turn(leadTurns[Math.min(l, leadTurns.length - 1)], l++);
  } };
  const root = tempRoot();
  const team = new Team({
    root, cfg: cfgFor(), concurrency: 3, reportPdf: false, onEvent: (e) => events.push(e),
    providerFor: (role, type) => role === "lead" ? lead : type === "exploratory" ? explorer() : { id: "anthropic", model: "scripted", chat: async () => turn([{ name: "submit_result", input: { reportMarkdown: "# r", fixGuides: [] } }], 0) },
  });
  const res = await team.start();

  assert.match(leadOut, /Cards are for testers that use the product through a browser/);
  const expected = deal(3, 7, loadCatalogue(root)).map(cardLabel);
  const dealt = events.find((e) => e.type === "crowd.dealt")!;
  assert.deepEqual(dealt.cards, expected, "seed 7 deals the same cards every time");
  assert.match(String(dealt.estimate), /3 agents, about \d+ model calls/);
  assert.match(leadOut, /"seed": 7/);

  assert.equal(seen.length, 3);
  const scopeLine = (t: string) => t.split("\n").find((x) => x.startsWith("Scope:"));
  assert.equal(new Set(seen.map((s) => scopeLine(s.task))).size, 1, "the scope is the same text for all three");
  assert.equal(scopeLine(seen[0].task), "Scope: the booking flow");
  const cards = seen.map((s) => s.system.split("## Your card")[1] ?? "");
  assert.ok(cards.every((c) => c.includes("Who you are")), "each explorer reads its card");
  assert.equal(new Set(cards).size, 3, "no two cards are the same");

  const files = ["exploratory-1", "exploratory-2", "exploratory-3"].map((id) => JSON.parse(readFileSync(join(res.dir, "agents", `${id}.json`), "utf8")));
  assert.deepEqual(files.map((f) => f.card.label), expected);
  assert.ok(files.every((f) => f.card.seed === 7));
  assert.ok(events.filter((e) => e.type === "agent.spawn" && e.card).length === 3);

  const html = readFileSync(join(res.dir, "report.html"), "utf8");
  assert.ok(html.includes("<h2>Tester cards</h2>") && html.includes("Deal seed: <code>7</code>"), "the report has the cards table");
  for (const label of expected) assert.ok(html.includes(label.replaceAll("&", "&amp;")), label);

  // The persona reached the real browser: each agent opened at its persona's screen size.
  const opens = readFileSync(join(res.dir, "steps.jsonl"), "utf8").split("\n").filter(Boolean).map((x) => JSON.parse(x)).filter((s) => s.tool === "browser.open");
  const cat = loadCatalogue(root);
  for (const f of files) {
    const want = cat.personas.find((p) => p.name === f.card.persona)!.profile.viewport;
    const step = opens.find((s) => s.agentId === f.id)!;
    if (want) assert.match(step.output, new RegExp(want), `${f.id} opened at ${want}`);
  }
});

test("crowd: a deal that does not fit the agent limit is refused whole", () => {
  const root = tempRoot();
  const team = new Team({ root, cfg: cfgFor(), maxAgents: 2, providerFor: () => ({ id: "anthropic", model: "scripted", chat: async () => { throw new Error("not used"); } }) });
  assert.throws(() => team.spawnCrowd({ type: "exploratory", count: 3, scope: ["/"], successCriteria: ["x"] }), /does not fit: 2 agents left of 2/);
  assert.throws(() => team.spawnCrowd({ type: "skeptic", count: 2, scope: ["/"], successCriteria: ["x"] }), /Cards are for testers/);
});
