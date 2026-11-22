// App mode PR runs with scripted models (no keys): Change Impact plans from the diff, the scope
// guard refuses an agent outside the plan, and the verdict counts only bugs the change introduced.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { boardState, readChange, runPr, type LLMProvider, type LLMResponse, type TripwireConfig } from "../src/index.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PORT = 4196;
const HEAD = `http://127.0.0.1:${PORT}`;
const BASE = "http://127.0.0.1:4195";
let demo: ChildProcess;
const cfg: TripwireConfig = {
  name: "pr-team-test", rateLimitPerSecond: 50, budgetUsd: 5, criticalFlows: ["book a court and pay"],
  targets: [{ url: HEAD, env: "preview" }, { url: BASE, env: "preview" }],
};

before(async () => {
  demo = spawn(process.execPath, [join(ROOT, "demo-target", "server.js")], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(HEAD); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(() => demo.kill());

function repoWithChange() {
  const dir = mkdtempSync(join(tmpdir(), "tw-prt-repo-"));
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=Tripwire Test", "-c", "user.email=test@tripwire.invalid", "-c", "core.autocrlf=false", ...a], { cwd: dir, encoding: "utf8" });
  const w = (p: string, s: string) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), s); };
  g("init", "-q", "-b", "main");
  w("src/booking.js", "export const total = (slots) => slots.reduce((s, x) => s + x.price, 0);\n");
  g("add", "-A"); g("commit", "-qm", "base");
  g("checkout", "-q", "-b", "tidy");
  w("src/booking.js", "export const total = (slots) => slots.reduce((s, x) => s + x.price);\n");
  g("commit", "-qam", "Tidy booking creation");
  return dir;
}

type Call = { name: string; input: Record<string, unknown> };
function scripted(turns: (Call[] | ((last: string) => Call[]))[]): LLMProvider {
  let i = 0;
  return {
    id: "anthropic", model: "scripted",
    async chat(input): Promise<LLMResponse> {
      const last = input.messages.at(-1);
      const lastText = last?.role === "tool" ? last.results.map((r) => r.content).join("\n") : last?.role === "user" ? last.content : "";
      const t = turns[Math.min(i++, turns.length - 1)];
      const calls = typeof t === "function" ? t(lastText) : t;
      return { provider: "anthropic", model: "scripted", text: "", toolCalls: calls.map((c, n) => ({ id: `c${i}_${n}`, ...c })), stopReason: "tool_use", usage: { inputTokens: 300, outputTokens: 60, cacheReadTokens: 0, cacheWriteTokens: 0 }, native: [] };
    },
  };
}
const submit = (o: Record<string, unknown>): Call[] => [{ name: "submit_result", input: o }];

