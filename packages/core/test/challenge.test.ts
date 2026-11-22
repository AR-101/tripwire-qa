// The bug challenge round with scripted models (no keys): a Skeptic attacks, a Defender answers
// with fresh evidence, a Reviewer judges, and code decides. A serious bug that never got its
// challenge is not confirmed, and the run cannot come out Ready.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { Team, boardState, postFinding, attackFinding, defendFinding, judgeFinding, challengeState, challengeSummary, needsChallenge, type LLMProvider, type LLMResponse, type TripwireConfig } from "../src/index.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PORT = 4196;
const DEMO = `http://127.0.0.1:${PORT}`;
let demo: ChildProcess;
before(async () => {
  demo = spawn(process.execPath, [join(ROOT, "demo-target", "server.js")], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(DEMO); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(() => demo.kill());

// ---------- the rules, on a hand-made board ----------

function runFolder() {
  const dir = join(mkdtempSync(join(tmpdir(), "tw-challenge-")), "tripwire-runs", "run");
  mkdirSync(join(dir, "evidence"), { recursive: true });
  for (const f of ["first.png", "fresh.png", "rebut.png"]) writeFileSync(join(dir, "evidence", f), "png");
  const bug = (title: string, severity: string) => postFinding(dir, {
    agent: "functional-1", type: "bug", title, page: "/pay", severity, priority: "P1",
    stepsToReproduce: ["Open /pay", "Press Pay twice"], expected: "one booking", actual: "two bookings",
    evidence: [{ kind: "screenshot", path: "evidence/first.png" }],
  }).entry.id;
  return { dir, bug };
}
const scores = { reproduced: 9, evidence: 8, impact: 8, steps: 7 };

test("challenge: who needs one follows the policy", () => {
  const f = (severity: string, type = "bug", duplicateOf?: string) => ({ type, severity, duplicateOf });
  assert.equal(needsChallenge(f("Critical"), "serious"), true);
  assert.equal(needsChallenge(f("High"), "serious"), true);
  assert.equal(needsChallenge(f("Medium"), "serious"), false);
  assert.equal(needsChallenge(f("Medium"), "all"), true);
  assert.equal(needsChallenge(f("Critical"), "off"), false);
  assert.equal(needsChallenge(f("Critical", "needs_review"), "serious"), false);
  assert.equal(needsChallenge(f("Critical", "bug", "F-001"), "serious"), false, "duplicates ride on the original");
});

test("challenge: attack, defend and judge keep to their rules, and a survivor is confirmed with fresh evidence", () => {
  const { dir, bug } = runFolder();
  const id = bug("Double Pay creates two bookings", "Critical");
  assert.deepEqual(challengeSummary(dir, "serious").notChallenged, [id]);

  assert.throws(() => attackFinding(dir, "functional-1", id, [{ level: "MAJOR", title: "Severity too high", problem: "Only one charge is made, check the card log." }]), /cannot attack it/);
  assert.throws(() => attackFinding(dir, "skeptic-1", id, []), /at least one attack/);
  assert.throws(() => judgeFinding(dir, "reviewer-1", id, { reproduced: true, freshEvidence: ["evidence/fresh.png"], scores, rulings: [], reason: "Reproduced twice." }), /Skeptic goes first/);
  attackFinding(dir, "skeptic-1", id, [
    { level: "FATAL", title: "The second booking is a retry of the first", problem: "Check the booking ids: if they match, it is one booking shown twice." },
    { level: "MINOR", title: "Step 2 does not say how fast", problem: "Say the two presses were within one second." },
  ]);
  assert.throws(() => attackFinding(dir, "skeptic-1", id, Array.from({ length: 4 }, (_, i) => ({ level: "MINOR" as const, title: `More ${i}`, problem: "Another small thing to check in the write-up." }))), /3 more attacks/);

  assert.throws(() => defendFinding(dir, "functional-2", id, [{ n: 1, decision: "rebut", answer: "They are two different bookings.", evidence: [] }]), /needs fresh evidence/);
  assert.throws(() => defendFinding(dir, "functional-2", id, [{ n: 1, decision: "rebut", answer: "They are two different bookings.", evidence: ["evidence/nope.png"] }]), /not found/);
  assert.throws(() => defendFinding(dir, "functional-2", id, [{ n: 9, decision: "concede", answer: "Fair point, agreed.", evidence: [] }]), /no attack 9/);
  defendFinding(dir, "functional-2", id, [
    { n: 1, decision: "rebut", answer: "Bookings 1021 and 1022 have different ids and both show a charge.", evidence: ["evidence/rebut.png"] },
    { n: 2, decision: "concede", answer: "Agreed, the steps should say within one second.", evidence: [] },
  ]);
  assert.equal(challengeState(dir).get(id)!.phase, "defended");

  const r = judgeFinding(dir, "reviewer-1", id, { reproduced: true, freshEvidence: ["evidence/fresh.png", "evidence/first.png"], scores, rulings: [{ n: 1, state: "rebutted" }], reason: "Two bookings with different ids, each charged." });
  assert.equal(r.survived, true);
  assert.equal(r.total, 82);
  assert.deepEqual(r.beaten, ["The second booking is a retry of the first"]);
  assert.equal(r.standing.length, 1, "the conceded MINOR is listed, not fatal");
  const f = boardState(dir).find((e) => e.id === id)!;
  assert.equal(f.type, "bug");
  assert.equal(f.reviewedBy, "reviewer-1");
  assert.match(f.reviewNote ?? "", /Survived the challenge/);
  assert.ok(f.evidence!.some((e) => e.path === "evidence/fresh.png"), "the fresh reproduction is attached");
  assert.deepEqual(challengeSummary(dir, "serious"), { survived: [id], failed: [], notChallenged: [] });
  assert.throws(() => judgeFinding(dir, "reviewer-1", id, { reproduced: true, freshEvidence: ["evidence/fresh.png"], scores, rulings: [], reason: "Again, to be sure." }), /already been judged/);
});

test("challenge: old evidence is not fresh, an unruled rebuttal does not count, and a loser goes to needs review", () => {
  const { dir, bug } = runFolder();
  const a = bug("Refund shows the wrong total", "High");
  attackFinding(dir, "skeptic-1", a, [], "Walked the steps on a clean session and the evidence matches.");
  const stale = judgeFinding(dir, "reviewer-1", a, { reproduced: true, freshEvidence: ["evidence/first.png"], scores, rulings: [], reason: "Looks right from the screenshot." });
  assert.equal(stale.survived, false, "the finder's own screenshot is not a fresh reproduction");
  assert.equal(boardState(dir).find((e) => e.id === a)!.type, "needs_review");

  const b = bug("Checkout accepts a past date", "High");
  attackFinding(dir, "skeptic-1", b, [{ level: "FATAL", title: "The date was today in another time zone", problem: "Compare the server date with the browser date in the screenshot." }]);
  defendFinding(dir, "forms-1", b, [{ n: 1, decision: "rebut", answer: "The date was three days ago in every zone.", evidence: ["evidence/rebut.png"] }]);
  const unruled = judgeFinding(dir, "reviewer-1", b, { reproduced: true, freshEvidence: ["evidence/fresh.png"], scores, rulings: [], reason: "Reproduced with a date three days back." });
  assert.equal(unruled.survived, false, "a rebuttal the judge did not rule on is not beaten");
  assert.match(unruled.reason, /FATAL/);
  const sum = challengeSummary(dir, "serious");
  assert.deepEqual(sum.failed.sort(), [a, b].sort());
  assert.deepEqual(sum.survived, []);
});

// ---------- the whole round, driven by the team ----------

function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), "tw-team-ch-"));
  cpSync(join(ROOT, "playbooks"), join(root, "playbooks"), { recursive: true });
  return root;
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
      return { provider: "anthropic", model: "scripted", text: "", toolCalls: calls.map((c, n) => ({ id: `c${i}_${n}`, ...c })), stopReason: "tool_use", usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 }, native: [] };
    },
  };
}
const submit = (o: Record<string, unknown>): Call[] => [{ name: "submit_result", input: { status: "PASS", summary: "done", findingIds: [], ...o } }];
const cfg: TripwireConfig = { name: "challenge-test", targets: [{ url: DEMO, env: "staging" }], rateLimitPerSecond: 50, budgetUsd: 5 };
const shot = (label: string): Call[] => [{ name: "browser.screenshot", input: { label } }];
const path = (out: string) => JSON.parse(out).path as string;

