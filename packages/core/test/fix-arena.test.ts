// The Fix Guide arena with scripted models (no keys): three proposals, cross-attacks, a judge,
// and code picking the winner. A proposal with a verified flaw never wins, however it scored.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { startRun, postFinding, fixArena, saveFixArena, saveFixGuides, readFixArena, collectBugs, renderBugFile, type LLMProvider, type LLMResponse, type TripwireConfig } from "../src/index.ts";

function repoWithBug() {
  const repo = mkdtempSync(join(tmpdir(), "tw-fix-repo-"));
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src", "refund.js"), "export function refund(booking, slots) {\n  return booking.total; // should be the cancelled slots only\n}\n");
  const git = (...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "pipe" });
  git("init", "-q"); git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "-m", "init");
  return repo;
}

type Call = { name: string; input: Record<string, unknown> };
const turn = (calls: Call[], n: number): LLMResponse => ({ provider: "anthropic", model: "scripted", text: "", toolCalls: calls.map((c, i) => ({ id: `c${n}_${i}`, ...c })), stopReason: "tool_use", usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }, native: [] });
const proposal = (approach: string) => ({ whereToLook: "src/refund.js, refund()", why: `It returns booking.total for any cancel (${approach}).`, suggestedChange: `Return the sum of the cancelled slots' prices (${approach}).`, retest: "Cancel one slot of a two-slot booking. Expected refund: one slot's price.", confidence: "high" });

/** Plays every role by reading the task: proposer, attacker or judge. */
function player(log: string[], judge: (task: string) => Record<string, unknown> | null): () => LLMProvider {
  return () => {
    let n = 0;
    return { id: "anthropic", model: "scripted", async chat(input) {
      const task = input.messages[0].role === "user" ? input.messages[0].content : "";
      if (n++ === 0) { log.push(task.split("\n")[0]); return turn([{ name: "git.read", input: { path: "src/refund.js" } }], n); }
      if (task.startsWith("Propose a fix")) return turn([{ name: "submit_result", input: proposal(/Your approach: ([^.]+)\./.exec(task)![1]) }], n);
      if (task.startsWith("Another agent proposed")) return turn([{ name: "submit_result", input: { attacks: [{ level: "MAJOR", title: "Does not say which prices", problem: "The change does not name where slot prices come from." }] } }], n);
      const v = judge(task);
      return v ? turn([{ name: "submit_result", input: v }], n) : { ...turn([], n), text: "I cannot decide.", stopReason: "end" };
    } };
  };
}

const cfg = (): TripwireConfig => ({ name: "fix-test", targets: [{ url: "http://127.0.0.1:9", env: "staging" }], budgetUsd: 2 });
const bug = { id: "F-001", title: "Cancelling one slot refunds the whole booking", severity: "Critical", page: "/bookings/:id", stepsToReproduce: ["Book two slots", "Cancel one"], expected: "Refund of one slot", actual: "Refund of both" };
const scores = (c: number, s: number, sp: number, r: number) => ({ correctness: c, safety: s, specificity: sp, retest: r });

test("fix arena: three approaches, each attacked, and code picks the winner; a fatal proposal never wins", { timeout: 60_000 }, async () => {
  const repo = repoWithBug();
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-fix-")), cfg(), { kind: "test" });
  const log: string[] = [];
  const play = player(log, () => ({
    entries: [
      { id: "X", scores: scores(10, 10, 10, 10), fatal: true, survived: [] },                     // best score, but a verified flaw
      { id: "Y", scores: scores(9, 8, 8, 7), fatal: false, survived: ["Does not say which prices"] },
      { id: "Z", scores: scores(6, 6, 6, 6), fatal: false, survived: [] },
    ],
    reason: "Y fixes the cause where the total is computed.",
  }));
  const rec = await fixArena({ run, repo, ref: "HEAD", proposer: play, judge: play }, bug);

  assert.equal(rec.entries.length, 3);
  assert.deepEqual(rec.entries.map((e) => e.card), ["Smallest change", "Root cause", "Guard the edges"]);
  assert.ok(rec.entries.every((e) => e.attacks.length === 1), "every proposal was attacked");
  assert.ok(rec.entries.every((e) => e.attacks[0].by !== e.id), "nobody attacks its own proposal");
  assert.equal(rec.winner, "fix-F-001-b", "the fatal 100 loses to the sound 82");
  assert.deepEqual(rec.entries.map((e) => [e.total, e.fatal]), [[100, true], [82, false], [60, false]]);
  assert.equal(log.filter((l) => l.startsWith("Propose a fix")).length, 3);
  assert.equal(log.filter((l) => l.startsWith("Another agent proposed")).length, 3);
  assert.equal(log.filter((l) => l.startsWith("Judge these fix proposals")).length, 1);

  // The winner becomes the bug's Fix Guide and the bug file says what it survived.
  mkdirSync(join(run.dir, "evidence"), { recursive: true });
  writeFileSync(join(run.dir, "evidence", "a.png"), "png");
  postFinding(run.dir, { agent: "payments-1", type: "bug", title: bug.title, page: bug.page, severity: "Critical", priority: "P1", stepsToReproduce: bug.stepsToReproduce, expected: bug.expected, actual: bug.actual, evidence: [{ kind: "screenshot", path: "evidence/a.png" }] });
  saveFixArena(run.dir, rec);
  saveFixGuides(run.dir, [{ findingId: "F-001", ...rec.entries[1].proposal }], "reporter");
  assert.equal(readFixArena(run.dir)["F-001"].winner, "fix-F-001-b");
  const md = renderBugFile(collectBugs(run.dir)[0]);
  assert.ok(md.includes("**Where to look:** src/refund.js, refund() (confidence: high)"));
  assert.ok(md.includes("_This guide won a Fix Guide arena against 2 other proposals (approach: Root cause, 82 of 100)."));
  assert.ok(md.includes("Attacks it survived: Does not say which prices."));
  assert.equal(JSON.parse(readFileSync(join(run.dir, "fix-arena.json"), "utf8"))["F-001"].entries.length, 3);
});

test("fix arena: no winner when every proposal is fatal, or when the judge does not answer", { timeout: 60_000 }, async () => {
  const repo = repoWithBug();
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-fix-")), cfg(), { kind: "test" });
  const allFatal = player([], () => ({ entries: ["X", "Y", "Z"].map((id) => ({ id, scores: scores(8, 8, 8, 8), fatal: true, survived: [] })), reason: "Each one changes the wrong function." }));
  const a = await fixArena({ run, repo, ref: "HEAD", proposer: allFatal, judge: allFatal }, bug);
  assert.equal(a.winner, null);
  assert.match(a.reason, /Every proposal had a verified flaw/);

  const silent = player([], () => null);
  const b = await fixArena({ run, repo, ref: "HEAD", proposer: silent, judge: silent }, bug);
  assert.equal(b.winner, null);
  assert.match(b.reason, /keeps its ordinary Fix Guide/);
  assert.equal(b.entries.length, 3, "the proposals are still on record");
});
