// The user crowd with scripted models (no keys): Tripwire counts the outcomes itself, checks
// milestones against the real page, never takes "done" on a user's word, and sends a place where
// three or more users stopped to the board.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, cpSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { Team, boardState, outcomeOf, placeOf, milestoneHit, summarize, compareCrowds, resolveGoal, readCrowd, type CrowdUser, type CrowdGoalT, type LLMProvider, type LLMResponse, type TripwireConfig } from "../src/index.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
let server: Server;
let base = "";
before(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><title>${path}</title><h1>${path === "/done" ? "Order confirmed" : `Page ${path}`}</h1><a href="/shop">Shop</a> <a href="/pay">Pay</a>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());

const goal: CrowdGoalT = { name: "buy something", start: "/", milestones: [{ name: "Shop", url: "^/shop" }, { name: "Pay", url: "^/pay" }, { name: "Done", text: "Order confirmed" }] };

test("crowd: outcomes, places and milestones are worked out in code", () => {
  const o = (said: "done" | "gave_up" | undefined, status: string, milestones: string[], g = goal, overBudget = false) => outcomeOf({ said, status, goal: g, milestones, overBudget });
  assert.deepEqual(o("done", "done", ["Shop", "Pay", "Done"]), { outcome: "reached", verified: true });
  assert.deepEqual(o(undefined, "out_of_steps", ["Shop", "Pay", "Done"]), { outcome: "reached", verified: true }, "the page showed it, whatever the user said");
  assert.deepEqual(o("done", "done", ["Shop", "Pay"]), { outcome: "stuck", verified: false }, "saying done is not enough when the last milestone never showed");
  assert.deepEqual(o("gave_up", "done", ["Shop"]), { outcome: "gave_up", verified: false });
  assert.deepEqual(o(undefined, "out_of_steps", []), { outcome: "stuck", verified: false });
  assert.deepEqual(o(undefined, "budget", ["Shop"]), { outcome: "out_of_budget", verified: false }, "running out of budget is never 'gave up'");
  assert.deepEqual(o(undefined, "out_of_steps", [], goal, true), { outcome: "out_of_budget", verified: false });
  assert.deepEqual(o(undefined, "failed", []), { outcome: "error", verified: false });
  const free: CrowdGoalT = { name: "look around", milestones: [] };
  assert.deepEqual(o("done", "done", [], free), { outcome: "reached", verified: null }, "with no milestones the claim is all there is, and it is marked as such");

  assert.equal(placeOf("http://x.test/bookings/1021?a=1"), "/bookings/:id");
  assert.equal(placeOf("http://x.test/"), "/");
  assert.equal(milestoneHit({ name: "Pay", url: "^/pay" }, "http://x.test/pay?court=1", ""), true);
  assert.equal(milestoneHit({ name: "Pay", url: "^/pay" }, "http://x.test/shop/pay", ""), false);
  assert.equal(milestoneHit({ name: "Done", text: "order confirmed" }, "http://x.test/any", "Thanks! Order Confirmed."), true);
  assert.equal(milestoneHit({ name: "Bad", url: "(" }, "http://x.test/", ""), false, "a broken pattern matches nothing");

  const cfg = { name: "x", targets: [{ url: "http://x.test", env: "staging" }], criticalFlows: ["sign up"], crowd: { goals: [goal] } } as TripwireConfig;
  assert.equal(resolveGoal(cfg, undefined).name, "buy something");
  assert.equal(resolveGoal(cfg, "Buy Something").milestones.length, 3, "a named goal brings its milestones");
  assert.deepEqual(resolveGoal(cfg, "cancel a booking"), { name: "cancel a booking", milestones: [] });
  assert.throws(() => resolveGoal({ name: "x", targets: [{ url: "http://x.test", env: "staging" }] } as TripwireConfig, undefined), /needs a goal/);
});

const user = (n: number, persona: string, outcome: CrowdUser["outcome"], where = "/pay", milestones: string[] = []): CrowdUser => ({ id: `user-${n}`, persona, device: "1440x900", outcome, verified: outcome === "reached", steps: 5, patience: 20, where, milestones, evidence: [], costUsd: 0 });

