// Phase 5 mechanics with scripted models (no keys): the Lead plans, spawns agents
// that run in parallel with their own browsers, receives requests, merges duplicates,
// gets a reviewer, defines a custom agent, updates coverage and compiles a report.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, cpSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { Team, boardState, resolveModels, rolesLine, type LLMProvider, type LLMResponse, type TripwireConfig } from "../src/index.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PORT = 4197;
const DEMO = `http://127.0.0.1:${PORT}`;
let demo: ChildProcess;
const cfg: TripwireConfig = { name: "team-test", targets: [{ url: DEMO, env: "staging" }], rateLimitPerSecond: 50, budgetUsd: 5, challenge: "off",
  testAccounts: [{ role: "userA", email: "usera@courtside.test", password: "Courtside#A1" }] };

before(async () => {
  demo = spawn(process.execPath, [join(ROOT, "demo-target", "server.js")], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(DEMO); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(() => demo.kill());

/** A project root with the real playbooks, in a temp folder (custom playbooks get written there). */
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), "tw-team-"));
  cpSync(join(ROOT, "playbooks"), join(root, "playbooks"), { recursive: true });
  return root;
}

type Call = { name: string; input: Record<string, unknown> };
function scripted(turns: (Call[] | ((last: string) => Call[]))[], model = "scripted"): LLMProvider {
  let i = 0;
  return {
    id: "anthropic", model,
    async chat(input): Promise<LLMResponse> {
      const last = input.messages.at(-1);
      const lastText = last?.role === "tool" ? last.results.map((r) => r.content).join("\n") : last?.role === "user" ? last.content : "";
      const t = turns[Math.min(i++, turns.length - 1)];
      const calls = typeof t === "function" ? t(lastText) : t;
      return { provider: "anthropic", model, text: "", toolCalls: calls.map((c, n) => ({ id: `c${i}_${n}`, ...c })), stopReason: "tool_use", usage: { inputTokens: 500, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 }, native: [] };
    },
  };
}

const submit = (o: Record<string, unknown>): Call[] => [{ name: "submit_result", input: o }];
const bug = (title: string, shot: string) => ({
  type: "bug", title, page: "/signup", element: "Password", severity: "High", priority: "P1",
  stepsToReproduce: ["Open /signup", "Leave password empty", "Submit"], expected: "Error", actual: "Account created",
  evidence: [{ kind: "screenshot", path: shot }],
});

const CUSTOM = `# Date Picker Agent Playbook

## Mission
Test date pickers.

## When the Lead should use this agent
When dates matter.

## Inputs you will receive
Routes.

## Procedure
1. Try past dates.

## Techniques and checklists
- Past, future, impossible dates.

## How to judge pass or fail
Bug if a past date is accepted.

## Worked examples
### One
A past date booked.

### Two
An impossible date booked.

## Common false positives to avoid
- Time zones.

## Output schema
\`\`\`json
{ "status": "PASS" }
\`\`\`

## Stop conditions
- Scope covered.
`;

