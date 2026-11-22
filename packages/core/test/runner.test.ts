// Agent runner + tool layer end to end, with a scripted model so no key is needed:
// real browser, real tools, real findings board, cost tracking, budget and kill switch.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { z } from "zod";
import { startRun, runAgent, allTools, boardState, buildSystem, lighthouseAudit, Guard, type LLMProvider, type LLMResponse, type ChatInput, type TripwireConfig } from "../src/index.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PORT = 4198;
const DEMO = `http://127.0.0.1:${PORT}`;
let demo: ChildProcess;
const cfg: TripwireConfig = { name: "runner-test", targets: [{ url: DEMO, env: "staging" }], rateLimitPerSecond: 50, budgetUsd: 1,
  testAccounts: [{ role: "userA", email: "usera@courtside.test", password: "Courtside#A1" }] };

before(async () => {
  demo = spawn(process.execPath, [join(ROOT, "demo-target", "server.js")], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(DEMO); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(() => demo.kill());

/** A fake model that plays back a fixed list of tool calls, one per turn. */
function scripted(turns: { calls?: { name: string; input: Record<string, unknown> }[]; text?: string }[], seen: ChatInput[] = []): LLMProvider {
  let i = 0;
  return {
    id: "anthropic", model: "claude-haiku-5-5",
    async chat(input): Promise<LLMResponse> {
      seen.push(input);
      const t = turns[Math.min(i++, turns.length - 1)];
      const toolCalls = (t.calls ?? []).map((c, n) => ({ id: `c${i}_${n}`, name: c.name, input: c.input }));
      return { provider: "anthropic", model: "claude-haiku-5-5", text: t.text ?? "", toolCalls, stopReason: toolCalls.length ? "tool_use" : "end", usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 }, native: [] };
    },
  };
}

const Output = z.object({ status: z.enum(["PASS", "BLOCKED", "FAIL"]), findingIds: z.array(z.string()) });

test("runner: an agent tests the demo with real tools and files an evidenced bug", async () => {
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-run-")), cfg, { kind: "test" });
  const seen: ChatInput[] = [];
  const events: string[] = [];
  const model = scripted([
    { calls: [{ name: "browser.open", input: { url: `${DEMO}/signup`, viewport: "1440x900" } }] },
    { calls: [{ name: "browser.snapshot", input: {} }] },
    { calls: [{ name: "browser.fill", input: { target: { label: "Email" }, value: "newuser@courtside.test" } }, { name: "browser.click", input: { target: { role: "button", name: "Create account" } } }] },
    { calls: [{ name: "browser.screenshot", input: { label: "signup-empty-password" } }] },
    { calls: [{ name: "findings.post", input: {
      type: "bug", title: "Sign-up accepts an empty password", page: "/signup", element: "Password field", severity: "High", priority: "P1",
      stepsToReproduce: ["Open /signup", "Enter an email, leave password empty", "Press Create account"], expected: "Validation error", actual: "Account created",
      evidence: [{ kind: "screenshot", path: "evidence/functional-1-signup-empty-password.png" }],
    } }] },
    { calls: [{ name: "submit_result", input: { status: "FAIL", findingIds: ["F-001"] } }] },
  ], seen);
  const res = await runAgent(run, {
    id: "functional-1", system: buildSystem(ROOT, "functional"), task: "Test /signup validation.",
    model, tools: allTools, stepBudget: 10, outputSchema: Output, onEvent: (e) => events.push(e.type),
  });
  assert.equal(res.status, "done", res.error);
  assert.deepEqual(res.output, { status: "FAIL", findingIds: ["F-001"] });
  assert.equal(res.stepsUsed, 6);

  const toolTurns = res.messages.filter((m) => m.role === "tool") as { results: { content: string; isError?: boolean }[] }[];
  assert.match(toolTurns[1].results[0].content, /url: .*\/signup/, "snapshot returned the accessibility tree");
  for (const t of toolTurns.slice(0, 5)) for (const r of t.results) assert.ok(!r.isError, r.content);
  assert.ok(seen[0].system.includes("Functional"), "system prompt = shared rules + playbook");
  assert.ok(seen[0].cacheSystem, "playbook prompt marked for caching");
  assert.ok(seen[0].tools!.some((t) => t.name === "submit_result"));

  const board = boardState(run.dir);
  assert.equal(board.length, 1);
  assert.equal(board[0].type, "bug");
  assert.equal(board[0].agent, "functional-1");
  assert.ok(existsSync(join(run.dir, "evidence", "functional-1-signup-empty-password.png")));
  const steps = readFileSync(join(run.dir, "steps.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(steps.length, 6);
  assert.ok(steps.every((s) => typeof s.ms === "number" && s.agentId === "functional-1"));
  assert.ok(existsSync(join(run.dir, "evidence", "videos", "functional-1")), "video recorded");
  assert.ok(events.includes("llm") && events.includes("tool"));
  const cost = run.cost.snapshot();
  assert.equal(cost.agents[0].calls, 6);
  assert.ok(cost.totalUsd > 0);
});

test("runner: evidence gate turns a bug without evidence into needs_review", async () => {
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-run-")), cfg, { kind: "test" });
  const res = await runAgent(run, {
    id: "exploratory-1", system: "test", task: "x", tools: allTools, stepBudget: 3,
    model: scripted([{ calls: [{ name: "findings.post", input: { type: "bug", title: "Looks broken somehow", severity: "Low", priority: "P4", stepsToReproduce: ["x"], expected: "y", actual: "z" } }] }, { text: "done" }]),
  });
  assert.equal(res.status, "done");
  assert.equal(boardState(run.dir)[0].type, "needs_review");
});

test("runner: step budget, run budget and kill switch stop the agent", async () => {
  const loop = () => scripted([{ calls: [{ name: "findings.list", input: {} }] }]);
  const r1 = await runAgent(startRun(mkdtempSync(join(tmpdir(), "tw-run-")), cfg), { id: "a", system: "s", task: "t", tools: allTools, stepBudget: 3, model: loop() });
  assert.equal(r1.status, "out_of_steps");
  assert.equal(r1.stepsUsed, 3);

  const poor = startRun(mkdtempSync(join(tmpdir(), "tw-run-")), cfg, {}, { usd: 0.00005 });
  const r2 = await runAgent(poor, { id: "b", system: "s", task: "t", tools: allTools, stepBudget: 50, model: loop() });
  assert.equal(r2.status, "budget");
  assert.ok(poor.cost.stopSpawning);

  const run = startRun(mkdtempSync(join(tmpdir(), "tw-run-")), cfg);
  const model = scripted([{ calls: [{ name: "browser.open", input: { url: DEMO } }] }, { calls: [{ name: "browser.snapshot", input: {} }] }]);
  const p = runAgent(run, { id: "c", system: "s", task: "t", tools: allTools, stepBudget: 100, model,
    onEvent: (e) => { if (e.type === "tool" && e.step.tool === "browser.snapshot") void run.kill.kill("user pressed Stop"); } });
  const r3 = await p;
  assert.equal(r3.status, "stopped");
  assert.match(r3.error ?? "", /Stop/);
});

test("runner: a submit with the wrong shape is sent back for repair", async () => {
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-run-")), cfg);
  const res = await runAgent(run, {
    id: "smoke-1", system: "s", task: "t", tools: [], stepBudget: 5, outputSchema: Output,
    model: scripted([{ calls: [{ name: "submit_result", input: { status: "OK" } }] }, { calls: [{ name: "submit_result", input: { status: "PASS", findingIds: [] } }] }]),
  });
  assert.equal(res.status, "done");
  assert.deepEqual(res.output, { status: "PASS", findingIds: [] });
  const repair = res.messages.find((m) => m.role === "tool" && m.results[0].isError);
  assert.ok(repair, "validation error returned to the model");
});

test("a11y.scan and perf.lighthouse on the demo", { timeout: 180_000 }, async () => {
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-run-")), cfg);
  const model = scripted([
    { calls: [{ name: "browser.open", input: { url: `${DEMO}/login`, viewport: "375x812" } }] },
    { calls: [{ name: "a11y.scan", input: { label: "a11y-login" } }] },
    { calls: [{ name: "browser.setNetwork", input: { profile: "slow-3g" } }] },
    { text: "done" },
  ]);
  const res = await runAgent(run, { id: "usability-1", system: "s", task: "t", tools: allTools, stepBudget: 5, model });
  assert.equal(res.status, "done", res.error);
  const scan = res.messages.filter((m) => m.role === "tool")[1] as { results: { content: string; isError?: boolean }[] };
  assert.ok(!scan.results[0].isError, scan.results[0].content);
  assert.match(scan.results[0].content, /"violations": \d+/);

  const lh = await lighthouseAudit({ guard: new Guard(cfg) }, `${DEMO}/`, { formFactor: "desktop", outDir: run.dir });
  assert.ok(lh.scores.performance > 0 && lh.scores.accessibility > 0, JSON.stringify(lh.scores));
  assert.ok(lh.saved && existsSync(join(run.dir, lh.saved)));
  console.log("lighthouse:", JSON.stringify({ scores: lh.scores, metrics: lh.metrics }));
});