test("crowd: base against head shows who was lost, and warns when the crowd is small", () => {
  const all = ["Shop", "Pay", "Done"];
  const baseRun = summarize(goal, 7, "http://base", [user(1, "First-timer", "reached", "/done", all), user(2, "Power user", "reached", "/done", all), user(3, "Phone in a hurry", "reached", "/done", all), user(4, "First-timer", "gave_up", "/pay", ["Shop", "Pay"])]);
  const headRun = summarize(goal, 7, "http://head", [user(1, "First-timer", "reached", "/done", all), user(2, "Power user", "reached", "/done", all), user(3, "Phone in a hurry", "gave_up", "/pay", ["Shop", "Pay"]), user(4, "First-timer", "gave_up", "/pay", ["Shop", "Pay"])]);
  const c = compareCrowds(baseRun, headRun, "run-base");
  assert.equal(c.delta, -1);
  assert.deepEqual(c.lost, ["user-3"]);
  assert.deepEqual(c.gained, []);
  assert.deepEqual(c.byPersona.find((p) => p.persona === "Phone in a hurry"), { persona: "Phone in a hurry", base: "1 of 1", head: "0 of 1", delta: -1 });
  assert.deepEqual(c.funnel.find((f) => f.milestone === "Done"), { milestone: "Done", base: 3, head: 2 });
  assert.match(c.warning ?? "", /Only 4 users a side/);
  // Fix the defect and the comparison flips.
  assert.equal(compareCrowds(headRun, baseRun).delta, 1);
  assert.deepEqual(compareCrowds(headRun, baseRun).gained, ["user-3"]);
  assert.match(compareCrowds(baseRun, { ...headRun, seed: 8 }).warning ?? "", /different seeds/);
  assert.deepEqual(headRun.stuckAt[0], { where: "/pay", users: ["user-3", "user-4"], outcomes: { gave_up: 2 }, evidence: [] });
});

type Call = { name: string; input: Record<string, unknown> };
const turn = (calls: Call[], n: number): LLMResponse => ({ provider: "anthropic", model: "scripted", text: "", toolCalls: calls.map((c, i) => ({ id: `c${n}_${i}`, ...c })), stopReason: "tool_use", usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }, native: [] });
const scripted = (turns: Call[][], seen?: string[]): LLMProvider => {
  let n = 0;
  return { id: "anthropic", model: "scripted", async chat(input) { if (n === 0) seen?.push(input.system); return turn(turns[Math.min(n, turns.length - 1)], n++); } };
};
const go = (path: string): Call[] => [{ name: "browser.goto", input: { url: path } }];
const open = (): Call[] => [{ name: "browser.open", input: { url: "PLACEHOLDER" } }];