test("team: Lead plans, spawns in parallel, merges, reviews, defines a custom agent and compiles", { timeout: 120_000 }, async () => {
  const root = tempRoot();
  const events: string[] = [];
  const byType: Record<string, () => LLMProvider> = {
    recon: () => scripted([
      [{ name: "crawl.sitemap", input: { url: DEMO, depth: 1 } }],
      submit({ status: "PASS", summary: "Mapped the app.", findingIds: [], data: { routes: ["/", "/signup", "/login", "/courts"] } }),
    ]),
    functional: () => scripted([
      [{ name: "browser.open", input: { url: `${DEMO}/signup` } }],
      [{ name: "browser.screenshot", input: { label: "signup" } }],
      (out) => [{ name: "findings.post", input: bug("Sign-up accepts an empty password", JSON.parse(out).path) }],
      [{ name: "agent.request", input: { need: "date picker testing", reason: "booking dates look unchecked", scope: ["/courts"] } }],
      submit({ status: "FAIL", summary: "Sign-up has no password check.", findingIds: ["F-001"], coverage: [{ feature: "Sign-up", testType: "functional", result: "Failed" }] }),
    ]),
    "end-to-end": () => scripted([
      [{ name: "browser.open", input: { url: `${DEMO}/signup` } }],
      [{ name: "browser.screenshot", input: { label: "dup" } }],
      (out) => [{ name: "findings.post", input: bug("Sign-up accepts an empty password", JSON.parse(out).path) }],
      submit({ status: "FAIL", summary: "Same sign-up bug.", findingIds: ["F-002"] }),
    ]),
    reviewer: () => scripted([
      [{ name: "findings.review", input: { findingId: "F-001", decision: "confirm", severity: "Critical", priority: "P1", reason: "Reproduced 2/2 with screenshot.", reproduced: "yes", fixHint: "Check the sign-up handler: password is only validated when present." } }],
      submit({ status: "PASS", summary: "Confirmed F-001 as Critical.", findingIds: ["F-001"], data: { reviews: [{ findingId: "F-001", decision: "confirm" }] } }),
    ]),
    "custom-date-picker": () => scripted([submit({ status: "PASS", summary: "Dates checked.", findingIds: [] })]),
    report: () => scripted([submit({ reportMarkdown: "# Courtside report\n\n**Verdict: Not ready**\n\n![signup](evidence/functional-1-signup.png)", fixGuides: [{ findingId: "F-001", whereToLook: "POST /signup handler", confidence: "medium", why: "The 302 to /courts came back for an empty password.", retest: "Sign up with an empty password. Expected: an error, no account." }] })]),
  };
  let leadSaw = "";
  const lead = scripted([
    [{ name: "browser.open", input: { url: DEMO } }],                       // must fail: the Lead has no browser
    [{ name: "agent.spawn", input: { type: "recon", scope: [DEMO], successCriteria: ["routes mapped"] } }],
    [{ name: "agent.wait", input: {} }],
    [{ name: "plan.write", input: { features: [{ name: "Sign-up", routes: ["/signup"], risk: "Critical" }], criticalFlows: ["sign up and book"] } }],
    [
      { name: "agent.spawn", input: { type: "functional", scope: ["/signup"], successCriteria: ["empty, short and valid passwords tried"] } },
      { name: "agent.spawn", input: { type: "end-to-end", scope: ["sign up and book"], successCriteria: ["journey completed"] } },
    ],
    [{ name: "agent.wait", input: { timeoutSec: 60 } }],
    (out) => { leadSaw += out; return [{ name: "agent.wait", input: { timeoutSec: 60 } }]; },
    (out) => { leadSaw += out; return [{ name: "findings.review", input: { findingId: "F-002", decision: "merge", duplicateOf: "F-001", reason: "Same page, element and error." } }]; },
    [{ name: "agent.spawn", input: { type: "reviewer", scope: ["F-001"], successCriteria: ["reproduced twice"] } }],
    [{ name: "agent.define", input: { name: "Date Picker", playbook: CUSTOM } }],
    [{ name: "agent.spawn", input: { type: "custom-date-picker", scope: ["/courts"], successCriteria: ["past dates tried"] } }],
    [{ name: "agent.wait", input: { timeoutSec: 60 } }],
    (out) => { leadSaw += out; return [{ name: "agent.wait", input: { timeoutSec: 60 } }]; },
    [{ name: "coverage.update", input: { rows: [{ feature: "Sign-up", cells: { Functional: "Failed", E2E: "Failed", Usability: "Not run" } }] } }],
    [{ name: "run.compile", input: { verdict: "Ready with risks", executiveSummary: "One bug.", confirmedFindingIds: ["F-001"], uncovered: [{ area: "Usability", reason: "budget" }] } }],
  ], "lead-model");

  const team = new Team({
    root, cfg, concurrency: 2, reportPdf: false,
    providerFor: (role, type) => (role === "lead" ? lead : (byType[type] ?? byType.recon)()),
    onEvent: (e) => events.push(e.type),
  });
  const res = await team.start();
  const dir = res.dir;

  // The Lead could not open a browser.
  const leadFile = readFileSync(join(dir, "steps.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((s) => s.agentId === "lead");
  assert.equal(leadFile[0].tool, "browser.open");
  assert.match(leadFile[0].output, /unknown tool/);

  // Agents ran with their own ids and wrote results.
  for (const id of ["recon-1", "functional-1", "end-to-end-1", "reviewer-1", "custom-date-picker-1"]) assert.ok(existsSync(join(dir, "agents", `${id}.json`)), id);
  assert.ok(existsSync(join(dir, "app-map.json")));
  assert.match(leadSaw, /functional-1 requests: date picker testing/, "the Lead received the sub-agent's request");

  // Dedupe + merge + review.
  const board = boardState(dir);
  const f1 = board.find((e) => e.id === "F-001")!, f2 = board.find((e) => e.id === "F-002")!;
  assert.equal(f2.duplicateOf, "F-001", "auto-dedupe or Lead merge marks the duplicate");
  assert.equal(f1.severity, "Critical");
  assert.equal(f1.reviewedBy, "reviewer-1");
  assert.match(f1.fixHint ?? "", /sign-up handler/);

  // Custom playbook saved.
  assert.ok(existsSync(join(root, "playbooks", "custom", "date-picker.md")));

  // Verdict enforced in code: a confirmed Critical can't be "Ready with risks".
  assert.equal(res.verdict, "Not ready");
  const runJson = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  assert.equal(runJson.status, "finished");
  assert.equal(runJson.verdict, "Not ready");
  assert.ok(existsSync(join(dir, "report.html")) && existsSync(join(dir, "bugs", "F-001.md")) && existsSync(join(dir, "coverage.md")) && existsSync(join(dir, "plan.md")));
  assert.match(readFileSync(join(dir, "coverage.md"), "utf8"), /\| Sign-up \| Failed \| Failed \| Not run \|/);
  // Tripwire renders the bug file from the board; the Reporter's Fix Guide lands in it.
  const bugMd = readFileSync(join(dir, "bugs", "F-001.md"), "utf8");
  assert.match(bugMd, /^## \[F-001\] Sign-up accepts an empty password/m);
  assert.match(bugMd, /Where to look:\*\* POST \/signup handler/);
  assert.match(bugMd, /Rendered by Tripwire QA/);
  assert.match(readFileSync(join(dir, "report.html"), "utf8"), /POST \/signup handler/);

  // Events for the dashboard.
  for (const t of ["run.started", "agent.spawn", "tool", "llm", "agent.request", "agent.define", "agent.done", "compile", "run.finished"]) assert.ok(events.includes(t), t);
  assert.ok(readdirSync(dir).includes("events.jsonl"));
});

test("team: spawning stops at 85% of the budget, and stop/kill end agents", { timeout: 60_000 }, async () => {
  const root = tempRoot();
  const spinning = (): LLMProvider => {
    const inner = scripted([[{ name: "findings.list", input: {} }]]);
    return { ...inner, chat: async (i) => { await new Promise((r) => setTimeout(r, 20)); return inner.chat(i); } };
  };
  const team = new Team({ root, cfg, budgetUsd: 1, providerFor: () => spinning() });
  const a = team.spawn({ type: "smoke", scope: ["/"], successCriteria: ["home loads"], stepBudget: 100 });
  await new Promise((r) => setTimeout(r, 50));
  team.stop(a.id, "testing stop");
  await team.allSettled();
  assert.equal(JSON.parse(readFileSync(join(team.run.dir, "agents", `${a.id}.json`), "utf8")).status, "stopped");

  team.run.cost.add("x", "anthropic", "claude-opus-5-5", { inputTokens: 220_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }); // $0.88
  assert.throws(() => team.spawn({ type: "smoke", scope: ["/"], successCriteria: ["x"] }), /Budget at 88%/);
  assert.throws(() => team.spawn({ type: "hacker", scope: ["/"], successCriteria: ["x"] }), /Unknown agent type/);
});

test("models: Gemini runs the team by default; other providers keep a second-provider reviewer", () => {
  const one = resolveModels(cfg, { ANTHROPIC_API_KEY: "x" });
  assert.equal(one.cheap.model, "claude-haiku-5-5");
  assert.equal(one.lead.model, "claude-opus-5-5");
  assert.equal(one.reviewer.provider, "anthropic");
  const two = resolveModels(cfg, { ANTHROPIC_API_KEY: "x", GOOGLE_API_KEY: "y" });
  assert.equal(two.lead.model, "gemini-3.1-pro-preview");
  assert.equal(two.cheap.model, "gemini-3.5-flash");
  assert.equal(two.reviewer.model, "gemini-3.1-pro-preview");
  assert.equal(two.fallback?.provider, "anthropic");
  const gem = resolveModels(cfg, { GEMINI_API_KEY: "y" });
  assert.match(rolesLine(gem), /^Lead, Skeptic, Recon, Exploratory, Reviewer: google:gemini-3\.1-pro-preview · Testers: google:gemini-3\.5-flash$/);
  const three = resolveModels(cfg, { ANTHROPIC_API_KEY: "x", OPENAI_API_KEY: "z" });
  assert.equal(three.reviewer.provider, "openai");
  const pinned = resolveModels({ ...cfg, models: { cheap: "anthropic:claude-haiku-5-5", lead: "anthropic:claude-sonnet-5-5" } }, {});
  assert.equal(pinned.lead.model, "claude-sonnet-5-5");
});

test("team: a Lead that fails gives an Incomplete verdict, never Ready", { timeout: 60_000 }, async () => {
  const root = tempRoot();
  const failing: LLMProvider = { id: "anthropic", model: "bad", async chat() { throw new Error("[anthropic] 404 model: claude-sonnet"); } };
  const team = new Team({ root, cfg, budgetUsd: 1, reportPdf: false, providerFor: (role) => role === "lead" ? failing : scripted([submit({ reportMarkdown: "# r", fixGuides: [] })]) });
  const res = await team.start();
  assert.equal(res.verdict, "Incomplete");
  const run = JSON.parse(readFileSync(join(res.dir, "run.json"), "utf8"));
  assert.equal(run.verdict, "Incomplete");
  // The report says which model did what.
  assert.equal(run.roles.length, 4);
  assert.match(run.roles[0].role, /^Lead$/);
  const html = readFileSync(join(res.dir, "report.html"), "utf8");
  assert.match(html, /Models at work/);
  assert.match(html, /<code>scripted<\/code><\/td><td>[^<]*<\/td><td>Report/);
  assert.throws(() => resolveModels({ ...cfg, models: { default: "anthropic:claude-haiku" } }, {}), /Unknown key\(s\) in config models: default/);
});

test("team: the Lead is told which engines exist, and planned engines that are missing end up uncovered", { timeout: 60_000 }, async () => {
  const root = tempRoot();
  let leadTask = "";
  let reportInput = "";
  const lead = scripted([
    (last) => { leadTask = last; return [{ name: "plan.write", input: { features: [{ name: "Home", routes: ["/"], risk: "Low" }], criticalFlows: ["open home"], browsers: ["chromium", "firefox"] } }]; },
    [{ name: "run.compile", input: { verdict: "Ready", executiveSummary: "Nothing was tested in this unit test.", confirmedFindingIds: [], needsReviewIds: [], uncovered: [] } }],
  ]);
  const inner = scripted([submit({ reportMarkdown: "# r", fixGuides: [] })]);
  const report: LLMProvider = { ...inner, chat: async (i) => { reportInput = JSON.stringify(i.messages); return inner.chat(i); } };
  const team = new Team({ root, cfg, budgetUsd: 1, reportPdf: false, engines: { chromium: true, firefox: false, webkit: false },
    providerFor: (role, type) => role === "lead" ? lead : type === "report" ? report : scripted([submit({ status: "PASS", summary: "x", findingIds: [] })]) });
  const res = await team.start();
  assert.match(leadTask, /Browser engines installed here: chromium\. Not installed: firefox, webkit/);
  const plan = readFileSync(join(res.dir, "steps.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((s) => s.tool === "plan.write");
  assert.match(plan.output, /firefox is not installed on this machine/);
  assert.match(reportInput, /Firefox browser.*not installed on this machine/);
});