async function prRun(onBase: "reproduces" | "does not reproduce") {
  const root = mkdtempSync(join(tmpdir(), "tw-prt-root-"));
  cpSync(join(ROOT, "playbooks"), join(root, "playbooks"), { recursive: true });
  const repo = repoWithChange();
  const leadSaw: string[] = [];
  const byType: Record<string, () => LLMProvider> = {
    "change-impact": () => scripted([
      [{ name: "git.diff", input: {} }],
      (out) => {
        assert.match(out, /reduce\(\(s, x\) => s \+ x\.price\)/, "Change Impact reads the real diff");
        return submit({
          changedAreas: [{ file: "src/booking.js", summary: "booking total adds slots without a start value", features: ["booking"], risk: "High" }],
          risk: "High", riskReason: "The money maths for every booking changed.",
          recommendedPlan: [{ agent: "functional", scope: ["/courts", "/bookings"], successCriteria: ["booking totals match the slots picked"], why: "Totals changed." }],
          fixHints: { "src/booking.js": { features: ["booking"], functions: ["total"], check: "reduce has no initial value" } },
        });
      },
    ]),
    smoke: () => scripted([submit({ status: "PASS", summary: "Home and courts load.", findingIds: [] })]),
    functional: () => scripted([
      [{ name: "browser.open", input: { url: `${HEAD}/bookings` } }],
      [{ name: "browser.screenshot", input: { label: "total" } }],
      (out) => [{ name: "findings.post", input: { type: "bug", title: "Booking total shows LKR NaN", page: "/bookings", element: "Total", severity: "High", priority: "P1", stepsToReproduce: ["Log in", "Open My bookings"], expected: "LKR 2,500", actual: "LKR NaN", evidence: [{ kind: "screenshot", path: JSON.parse(out).path }] } }],
      submit({ status: "FAIL", summary: "Totals are broken.", findingIds: ["F-001"] }),
    ]),
    reviewer: () => scripted([
      [{ name: "findings.review", input: { findingId: "F-001", decision: "confirm", severity: "High", priority: "P1", reason: "Reproduced 2/2 on the head build.", reproduced: "yes", onBase } }],
      submit({ status: "PASS", summary: "Confirmed F-001.", findingIds: ["F-001"] }),
    ]),
    report: () => scripted([submit({ reportMarkdown: "# PR report", fixGuides: [{ findingId: "F-001", whereToLook: "src/booking.js total()", confidence: "high", why: "reduce has no initial value", retest: "Book one slot; total is LKR 2,500." }] })]),
  };
  const lead = scripted([
    (out) => { leadSaw.push(out); return [{ name: "agent.spawn", input: { type: "exploratory", scope: ["/"], successCriteria: ["poke around"] } }]; },
    (out) => { leadSaw.push(out); return [
      { name: "agent.spawn", input: { type: "smoke", scope: ["book a court and pay"], successCriteria: ["home loads"] } },
      { name: "agent.spawn", input: { type: "functional", scope: ["/courts", "/bookings"], successCriteria: ["totals match"] } },
    ]; },
    [{ name: "agent.wait", input: { timeoutSec: 60 } }],
    [{ name: "agent.wait", input: { timeoutSec: 60 } }],
    [{ name: "agent.spawn", input: { type: "reviewer", scope: ["F-001"], successCriteria: ["reproduced twice", "checked on the base build"] } }],
    [{ name: "agent.wait", input: { timeoutSec: 60 } }],
    [{ name: "run.compile", input: { verdict: "PASS", executiveSummary: "Tested the booking change.", confirmedFindingIds: ["F-001"], uncovered: [{ area: "Exploratory", reason: "not in the change plan" }] } }],
  ]);
  const res = await runPr(
    { root, cfg, repo, base: "main", head: "tidy", headUrl: HEAD, baseUrl: BASE, title: "Tidy booking creation", mode: "app" },
    { concurrency: 2, reportPdf: false, providerFor: (role, type) => (role === "lead" ? lead : (byType[type] ?? byType.smoke)()) },
  );
  return { res, leadSaw, root };
}

test("pr team: Change Impact plans, the scope guard refuses extras, a new High fails the PR", { timeout: 120_000 }, async () => {
  const { res, leadSaw } = await prRun("does not reproduce");
  const dir = res.dir;
  const change = readChange(dir)!;
  assert.equal(change.plan?.source, "change-impact");
  assert.deepEqual(change.plan?.agents.map((a) => a.type), ["smoke", "functional"]);
  assert.ok(!change.plan?.allowedTypes.includes("exploratory"));
  assert.match(leadSaw.join("\n"), /Change plan|change plan/i, "the Lead's brief carries the plan");

  const steps = readFileSync(join(dir, "steps.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const refused = steps.find((s) => s.agentId === "lead" && s.tool === "agent.spawn" && /exploratory/.test(JSON.stringify(s.input ?? s)));
  assert.ok(refused, "the Lead tried exploratory");
  assert.equal(refused.ok, false);
  assert.match(refused.output, /not in this PR's change plan/);

  const f1 = boardState(dir).find((e) => e.id === "F-001")!;
  assert.equal(f1.onBase, "does not reproduce");
  assert.equal(res.verdict, "FAIL", "code overrides the Lead's PASS");
  const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  assert.equal(run.verdict, "FAIL");
  assert.equal(run.kind, "pr");
  assert.ok((run.verdictNotes as string[]).some((n) => /Tripwire's rules|the Lead said/i.test(n)));
  const comment = readFileSync(join(dir, "pr-comment.md"), "utf8");
  assert.match(comment, /Tripwire QA: FAIL/);
  assert.match(comment, /Booking total shows LKR NaN/);
  assert.match(comment, /src\/booking\.js total\(\)/, "the Fix guide's where-to-look lands in the comment");
  assert.match(readFileSync(join(dir, "report.html"), "utf8"), /What changed/);
});

test("pr team: a High that is already on the base branch does not fail the PR", { timeout: 120_000 }, async () => {
  const { res } = await prRun("reproduces");
  assert.equal(res.verdict, "PASS");
  const comment = readFileSync(join(res.dir, "pr-comment.md"), "utf8");
  assert.match(comment, /Tripwire QA: PASS/);
  assert.match(comment, /Already on `main`/);
  assert.equal(res.check.conclusion, "success");
});
