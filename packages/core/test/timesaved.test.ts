// Time saved, measured: the run's checks priced at the hand-testing minutes in a file anyone can
// read, against the time Tripwire took and the Gemini cost. Hand-made run folders, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { postFinding, timeSaved, loadHandTimes, hoursText, reportHtml, buildReport } from "../src/index.ts";

function appRun() {
  const root = mkdtempSync(join(tmpdir(), "tw-ts-"));
  writeFileSync(join(root, "tripwire.config.ts"), "export default {}");
  const dir = join(root, "tripwire-runs", "run");
  mkdirSync(join(dir, "evidence", "clips"), { recursive: true });
  writeFileSync(join(dir, "evidence", "a.png"), "png");
  const step = (tool: string, ok = true) => JSON.stringify({ at: "2026-12-03T10:00:00Z", agentId: "functional-1", tool, input: {}, ok, output: "", ms: 5 });
  writeFileSync(join(dir, "steps.jsonl"), [
    ...Array(10).fill(step("browser.goto")), ...Array(20).fill(step("browser.click")), step("browser.click", false),
    ...Array(4).fill(step("browser.snapshot")), step("browser.screenshot"), step("a11y.scan"), step("lang.check"), step("findings.judge"),
  ].join("\n") + "\n");
  writeFileSync(join(dir, "run.json"), JSON.stringify({ id: "run", mode: "app", kind: "full", startedAt: "2026-12-03T10:00:00Z", endedAt: "2026-12-03T10:06:00Z",
    cost: { totalUsd: 0.5, agents: [
      { agentId: "lead", calls: 3, costUsd: 0.3, usage: {}, byModel: { "google:gemini-3.1-pro-preview": { calls: 3, tokens: 1000, costUsd: 0.3 } } },
      { agentId: "functional-1", calls: 9, costUsd: 0.2, usage: {}, byModel: { "google:gemini-3.5-flash": { calls: 8, tokens: 9000, costUsd: 0.15 }, "anthropic:claude-haiku-5-5": { calls: 1, tokens: 100, costUsd: 0.05 } } },
    ] } }));
  const bug = postFinding(dir, { agent: "functional-1", type: "bug", title: "Pay twice books twice", page: "/pay", severity: "High", priority: "P1", stepsToReproduce: ["a"], expected: "one", actual: "two", evidence: [{ kind: "screenshot", path: "evidence/a.png" }] }).entry.id;
  postFinding(dir, { agent: "functional-1", updates: bug, reviewNote: "more" });
  postFinding(dir, { agent: "functional-1", type: "observation", title: "Slow page", page: "/" });
  writeFileSync(join(dir, "evidence", "clips", "clips.json"), JSON.stringify({ clips: [{ findingId: bug }] }));
  writeFileSync(join(dir, "plan.md"), "# plan");
  writeFileSync(join(dir, "report.md"), "# report");
  return { root, dir };
}

test("time saved: the hand-testing table is a readable file with minutes per check", () => {
  const { times, file } = loadHandTimes();
  assert.ok(file.endsWith("hand-testing-times.md"));
  const by = Object.fromEntries(times.map((t) => [t.key, t.minutes]));
  assert.equal(by.page, 1);
  assert.equal(by["bug-report"], 15);
  assert.equal(by.language, 20);
  assert.ok(times.every((t) => t.counted && t.why));
  assert.equal(hoursText(45), "45 min");
  assert.equal(hoursText(846), "14 h 6 min");
});

test("time saved: counts the run's own checks, prices them, and sets them against Tripwire's time and the Gemini cost", () => {
  const { dir } = appRun();
  const t = timeSaved(dir, join(dir, "..", ".."));
  const rows = Object.fromEntries(t.rows.map((r) => [r.key, r.count]));
  assert.deepEqual(rows, { page: 10, action: 20, look: 4, screenshot: 1, a11y: 1, language: 1, "bug-report": 2, "re-check": 1, clip: 1, plan: 1, report: 1 });
  // 10 + 10 + 1 + 1 + 20 + 20 + 30 + 10 + 8 + 30 + 30 = 170
  assert.equal(t.handMinutes, 170);
  assert.equal(t.tripwireMinutes, 6);
  assert.equal(t.faster, 28.3);
  assert.equal(t.geminiUsd, 0.45, "only the Gemini share of the bill");
  assert.equal(t.totalUsd, 0.5);
  assert.equal(t.bugs, 1);
  // The report ends with it.
  const html = reportHtml(dir);
  const at = html.indexOf('id="time-saved"');
  assert.ok(at > 0 && at > html.indexOf("Team and cost"), "Time saved is the last section");
  assert.match(html, /2 h 50 min/);
  assert.match(html, /28\.3x faster/);
  assert.match(html, /\$0\.45/);
});

test("time saved: a project's own table wins, and Claude Code runs are counted from what they left behind", async () => {
  const { root, dir } = appRun();
  mkdirSync(join(root, "playbooks"), { recursive: true });
  writeFileSync(join(root, "playbooks", "hand-testing-times.md"), "| Check | Minutes by hand | What is counted | Why |\n|---|---|---|---|\n| bug-report | 60 | each finding | slow team |\n");
  const own = timeSaved(dir, root);
  assert.deepEqual(own.rows.map((r) => [r.key, r.minutes]), [["bug-report", 120]]);
  assert.equal(own.source, "playbooks/hand-testing-times.md");

  writeFileSync(join(dir, "steps.jsonl.bak"), readFileSync(join(dir, "steps.jsonl")));
  const { unlinkSync } = await import("node:fs");
  unlinkSync(join(dir, "steps.jsonl"));
  writeFileSync(join(dir, "evidence", "home.lang.json"), "{}");
  const cc = timeSaved(dir);
  const rows = Object.fromEntries(cc.rows.map((r) => [r.key, r.count]));
  assert.equal(rows.language, 1);
  assert.equal(rows.screenshot, 1);
  assert.match(cc.notes[0], /no step log/);
  // buildReport writes time-saved.json next to the report.
  await buildReport(dir, { pdf: false, clips: false });
  assert.ok(existsSync(join(dir, "time-saved.json")));
});