/** A team where a functional tester files one High bug, then the challenge round runs with the given scripts. */
function teamWith(scripts: { skeptic: () => LLMProvider; defender?: () => LLMProvider; reviewer: () => LLMProvider }, events: { type: string; [k: string]: unknown }[] = []) {
  let functionals = 0;
  const finder = () => scripted([
    [{ name: "browser.open", input: { url: `${DEMO}/signup` } }],
    shot("finder"),
    (out) => [{ name: "findings.post", input: { type: "bug", title: "Sign-up accepts an empty password", page: "/signup", element: "Password", severity: "High", priority: "P1", stepsToReproduce: ["Open /signup", "Leave password empty", "Submit"], expected: "An error", actual: "Account created", evidence: [{ kind: "screenshot", path: path(out) }] } }],
    submit({ status: "FAIL", findingIds: ["F-001"] }),
  ]);
  const lead = scripted([
    [{ name: "agent.spawn", input: { type: "skeptic", scope: ["F-001"], successCriteria: ["x"] } }],   // must be refused
    [{ name: "agent.spawn", input: { type: "functional", scope: ["/signup"], successCriteria: ["empty password tried"] } }],
    [{ name: "agent.wait", input: { timeoutSec: 60 } }],
    [{ name: "run.compile", input: { verdict: "Ready with risks", executiveSummary: "One High bug.", confirmedFindingIds: ["F-001"], uncovered: [] } }],
  ]);
  return new Team({
    root: tempRoot(), cfg, concurrency: 2, reportPdf: false, onEvent: (e) => events.push(e),
    providerFor: (role, type) => role === "lead" ? lead
      : type === "skeptic" ? scripts.skeptic()
      : type === "reviewer" ? scripts.reviewer()
      : type === "functional" ? (functionals++ === 0 ? finder() : (scripts.defender ?? (() => scripted([submit({})])))())
      : scripted([submit({ reportMarkdown: "# Report", fixGuides: [] })]),
  });
}
const steps = (dir: string) => readFileSync(join(dir, "steps.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

test("team: a High bug is challenged in code and survives; the Lead cannot spawn a Skeptic", { timeout: 120_000 }, async () => {
  const events: { type: string; [k: string]: unknown }[] = [];
  const team = teamWith({
    skeptic: () => scripted([
      [{ name: "findings.challenge", input: { findingIds: ["F-001"] } }],
      [{ name: "findings.attack", input: { findingId: "F-001", attacks: [
        { level: "FATAL", title: "The form shows an error the screenshot cut off", problem: "Scroll the sign-up page after submitting: an error may sit below the fold." },
        { level: "MAJOR", title: "High is too much for a sign-up form", problem: "Nobody loses money. Check whether the account can actually log in." },
      ] } }],
      submit({}),
    ]),
    defender: () => scripted([
      [{ name: "browser.open", input: { url: `${DEMO}/signup` } }],
      shot("defender"),
      (out) => [{ name: "findings.defend", input: { findingId: "F-001", answers: [
        { n: 1, decision: "rebut", answer: "The whole page is in the screenshot and it shows no error.", evidence: [path(out)] },
        { n: 2, decision: "concede", answer: "Agreed that nobody loses money; severity is for the judge.", evidence: [] },
      ] } }],
      submit({}),
    ]),
    reviewer: () => scripted([
      [{ name: "browser.open", input: { url: `${DEMO}/signup` } }],
      shot("judge"),
      (out) => [{ name: "findings.judge", input: { findingId: "F-001", reproduced: true, freshEvidence: [path(out)], scores: { reproduced: 9, evidence: 8, impact: 7, steps: 8 }, rulings: [{ n: 1, state: "rebutted" }], reason: "Reproduced on a clean session, no error anywhere on the page." } }],
      submit({}),
    ]),
  }, events);
  const res = await team.start();

  const lead = steps(res.dir).filter((s) => s.agentId === "lead");
  assert.match(lead[0].output, /starts "skeptic" agents itself/);
  for (const id of ["functional-1", "skeptic-1", "functional-2", "reviewer-1"]) assert.ok(existsSync(join(res.dir, "agents", `${id}.json`)), id);
  const defender = steps(res.dir).filter((s) => s.agentId === "functional-2").map((s) => s.tool);
  assert.ok(defender.includes("findings.defend"), "the Defender has the finder's playbook plus findings.defend");
  assert.ok(!steps(res.dir).some((s) => s.agentId === "functional-1" && s.tool === "findings.defend"));

  const st = challengeState(res.dir).get("F-001")!;
  assert.equal(st.outcome!.survived, true);
  assert.equal(st.attacks.find((a) => a.n === 1)!.state, "rebutted");
  assert.equal(st.attacks.find((a) => a.n === 2)!.state, "conceded");
  assert.equal(res.verdict, "Ready with risks");
  assert.deepEqual(res.confirmed.map((b) => b.id), ["F-001"]);
  assert.equal(boardState(res.dir).find((e) => e.id === "F-001")!.reviewedBy, "reviewer-1");
  for (const t of ["challenge.started", "challenge.finished"]) assert.ok(events.some((e) => e.type === t), t);
  assert.deepEqual(events.find((e) => e.type === "challenge.finished")!.survived, ["F-001"]);
  const bugMd = readFileSync(join(res.dir, "bugs", "F-001.md"), "utf8");
  assert.match(bugMd, /Survived the challenge/);
  assert.ok(bugMd.includes("### Challenge round\nSurvived, with 81.5 of 100"), "the bug file shows the score");
  assert.ok(bugMd.includes("Attacks it beat:\n- FATAL: The form shows an error"), "and the attack it beat");
  assert.ok(bugMd.includes("Points it conceded (none of them fatal):\n- MAJOR"), "and what it conceded");
  assert.ok(readFileSync(join(res.dir, "report.html"), "utf8").includes("Challenge round</h4><p>Survived with <b>81.5 of 100"), "the report card shows it too");
});

test("team: a bug whose FATAL attack stands is thrown out, and one nobody judged leaves the run Incomplete", { timeout: 120_000 }, async () => {
  // 1. The Defender concedes the FATAL attack: not confirmed, listed under needs review.
  const lost = teamWith({
    skeptic: () => scripted([
      [{ name: "findings.attack", input: { findingId: "F-001", attacks: [{ level: "FATAL", title: "The account is not created", problem: "Try to log in with it: if login fails, nothing was created." }] } }],
      submit({}),
    ]),
    defender: () => scripted([
      [{ name: "findings.defend", input: { findingId: "F-001", answers: [{ n: 1, decision: "concede", answer: "Login with that account failed, so the Skeptic is right.", evidence: [] }] } }],
      submit({}),
    ]),
    reviewer: () => scripted([
      [{ name: "browser.open", input: { url: `${DEMO}/signup` } }],
      shot("judge"),
      (out) => [{ name: "findings.judge", input: { findingId: "F-001", reproduced: true, freshEvidence: [path(out)], scores: { reproduced: 8, evidence: 7, impact: 7, steps: 8 }, rulings: [], reason: "The form submits, but no usable account exists." } }],
      submit({}),
    ]),
  });
  const a = await lost.start();
  assert.deepEqual(a.confirmed, []);
  assert.equal(boardState(a.dir).find((e) => e.id === "F-001")!.type, "needs_review");
  assert.equal(challengeState(a.dir).get("F-001")!.outcome!.survived, false);
  assert.equal(a.verdict, "Ready with risks", "the Lead's verdict stands; there is no confirmed bug to raise it");
  assert.match(readFileSync(join(a.dir, "report.html"), "utf8"), /did not survive the challenge/i);

  // 2. The Skeptic and the Reviewer do nothing: the bug still owes its challenge.
  const idle = teamWith({ skeptic: () => scripted([submit({})]), reviewer: () => scripted([submit({})]) });
  const b = await idle.start();
  assert.equal(b.verdict, "Incomplete");
  assert.deepEqual(b.confirmed, []);
  assert.equal(JSON.parse(readFileSync(join(b.dir, "run.json"), "utf8")).verdict, "Incomplete");
});

test("team: with challenge off, a bug counts the way it did before", { timeout: 60_000 }, async () => {
  const team = teamWith({ skeptic: () => scripted([submit({})]), reviewer: () => scripted([submit({})]) });
  (team.opts as { challenge?: string }).challenge = "off";
  const res = await team.start();
  assert.deepEqual(res.confirmed.map((b) => b.id), ["F-001"]);
  assert.equal(res.verdict, "Ready with risks");
  assert.equal(existsSync(join(res.dir, "agents", "skeptic-1.json")), false);
});