test("crowd run: seven users, counted in code, with a false claim caught and a common stuck point sent to the board", { timeout: 180_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "tw-crowd-"));
  cpSync(join(ROOT, "playbooks"), join(root, "playbooks"), { recursive: true });
  const cfg: TripwireConfig = { name: "crowd-test", targets: [{ url: base, env: "staging" }], rateLimitPerSecond: 100, budgetUsd: 3, crowd: { goals: [goal] } };
  const start = [{ name: "browser.open", input: { url: `${base}/` } }];
  const finish = (): Call[][] => [start, go("/shop"), go("/pay"), go("/done"), [{ name: "crowd.done", input: { claim: "The page says Order confirmed." } }]];
  const quitAtShop = (): Call[][] => [start, go("/shop"), [{ name: "crowd.give_up", input: { reason: "I cannot see how to add anything to a basket from here.", wanted: "add an item" } }]];
  const scripts: (() => Call[][])[] = [
    finish, finish, quitAtShop,
    () => [start, go("/shop"), go("/pay"), [{ name: "crowd.done", input: { claim: "I pressed pay so it must be done." } }]],
    () => [start, [{ name: "browser.snapshot", input: {} }]],        // keeps looking until patience runs out
    quitAtShop, quitAtShop,
  ];
  void open;
  let made = 0;
  const systems: string[] = [];
  const events: { type: string; [k: string]: unknown }[] = [];
  const team = new Team({
    root, cfg, kind: "crowd", concurrency: 3, reportPdf: false, onEvent: (e) => events.push(e),
    providerFor: (_role, type) => type === "crowd-user" ? scripted(scripts[made++](), systems) : scripted([[{ name: "submit_result", input: {} }]]),
  });
  const res = await team.startCrowd({ users: 7, seed: 11 });

  const c = res.crowd;
  assert.deepEqual(c.counts, { reached: 2, gave_up: 3, stuck: 2, out_of_budget: 0, stopped: 0, error: 0 });
  assert.equal(res.verdict, "2 of 7 reached the goal");
  assert.deepEqual(c.funnel, [{ milestone: "Shop", reached: 6 }, { milestone: "Pay", reached: 3 }, { milestone: "Done", reached: 2 }]);
  const u = (n: number) => c.users.find((x) => x.id === `user-${n}`)!;
  assert.deepEqual([u(1).outcome, u(1).verified, u(1).where], ["reached", true, "/done"]);
  assert.deepEqual([u(4).outcome, u(4).verified, u(4).where], ["stuck", false, "/pay"], "user 4 said done, but the confirmation never showed");
  assert.equal(u(4).said, "I pressed pay so it must be done.");
  assert.deepEqual([u(5).outcome, u(5).where, u(5).steps], ["stuck", "/", u(5).patience], "user 5 used up its patience on the home page");
  assert.equal(u(3).outcome, "gave_up");
  assert.match(u(3).said ?? "", /cannot see how to add[\s\S]*Wanted: add an item/);
  for (const n of [3, 4, 5]) { assert.ok(u(n).evidence.length >= 1, `user ${n} left a screenshot`); assert.ok(existsSync(join(res.dir, u(n).evidence[0]))); }
  assert.equal(new Set(c.users.map((x) => x.persona)).size, 7, "seven different personas");
  assert.equal(c.byPersona.reduce((s, p) => s + p.users, 0), 7);
  assert.deepEqual(c.stuckAt[0].where, "/shop");
  assert.deepEqual(c.stuckAt[0].users, ["user-3", "user-6", "user-7"]);

  // Each user read its own persona and the crowd playbook, and its browser was set up for it.
  assert.equal(systems.length, 7);
  assert.ok(systems.every((s) => s.includes("# Crowd User Playbook") && s.includes("## Who you are")));
  assert.equal(new Set(systems.map((s) => s.split("## Who you are")[1])).size, 7);

  // The shared stuck point is on the board for a person to look at, with the screenshots. One-off stops are not.
  const board = boardState(res.dir);
  assert.equal(board.length, 1);
  assert.equal(board[0].type, "needs_review");
  assert.equal(board[0].title, "3 of 7 crowd users stopped at /shop");
  assert.equal(board[0].evidence!.length, 3);

  assert.deepEqual(readCrowd(res.dir)!.counts, c.counts);
  const run = JSON.parse(readFileSync(join(res.dir, "run.json"), "utf8"));
  assert.deepEqual([run.kind, run.status, run.verdict, run.crowd.seed], ["crowd", "finished", "2 of 7 reached the goal", 11]);
  const html = readFileSync(join(res.dir, "report.html"), "utf8");
  assert.ok(html.includes("<h2>User crowd</h2>") && html.includes("<b>2 of 7</b> simulated users reached the goal"));
  assert.ok(html.includes("said done, the page disagreed"));
  assert.ok(html.includes("In its own words (opinion, not evidence)"));
  for (const t of ["crowd.started", "crowd.user", "run.finished"]) assert.ok(events.some((e) => e.type === t), t);
  assert.match(String(events.find((e) => e.type === "crowd.started")!.estimate), /7 agents, about \d+ model calls/);
  for (let n = 1; n <= 7; n++) assert.ok(existsSync(join(res.dir, "agents", `user-${n}.json`)));

  // Same seed, same personas in the same order.
  made = 0;
  const again = await new Team({ root, cfg, kind: "crowd", concurrency: 3, reportPdf: false, providerFor: (_r, type) => type === "crowd-user" ? scripted(scripts[made++]()) : scripted([[{ name: "submit_result", input: {} }]]) }).startCrowd({ users: 7, seed: 11 });
  assert.deepEqual(again.crowd.users.map((x) => x.persona), c.users.map((x) => x.persona));
  assert.deepEqual(compareCrowds(c, again.crowd).delta, 0);
});
